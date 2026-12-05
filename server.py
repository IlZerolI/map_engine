#!/usr/bin/env python3
"""
Optimized HTTP server for the Map Engine.
Serves static assets with gzip compression, aggressive caching for versioned
URLs, conditional request (304) support, and in-memory caching of small files.
Proxies /api/geocode and /api/route to Nominatim and OSRM respectively —
no separate FastAPI backend required.
"""
import http.server
import socketserver
import os
import sys
import gzip
import hashlib
import mimetypes
import http.client
import urllib.parse
import json
import threading
import time
from pathlib import Path

# Configuration
PORT = int(os.environ.get("PORT", os.environ.get("MAP_ENGINE_PORT", "8000")))
HOST = os.environ.get("MAP_ENGINE_HOST", "127.0.0.1")
ALLOWED_CORS_ORIGINS = frozenset(
    origin.strip().rstrip("/")
    for origin in os.environ.get("MAP_ENGINE_ALLOWED_ORIGINS", "").split(",")
    if origin.strip()
)
PROJECT_ROOT = Path(__file__).parent
STATIC_DIR = PROJECT_ROOT / "static"

# MIME types
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("model/gltf-binary", ".glb")
mimetypes.add_type("model/gltf+json", ".gltf")

# Compressible types
COMPRESSIBLE = {
    ".html", ".css", ".js", ".mjs", ".json", ".svg", ".txt", ".xml"
}

# In-memory cache for small compressible files (< 1 MB)
_FILE_CACHE = {}

# Geocoder result cache. Typing "sarajevo" issues 5-6 overlapping requests for
# near-identical queries; caching full responses for a few minutes turns the
# repeats into instant answers and keeps us inside Nominatim's rate limit.
_SEARCH_CACHE = {}
_SEARCH_CACHE_LOCK = threading.Lock()
_SEARCH_CACHE_TTL_S = 300
_SEARCH_CACHE_MAX = 256


def _search_cache_get(key):
    with _SEARCH_CACHE_LOCK:
        entry = _SEARCH_CACHE.get(key)
        if not entry:
            return None
        stored_at, payload = entry
        if time.time() - stored_at > _SEARCH_CACHE_TTL_S:
            _SEARCH_CACHE.pop(key, None)
            return None
        return payload


