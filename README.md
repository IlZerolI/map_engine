# Map Engine

A high-performance geospatial map engine: an OSM → binary chunk import pipeline,
a viewport query service, and a Cesium-based front end with live data layers.

## Project Structure

```
map_engine/
├── backend/                     # FastAPI application
│   ├── main.py                  #   app factory, routes, static mounts
│   └── query_debug.py           #   query timing diagnostics endpoint
├── binary/                      # Binary chunk format
│   ├── schema.py                #   feature schema definitions
│   ├── reader.py                #   chunk reader
│   ├── writer.py                #   chunk writer
│   └── string_table.py          #   shared string interning
├── core/                        # Geometry / tile primitives
│   ├── coordinates.py           #   lat/lng <-> tile math
│   ├── tile_system.py           #   tile pyramid + chunk addressing
│   └── camera.py                #   camera math shared with the client
├── data/                        # Data acquisition services
│   └── satellite_provider.py    #   satellite tile fetch + disk cache
├── importers/                   # OSM import pipeline
│   ├── osm_parser.py            #   OSM XML/PBF parsing
│   ├── classifier.py            #   feature classification
│   ├── encoder.py               #   encoder into the binary format
│   └── pipeline.py              #   end-to-end import orchestration
├── query/                       # Viewport query layer
│   ├── engine.py                #   query execution
│   ├── viewport.py              #   viewport -> tile resolution
│   ├── filters.py               #   predicate filtering
│   ├── serialize.py             #   GeoJSON / MVT serialization
│   └── router.py                #   HTTP + CLI interface
├── spatial/                     # Spatial indexing
│   ├── geohash.py               #   geohash encode/decode
│   └── index.py                 #   index over .mapchunk files
├── scripts/                     # Developer tooling
│   ├── convert.py               #   OSM -> binary chunks
│   ├── replay.py                #   query trace replay
│   ├── check_structure.py       #   repo health check (links, dead code, empty dirs)
│   ├── audit_module_paths.py    #   exhaustive front-end module reference audit
│   └── verify_live_assets.py    #   boots the server, asserts every asset serves 200
├── tests/                       # pytest suite (unit + integration + benchmarks)
├── static/                      # Front end
│   ├── index.html               #   single-page shell
│   ├── style.css, theme.css     #   layout + theming
│   ├── favicon.svg, *.svg       #   icons
│   ├── models/                  #   glTF assets (airplane, jet)
│   └── js/
│       ├── main.js              #   ENTRY POINT — the only root-level module
│       ├── app/                 #   Cesium application + viewer bootstrap
│       ├── core/                #   camera, orbit, focus, render governor
│       ├── cockpit/             #   cockpit vision/tracking + focus policy
│       ├── data/                #   live data layers (satellites, flights, detection…)
│       │   └── local_data/      #     bundled offline geometry packs (JSON)
│       ├── overlays/            #   world overlay, bloom, celestial ring
│       ├── annotations/         #   annotation resolution + renderers
│       ├── ui/                  #   HUD, locations, map stack, share links
│       ├── startup/             #   first-run experience, key setup, startup flow
│       ├── styles/              #   post-process shader presets
│       ├── voice/               #   voice-command runtime
│       ├── scenes/              #   scripted scene director
│       └── standalone/          #   non-Cesium fallback shell
├── docker-compose.yml
├── Dockerfile
├── requirements.txt
└── server.py                    # convenience launcher
```

Only `static/js/main.js` lives at the JS root — every other module is grouped by
responsibility so imports read as `../core/camera.js`, `../ui/hud.js`, etc.

## Setup

```bash
python -m venv .venv
.venv\Scripts\activate          # Windows
pip install -r requirements.txt
```

## Usage

### Run the server

```bash
python server.py                # or: uvicorn backend.main:app --reload
```

Then open <http://localhost:8000>.

### Convert OSM to binary chunks

```bash
python -m scripts.convert data/sample.osm db/tiles
```

### Query viewport (CLI)

```bash
python -m query.router --min-lat 43.85 --min-lng 18.35 --max-lat 43.86 --max-lng 18.37 --zoom 14
```

### Run tests

```bash
pytest tests/ -v
```

### Check repo health

Three complementary checks. Run the first two after any file move or rename;
run the third before pushing, since it catches problems only visible at runtime.

```bash
python scripts/check_structure.py     # import links, dynamic imports, reachability, empty dirs
python scripts/audit_module_paths.py  # every .js path literal resolves (incl. string tables)
python scripts/verify_live_assets.py  # boots server.py, asserts all assets return 200
```

> **Why all three?** `check_structure.py` walks the import graph, so it cannot
> see modules loaded by a path stored in a data structure. `audit_module_paths.py`
> covers those by scanning path literals. `verify_live_assets.py` is the only one
> that proves the server actually serves every module — the check that would have
> caught a deleted file that the static graph still "resolved".
>
> Do not delete files based on reachability output alone. A too-narrow import
> regex once caused live modules to be reported as dead code.

## API

### Query Endpoint

```
GET /query?min_lat={min_lat}&min_lng={min_lng}&max_lat={max_lat}&max_lng={max_lng}&zoom={zoom}&format={geojson|mvt}
```

### Health Check

```
GET /health
```

## GitHub Pages

The `main` branch workflow publishes the frontend from `static/` at
<https://ilzeroli.github.io/map_engine/>. The Python API is not hosted by GitHub
Pages. After deploying the API, set the repository Actions variable
`MAP_ENGINE_API_BASE_URL` to its HTTPS origin and allow
`https://ilzeroli.github.io` in the API's CORS configuration.

### Preparing the API container

`Dockerfile` packages `server.py` and `static/` for a container host. The
container listens on `0.0.0.0:8000`; local runs remain bound to loopback by
default. Set `MAP_ENGINE_ALLOWED_ORIGINS=https://ilzeroli.github.io` on the API
host to permit browser requests from the Pages site. CORS limits which browser
origins can read responses; it is not API authentication or rate limiting.

The AZD/Bicep files under `infra/` define a scale-to-zero Container App, an
authenticated ACR, a user-assigned identity, and Log Analytics. The Bicep image
parameter has a temporary hello-world default so provisioning can complete;
`azd up` must finish its build/deploy phase to replace it with this project's
API image. Do not stop after provisioning. Scaling to zero does not eliminate
the registry or log-ingestion charges, so review current Azure pricing before
creating resources.

Do not commit provider credentials. Put server-side credentials in the hosting
platform's secret settings, then add backend handlers that read those secrets.
Google Maps browser keys and Cesium Ion tokens used by the static frontend
cannot be hidden from visitors; restrict them to the Pages referrer, enable
only the required APIs, and set provider-side quotas.

The current Python server implements only a subset of the `/api/*` routes used
by the frontend. Containerizing it does not add missing endpoints or enable
paid provider integrations; those need to be implemented and configured
separately before all live-data features will work.

### Render free-tier deployment

`render.yaml` defines a free Docker web service in Frankfurt with a `/health`
check and CORS limited to the GitHub Pages origin. To create it, sign in to
Render, create a Blueprint from this repository's `main` branch, review the
service as **Free**, and apply it. The generated `onrender.com` URL is the API
origin; add that URL as the GitHub Actions repository variable
`MAP_ENGINE_API_BASE_URL` to route frontend `/api/*` calls to it. Do not put
provider secrets in this Blueprint or in GitHub Pages.