def _search_cache_put(key, payload):
    with _SEARCH_CACHE_LOCK:
        if len(_SEARCH_CACHE) >= _SEARCH_CACHE_MAX:
            # Drop the oldest third so the dict keeps growing at a sane rate.
            for old_key in list(_SEARCH_CACHE)[: _SEARCH_CACHE_MAX // 3]:
                _SEARCH_CACHE.pop(old_key, None)
        _SEARCH_CACHE[key] = (time.time(), payload)
_GZIP_CACHE = {}


def _cors_headers(origin):
    """Return CORS headers only for explicitly configured browser origins."""
    headers = {"Vary": "Origin"}
    if origin and origin.rstrip("/") in ALLOWED_CORS_ORIGINS:
        headers["Access-Control-Allow-Origin"] = origin
    return headers


def _read_file(path):
    """Read file, using in-memory cache for small files."""
    try:
        stat = path.stat()
    except OSError:
        return None, None, None
    size = stat.st_size
    key = str(path)
    if size <= 1_048_576 and key in _FILE_CACHE:
        cached_data, cached_etag, cached_mtime = _FILE_CACHE[key]
        if cached_mtime == stat.st_mtime:
            return _FILE_CACHE[key]
    data = path.read_bytes()
    etag = '"%x-%x"' % (stat.st_mtime_ns, size)
    if size <= 1_048_576:
        _FILE_CACHE[key] = (data, etag, stat.st_mtime)
    return data, etag, stat.st_mtime


def _gzip_data(data):
    """Gzip-compress data with caching."""
    key = hashlib.md5(data).hexdigest()
    if key in _GZIP_CACHE:
        return _GZIP_CACHE[key]
    compressed = gzip.compress(data, compresslevel=9)
    _GZIP_CACHE[key] = compressed
    return compressed


# ---- API: Nominatim geocode proxy ------------------------------------------

NOMINATIM_USER_AGENT = os.environ.get(
    "MAP_ENGINE_NOMINATIM_UA",
    "MapEngine/1.0 (local desktop build; contact: local user)",
)


def _haversine_km(lat1, lon1, lat2, lon2) -> float:
    import math
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = p2 - p1
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlam / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _fetch_upstream(url, headers=None, timeout=20, max_redirects=5):
    """Fetch from an upstream HTTP(S) URL, following redirects, return (status, headers_dict, body_bytes)."""
    try:
        parsed = urllib.parse.urlsplit(url)
        is_https = parsed.scheme == "https"
        host = parsed.netloc
        path = parsed.path
        if parsed.query:
            path += "?" + parsed.query
        conn_class = http.client.HTTPSConnection if is_https else http.client.HTTPConnection
        conn = conn_class(host, timeout=timeout)
        hdrs = {"User-Agent": NOMINATIM_USER_AGENT, "Accept": "application/json"}
        if headers:
            hdrs.update(headers)
        for _ in range(max_redirects + 1):
            conn.request("GET", path, headers=hdrs)
            resp = conn.getresponse()
            body = resp.read()
            if resp.status in (301, 302, 303, 307, 308):
                location = resp.getheader("Location")
                if not location:
                    break
                loc_parsed = urllib.parse.urlsplit(location)
                if loc_parsed.scheme and loc_parsed.netloc:
                    is_https = loc_parsed.scheme == "https"
                    host = loc_parsed.netloc
                    path = loc_parsed.path
                    if loc_parsed.query:
                        path += "?" + loc_parsed.query
                    conn.close()
                    conn = conn_class(host, timeout=timeout)
                    hdrs = {"User-Agent": NOMINATIM_USER_AGENT, "Accept": "application/json"}
                else:
                    path = location
                continue
            conn.close()
            return resp.status, dict(resp.getheaders()), body
        conn.close()
        return 502, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Too many redirects"}).encode()
    except (ConnectionRefusedError, http.client.HTTPException, OSError) as exc:
        return 502, {"Content-Type": "application/json"}, (
            json.dumps({"detail": "Upstream unreachable: %s" % str(exc)}).encode()
        )


def _coord_pair_ok(lat, lon) -> bool:
    return (
        isinstance(lat, (int, float))
        and isinstance(lon, (int, float))
        and -90.0 <= float(lat) <= 90.0
        and -180.0 <= float(lon) <= 180.0
    )


def _handle_suggest(params):
    """Proxy /api/suggest to Photon for typeahead completions.

    Nominatim is a geocoder: it matches whole words, so "saraj" returns the
    village Saraj and never Sarajevo. Photon indexes OSM names for prefix
    completion, which is what an as-you-type dropdown needs. Both use OSM data
    and neither needs an API key; submitted queries still go through
    Nominatim so addresses behave exactly as before.
    """
    q = (params.get("q") or "").strip()
    if len(q) < 2:
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Query must be at least 2 characters"}
        ).encode()
    if len(q) > 200:
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Query too long"}
        ).encode()

    try:
        limit = max(1, min(int(params.get("limit", 8)), 15))
    except (TypeError, ValueError):
        limit = 8

    cache_key = ("suggest", " ".join(q.lower().split()), limit,
                 params.get("lat", ""), params.get("lon", ""))
    cached = _search_cache_get(cache_key)
    if cached is not None:
        return 200, {"Content-Type": "application/json"}, cached

    upstream_params = {
        "q": q,
        "limit": str(limit),
        "lang": params.get("lang") or "en",
    }
    # Photon's location bias narrows results around the current viewport while
    # still allowing a worldwide match to surface.
    for key in ("lat", "lon"):
        value = params.get(key)
        if value:
            try:
                upstream_params[key] = f"{float(value):.4f}"
            except (TypeError, ValueError):
                pass

    query = urllib.parse.urlencode(upstream_params)
    status, _headers, body = _fetch_upstream(
        "https://photon.komoot.io/api/?" + query,
        timeout=12,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body

    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        return 502, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Suggestion provider returned invalid JSON"}
        ).encode()

    features = data.get("features") if isinstance(data, dict) else None
    if not isinstance(features, list):
        return 200, {"Content-Type": "application/json"}, b"[]"

    # Rough importance so a city outranks a shop with a similar name; Photon
    # itself returns relevance order but no score.
    kind_importance = {
        "country": 0.9, "state": 0.75, "city": 0.7, "district": 0.55,
        "locality": 0.45, "street": 0.4, "house": 0.3, "other": 0.25,
    }

    results = []
    seen = set()
    for feature in features:
        props = feature.get("properties") or {}
        coords = (feature.get("geometry") or {}).get("coordinates") or []
        if len(coords) < 2:
            continue
        try:
            lon = float(coords[0])
            lat = float(coords[1])
        except (TypeError, ValueError):
            continue
        if not _coord_pair_ok(lat, lon):
            continue

        street_line = " ".join(
            part for part in (props.get("street"), props.get("housenumber")) if part
        ).strip()
        short_name = props.get("name") or street_line or props.get("city") or ""
        if not short_name:
            continue

        dedupe = (short_name.lower(), round(lat, 3), round(lon, 3))
        if dedupe in seen:
            continue
        seen.add(dedupe)

        photon_type = (props.get("type") or "other").lower()
        osm_value = (props.get("osm_value") or "").lower()
        country = props.get("country") or ""
        state = props.get("state") or ""
        city = props.get("city") or ""
        if city.lower() == short_name.lower():
            city = ""

        display = ", ".join(
            part for part in (short_name, street_line if street_line != short_name else "",
                              city, state, country) if part
        )
        results.append({
            "name": display,
            "shortName": short_name,
            "lat": lat,
            "lon": lon,
            "type": osm_value or photon_type,
            "class": (props.get("osm_key") or ""),
            "importance": kind_importance.get(photon_type, 0.25),
            "city": city,
            "state": state,
            "country": country,
            "countryCode": (props.get("countrycode") or "").upper(),
            "postcode": props.get("postcode") or "",
        })
        if len(results) >= limit:
            break

    payload = json.dumps(results).encode()
    _search_cache_put(cache_key, payload)
    return 200, {"Content-Type": "application/json"}, payload


def _handle_geocode(params):
    """Proxy /api/geocode to Nominatim search."""
    q = (params.get("q") or "").strip()
    if not q:
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Query is empty"}
        ).encode()
    if len(q) > 200:
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Query too long"}
        ).encode()
    limit = max(1, min(int(params.get("limit", 1)), 10))

    query = urllib.parse.urlencode({"format": "json", "q": q, "limit": str(limit)})
    status, resp_headers, body = _fetch_upstream(
        "https://nominatim.openstreetmap.org/search?" + query,
        timeout=15,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body

    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        return 502, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Geocoder returned invalid JSON"}
        ).encode()

    if not isinstance(data, list):
        return 200, {"Content-Type": "application/json"}, b"[]"

    results = []
    for item in data:
        try:
            lat = float(item.get("lat"))
            lon = float(item.get("lon"))
        except (TypeError, ValueError):
            continue
        if not _coord_pair_ok(lat, lon):
            continue
        results.append({
            "name": item.get("display_name") or q,
            "shortName": item.get("name") or q,
            "lat": lat,
            "lon": lon,
            "type": item.get("type") or item.get("category") or "place",
        })
    return 200, {"Content-Type": "application/json"}, json.dumps(results).encode()


def _handle_reverse_geocode(params):
    """Proxy /api/reverse-geocode to Nominatim reverse lookup."""
    try:
        lat = float(params["lat"])
        lon = float(params["lon"])
    except (KeyError, TypeError, ValueError):
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Missing or invalid lat/lon"}
        ).encode()

    query = urllib.parse.urlencode({
        "format": "json",
        "lat": str(lat),
        "lon": str(lon),
        "zoom": "18",
        "addressdetails": "1",
    })
    status, resp_headers, body = _fetch_upstream(
        "https://nominatim.openstreetmap.org/reverse?" + query,
        timeout=15,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body

    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        return 502, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Geocoder returned invalid JSON"}
        ).encode()

    return 200, {"Content-Type": "application/json"}, json.dumps({
        "name": data.get("display_name") or "Unknown location",
        "lat": lat,
        "lon": lon,
        "address": data.get("address", {}),
        "type": data.get("type") or "place",
    }).encode()


def _handle_search(params):
    """Proxy /api/search to Nominatim search with structured results."""
    q = (params.get("q") or "").strip()
    if not q:
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Query is empty"}
        ).encode()
    if len(q) > 200:
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Query too long"}
        ).encode()
    try:
        limit = max(1, min(int(params.get("limit", 10)), 20))
    except (TypeError, ValueError):
        limit = 10

    # Optional "near here" bias. Nominatim's viewbox is (left, top, right, bottom)
    # and bounded=0 means "prefer these, do not exclude the rest", so a local
    # query still finds the worldwide city when that is what the user meant.
    viewbox = None
    try:
        bias_lat = float(params.get("lat"))
        bias_lon = float(params.get("lon"))
        if _coord_pair_ok(bias_lat, bias_lon):
            pad = 1.5
            viewbox = f"{bias_lon - pad:.4f},{bias_lat + pad:.4f},{bias_lon + pad:.4f},{bias_lat - pad:.4f}"
    except (TypeError, ValueError):
        viewbox = None

    normalized_q = " ".join(q.lower().split())
    cache_key = (normalized_q, limit, viewbox)
    cached = _search_cache_get(cache_key)
    if cached is not None:
        return 200, {"Content-Type": "application/json"}, cached

    upstream_params = {
        "format": "json",
        "q": q,
        "limit": str(limit),
        "addressdetails": "1",
        "accept-language": params.get("lang") or "en",
    }
    if viewbox:
        upstream_params["viewbox"] = viewbox
        upstream_params["bounded"] = "0"
    query = urllib.parse.urlencode(upstream_params)
    status, resp_headers, body = _fetch_upstream(
        "https://nominatim.openstreetmap.org/search?" + query,
        timeout=15,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body

    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        return 502, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Geocoder returned invalid JSON"}
        ).encode()

    if not isinstance(data, list):
        return 200, {"Content-Type": "application/json"}, b"[]"

    results = []
    seen = set()
    for item in data:
        try:
            lat = float(item.get("lat"))
            lon = float(item.get("lon"))
        except (TypeError, ValueError):
            continue
        if not _coord_pair_ok(lat, lon):
            continue

        addr = item.get("address", {})
        short_name = item.get("name") or ""
        if not short_name:
            # Settlements often have an empty `name` but a useful address part.
            for key in ("city", "town", "village", "municipality", "county", "state", "country"):
                if addr.get(key):
                    short_name = addr[key]
                    break
        if not short_name:
            short_name = (item.get("display_name") or q).split(",")[0].strip()

        # Same place returned twice (e.g. city + administrative boundary).
        dedupe = (short_name.lower(), round(lat, 3), round(lon, 3))
        if dedupe in seen:
            continue
        seen.add(dedupe)

        city = addr.get("city") or addr.get("town") or addr.get("village") or addr.get("hamlet") or ""
        state = addr.get("state") or addr.get("region") or ""
        country = addr.get("country") or ""
        if city and short_name.lower() == city.lower():
            city = ""  # avoid "Paris · Paris" in the location line

        try:
            importance = round(float(item.get("importance", 0)), 4)
        except (TypeError, ValueError):
            importance = 0.0

        results.append({
            "name": item.get("display_name") or q,
            "shortName": short_name,
            "lat": lat,
            "lon": lon,
            "type": item.get("type") or item.get("category") or "place",
            "class": item.get("class") or "",
            "importance": importance,
            "address": addr,
            "city": city,
            "state": state,
            "country": country,
            "countryCode": addr.get("country_code", "").upper(),
            "postcode": addr.get("postcode") or "",
        })
        if len(results) >= limit:
            break

    payload = json.dumps(results).encode()
    _search_cache_put(cache_key, payload)
    return 200, {"Content-Type": "application/json"}, payload


def _handle_weather(params):
    """Proxy /api/weather to Open-Meteo (no API key required)."""
    try:
        lat = float(params["latitude"])
        lon = float(params["longitude"])
    except (KeyError, TypeError, ValueError):
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Missing or invalid latitude/longitude"}
        ).encode()
    if not -90 <= lat <= 90 or not -180 <= lon <= 180:
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Coordinates out of range"}
        ).encode()

    query = urllib.parse.urlencode({
        "latitude": str(lat),
        "longitude": str(lon),
        "current": "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,wind_speed_10m",
        "hourly": "temperature_2m,precipitation_probability,weather_code",
        "forecast_days": "1",
        "timezone": "auto",
    })
    status, resp_headers, body = _fetch_upstream(
        "https://api.open-meteo.com/v1/forecast?" + query,
        timeout=15,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body
    return 200, {"Content-Type": "application/json"}, body


def _handle_iss(params):
    """Proxy /api/iss to whereiss.at for current ISS position."""
    status, resp_headers, body = _fetch_upstream(
        "https://api.whereiss.at/v1/positions/now",
        timeout=10,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body
    return 200, {"Content-Type": "application/json"}, body


def _handle_earthquakes(params):
    """Proxy /api/earthquakes to USGS feed."""
    try:
        min_mag = float(params.get("minmagnitude", "2.5"))
        limit = int(params.get("limit", "100"))
    except (TypeError, ValueError):
        min_mag = 2.5
        limit = 100

    query = urllib.parse.urlencode({
        "format": "geojson",
        "starttime": "2026-01-01",
        "minmagnitude": str(min_mag),
        "limit": str(min(limit, 500)),
        "orderby": "time",
    })
    status, resp_headers, body = _fetch_upstream(
        "https://earthquake.usgs.gov/fdsnws/event/1/query?" + query,
        timeout=20,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body
    return 200, {"Content-Type": "application/json"}, body


def _handle_timezone(params):
    """Proxy /api/timezone to timeapi.io."""
    try:
        lat = float(params["latitude"])
        lon = float(params["longitude"])
    except (KeyError, TypeError, ValueError):
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Missing or invalid latitude/longitude"}
        ).encode()

    query = urllib.parse.urlencode({
        "latitude": str(lat),
        "longitude": str(lon),
    })
    status, resp_headers, body = _fetch_upstream(
        "https://timeapi.io/api/Time/current/coordinate?" + query,
        timeout=10,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body
    return 200, {"Content-Type": "application/json"}, body


def _handle_sunrise_sunset(params):
    """Proxy /api/sunrise-sunset to sunrise-sunset.org."""
    try:
        lat = float(params["latitude"])
        lon = float(params["longitude"])
    except (KeyError, TypeError, ValueError):
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Missing or invalid latitude/longitude"}
        ).encode()

    query = urllib.parse.urlencode({
        "lat": str(lat),
        "lng": str(lon),
        "formatted": "0",
    })
    status, resp_headers, body = _fetch_upstream(
        "https://api.sunrise-sunset.org/json?" + query,
        timeout=10,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body
    return 200, {"Content-Type": "application/json"}, body


def _handle_wikipedia(params):
    """Proxy /api/wikipedia to Wikipedia geosearch API for nearby landmarks/buildings."""
    try:
        lat = float(params["lat"])
        lon = float(params["lon"])
    except (KeyError, TypeError, ValueError):
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Missing or invalid lat/lon"}
        ).encode()
    if not -90 <= lat <= 90 or not -180 <= lon <= 180:
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Coordinates out of range"}
        ).encode()
    radius = max(100, min(int(params.get("radius", "5000")), 50000))
    limit = max(1, min(int(params.get("limit", "20")), 50))

    query = urllib.parse.urlencode({
        "action": "query",
        "list": "geosearch",
        "gscoord": f"{lat}|{lon}",
        "gsradius": str(radius),
        "gslimit": str(limit),
        "format": "json",
    })
    status, resp_headers, body = _fetch_upstream(
        "https://en.wikipedia.org/w/api.php?" + query,
        timeout=15,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body

    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        return 502, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Wikipedia returned invalid JSON"}
        ).encode()

    pages = data.get("query", {}).get("geosearch", [])
    results = []
    for p in pages:
        results.append({
            "title": p.get("title"),
            "lat": float(p.get("lat", 0)),
            "lon": float(p.get("lon", 0)),
            "pageid": p.get("pageid"),
            "dist": p.get("dist", 0),
        })
    return 200, {"Content-Type": "application/json"}, json.dumps(results).encode()


def _handle_wikipedia_extract(params):
    """Proxy /api/wikipedia-extract to Wikipedia extract API for article summary."""
    try:
        pageid = int(params["pageid"])
    except (KeyError, TypeError, ValueError):
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Missing or invalid pageid"}
        ).encode()

    query = urllib.parse.urlencode({
        "action": "query",
        "prop": "extracts|pageimages",
        "exintro": "1",
        "explaintext": "1",
        "exlimit": "1",
        "piprop": "thumbnail|original",
        "pithumbsize": "800",
        "pageids": str(pageid),
        "format": "json",
    })
    status, resp_headers, body = _fetch_upstream(
        "https://en.wikipedia.org/w/api.php?" + query,
        timeout=15,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body

    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        return 502, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Wikipedia returned invalid JSON"}
        ).encode()

    pages = data.get("query", {}).get("pages", {})
    page_key = str(pageid)
    page = pages.get(page_key, {}) if isinstance(pages, dict) else {}
    extract = page.get("extract", "") or ""
    thumbnail = (page.get("thumbnail") or {}).get("source", "") or ""
    original = (page.get("original") or {}).get("source", "") or ""
    return 200, {"Content-Type": "application/json"}, json.dumps({
        "extract": extract,
        "title": page.get("title", "") or "",
        "thumbnail": thumbnail,
        "image": original or thumbnail,
    }).encode()


def _handle_route(params):
    """Proxy /api/route to OSRM."""
    profile = params.get("profile", "driving")
    if profile not in ("driving", "walking", "cycling"):
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": f"Unknown profile: {profile}"}
        ).encode()
    try:
        from_lat = float(params["from_lat"])
        from_lon = float(params["from_lon"])
        to_lat = float(params["to_lat"])
        to_lon = float(params["to_lon"])
    except (KeyError, TypeError, ValueError):
        return 400, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Missing or invalid coordinates"}
        ).encode()

    for name, lat, lon in (("from", from_lat, from_lon), ("to", to_lat, to_lon)):
        if not _coord_pair_ok(lat, lon):
            return 400, {"Content-Type": "application/json"}, json.dumps(
                {"detail": f"Invalid {name} coordinate"}
            ).encode()

    coords = f"{from_lon},{from_lat};{to_lon},{to_lat}"
    query = urllib.parse.urlencode(
        {"overview": "full", "geometries": "geojson", "steps": "false"}
    )
    status, resp_headers, body = _fetch_upstream(
        f"https://router.project-osrm.org/route/v1/{profile}/{coords}?{query}",
        timeout=20,
    )

    # OSRM reports "no route exists" as HTTP 400 with code=NoRoute
    if status == 400:
        code = ""
        try:
            code = (json.loads(body) or {}).get("code", "")
        except Exception:
            pass
        return 404, {"Content-Type": "application/json"}, json.dumps(
            {"detail": f"No road route between those points ({code or 'NoRoute'})."}
        ).encode()
    if status != 200:
        return status, {"Content-Type": "application/json"}, body

    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        return 502, {"Content-Type": "application/json"}, json.dumps(
            {"detail": "Router returned invalid JSON"}
        ).encode()

    if data.get("code") != "Ok" or not data.get("routes"):
        return 404, {"Content-Type": "application/json"}, json.dumps(
            {"detail": f"No route found ({data.get('code', 'unknown')})"}
        ).encode()

    route = data["routes"][0]
    geometry = (route.get("geometry") or {}).get("coordinates") or []
    points = [
        {"lat": float(pt[1]), "lng": float(pt[0])}
        for pt in geometry
        if isinstance(pt, (list, tuple)) and len(pt) >= 2
    ]
    distance_km = float(route.get("distance", 0.0)) / 1000.0
    duration_s = float(route.get("duration", 0.0))

    result = {
        "distance": distance_km,
        "duration": duration_s,
        "points": points,
        "source": "osrm",
        "straightLine": _haversine_km(from_lat, from_lon, to_lat, to_lon),
    }
    return 200, {"Content-Type": "application/json"}, json.dumps(result).encode()


def _handle_opensky(params):
    """Proxy /api/opensky to OpenSky Network states/all."""
    # OpenSky free API: https://opensky-network.org/api/states/all
    # Optional bounding box: lamin, lamax, lomin, lomax
    query_parts = {}
    try:
        lat = float(params.get("lat"))
        lon = float(params.get("lon"))
        # Build a bounding box around the requested point (~500km)
        delta = 5.0  # degrees
        query_parts["lamin"] = str(lat - delta)
        query_parts["lamax"] = str(lat + delta)
        query_parts["lomin"] = str(lon - delta)
        query_parts["lomax"] = str(lon + delta)
    except (TypeError, ValueError):
        pass

    query = urllib.parse.urlencode(query_parts) if query_parts else ""
    url = "https://opensky-network.org/api/states/all"
    if query:
        url += "?" + query
    status, resp_headers, body = _fetch_upstream(url, timeout=20)
    if status != 200:
        return status, {"Content-Type": "application/json"}, body
    return 200, {"Content-Type": "application/json"}, body


def _handle_adsblol_mil(params):
    """Proxy /api/adsblol/mil to adsb.lol military feed."""
    status, resp_headers, body = _fetch_upstream(
        "https://api.adsb.lol/v2/mil",
        timeout=20,
    )
    if status != 200:
        return status, {"Content-Type": "application/json"}, body
    return 200, {"Content-Type": "application/json"}, body


def _handle_google_nearby_places(params):
    """Handle /api/google/nearby-places.

    Returns an empty places list (no Google API key configured).
    """
    return 200, {"Content-Type": "application/json"}, json.dumps({"places": []}).encode()


def _handle_hud_summary(body_bytes):
    """Handle POST /api/openai/hud-summary.

    Returns a graceful unconfigured response (no OpenAI integration in dev server).
    """
    payload = {
        "configured": False,
        "code": "OPENAI_NOT_CONFIGURED",
        "error": None,
        "summary": None,
    }
    return 200, {"Content-Type": "application/json"}, json.dumps(payload).encode()


class OptimizedHandler(http.server.SimpleHTTPRequestHandler):
    """HTTP handler with compression, caching, conditional requests, and API routing."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PROJECT_ROOT), **kwargs)

    def log_message(self, format, *args):
        print(f"[{self.log_date_time_string()}] {format % args}")

    def _parse_params(self):
        parsed = urllib.parse.urlparse(self.path)
        params = {}
        for part in parsed.query.split("&"):
            if "=" in part:
                k, v = part.split("=", 1)
                params[k] = urllib.parse.unquote(v)
        return parsed.path, params

    def _send_json(self, status, body, headers=None):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Timing-Allow-Origin", "*")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        for name, value in _cors_headers(self.headers.get("Origin")).items():
            self.send_header(name, value)
        if headers:
            for k, v in headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _serve_static(self):
        """Serve a file with compression and caching headers."""
        # Root path serves the app entry point from /static/
        if self.path == "/" or self.path == "/index.html":
            path = str(STATIC_DIR / "index.html")
        else:
            path = self.translate_path(self.path)
        if not path or not os.path.exists(path):
            self.send_error(404, "File not found")
            return None

        if os.path.isdir(path):
            index = Path(path) / "index.html"
            if index.exists():
                path = str(index)
            else:
                self.send_error(403, "Directory listing denied")
                return None

        path = Path(path)
        data, etag, mtime = _read_file(path)
        if data is None:
            self.send_error(404, "File not found")
            return None

        # Conditional request support
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Timing-Allow-Origin", "*")
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cache-Control", self._cache_control(path))
            self.end_headers()
            return None

        # Detect encoding
        ext = path.suffix.lower()
        content_type, _ = mimetypes.guess_type(str(path))
        if not content_type:
            content_type = "application/octet-stream"

        # Gzip compression for compressible types
        accept_encoding = self.headers.get("Accept-Encoding", "")
        use_gzip = (
            ext in COMPRESSIBLE
            and len(data) > 100
            and "gzip" in accept_encoding.lower()
        )

        if use_gzip:
            body = _gzip_data(data)
            content_encoding = "gzip"
        else:
            body = data
            content_encoding = None

        # Build response
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("ETag", etag)
        self.send_header("Last-Modified", self.date_time_string(mtime))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Timing-Allow-Origin", "*")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cache-Control", self._cache_control(path))

        if content_encoding:
            self.send_header("Content-Encoding", content_encoding)
        self.send_header("Vary", "Accept-Encoding")

        self.end_headers()
        return body

    def _cache_control(self, path):
        """Return Cache-Control header based on file type and versioning."""
        query = self.path.split("?", 1)[1] if "?" in self.path else ""
        params = {}
        for part in query.split("&"):
            if "=" in part:
                k, v = part.split("=", 1)
                params[k] = v
        if params.get("v"):
            return "public, max-age=31536000, immutable"
        ext = path.suffix.lower()
        if ext in (".html",):
            return "public, max-age=0, must-revalidate"
        return "public, max-age=60, must-revalidate"

    def do_GET(self):
        path, params = self._parse_params()

        # API routes
        if path == "/api/geocode":
            status, headers, body = _handle_geocode(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/reverse-geocode":
            status, headers, body = _handle_reverse_geocode(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/search":
            status, headers, body = _handle_search(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/suggest":
            status, headers, body = _handle_suggest(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/weather":
            status, headers, body = _handle_weather(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/iss":
            status, headers, body = _handle_iss(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/earthquakes":
            status, headers, body = _handle_earthquakes(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/timezone":
            status, headers, body = _handle_timezone(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/sunrise-sunset":
            status, headers, body = _handle_sunrise_sunset(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/wikipedia":
            status, headers, body = _handle_wikipedia(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/wikipedia-extract":
            status, headers, body = _handle_wikipedia_extract(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/route":
            status, headers, body = _handle_route(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/opensky":
            status, headers, body = _handle_opensky(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/adsblol/mil":
            status, headers, body = _handle_adsblol_mil(params)
            self._send_json(status, body, headers)
            return
        if path == "/api/google/nearby-places":
            status, headers, body = _handle_google_nearby_places(params)
            self._send_json(status, body, headers)
            return
        if path == "/health":
            self._send_json(200, json.dumps({"status": "ok"}).encode())
            return

        # Static files
        body = self._serve_static()
        if body is not None:
            self.wfile.write(body)

    def do_POST(self):
        path, params = self._parse_params()
        if path == "/api/openai/hud-summary":
            content_length = int(self.headers.get("Content-Length", 0))
            body_bytes = self.rfile.read(content_length) if content_length > 0 else b""
            status, headers, body = _handle_hud_summary(body_bytes)
            self._send_json(status, body, headers)
            return
        self.send_error(405, "Method Not Allowed")

    def do_OPTIONS(self):
        path, _ = self._parse_params()
        if not path.startswith("/api/"):
            self.send_error(404, "Not Found")
            return

        origin = self.headers.get("Origin")
        if origin and origin.rstrip("/") not in ALLOWED_CORS_ORIGINS:
            self._send_json(
                403,
                json.dumps({"detail": "Origin is not allowed"}).encode(),
            )
            return

        requested_method = self.headers.get("Access-Control-Request-Method", "").upper()
        if requested_method and requested_method not in {"GET", "POST"}:
            self._send_json(
                403,
                json.dumps({"detail": "Requested method is not allowed"}).encode(),
            )
            return

        requested_headers = {
            header.strip().lower()
            for header in self.headers.get("Access-Control-Request-Headers", "").split(",")
            if header.strip()
        }
        if requested_headers - {"content-type", "authorization"}:
            self._send_json(
                403,
                json.dumps({"detail": "Requested headers are not allowed"}).encode(),
            )
            return

        self.send_response(204)
        for name, value in _cors_headers(origin).items():
            self.send_header(name, value)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    print("=" * 60)
    print("MAP ENGINE - OPTIMIZED HTTP SERVER")
    print("=" * 60)
    print(f"Serving directory: {STATIC_DIR}")
    print(f"Server running at: http://{HOST}:{PORT}")
    print(f"API endpoints: /api/geocode, /api/route, /health")
    print(f"Compression: gzip (text/CSS/JS/SVG/JSON)")
    print(f"Caching: versioned=1yr immutable, unversioned=60s revalidate")
    print("Press Ctrl+C to stop the server")
    print("=" * 60)
    print()

    if not STATIC_DIR.exists():
        print(f"ERROR: Static directory not found: {STATIC_DIR}")
        sys.exit(1)

    index_file = STATIC_DIR / "index.html"
    if not index_file.exists():
        print(f"ERROR: index.html not found in {STATIC_DIR}")
        sys.exit(1)

    try:
        with ReusableTCPServer((HOST, PORT), OptimizedHandler) as httpd:
            print(f"[OK] Server started on port {PORT}")
            print(f"   Open: http://{HOST}:{PORT}")
            httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n\nServer stopped by user")
    except OSError as e:
        if e.errno == 10048:
            print(f"\n[ERROR] Port {PORT} is already in use")
            print(f"   Try: netstat -ano | findstr :{PORT}")
        else:
            print(f"\n[ERROR] {e}")
        sys.exit(1)
    except Exception as e:
        print(f"\n[ERROR] {e}")
        sys.exit(1)


if __name__ == "__main__":
    main()
