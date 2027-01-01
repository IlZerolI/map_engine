# Map Engine

A Cesium-based geospatial map engine. The front end is a single-page app in
`static/`. The back end is `server.py`, a lightweight HTTP server that serves
the static assets and proxies a set of free public data APIs (geocoding,
weather, ISS, earthquakes, Wikipedia, routing, flights, and others).

## Project Structure

```
map_engine/
├── server.py            # HTTP server + API proxy (port 8000 by default)
├── static/              # Front end
│   ├── index.html       # single-page shell
│   ├── app.css          # layout + theming
│   ├── favicon.svg      # icons
│   ├── js/              # ES modules (entry: js/main.js)
│   ├── tests/           # JS unit tests (node --test)
│   └── sw.js            # service worker
├── tests/               # Python tests (pytest)
├── tools/               # CDP verification harnesses
├── requirements.txt     # Python dependencies
├── package.json         # npm test script
├── Dockerfile           # container image for the server
├── render.yaml          # Render Blueprint
└── .github/workflows/   # GitHub Pages deployment
```

## Setup

```bash
python -m venv .venv
.venv\Scripts\activate          # Windows
pip install -r requirements.txt
npm install                     # optional, no runtime deps
```

## Usage

### Run the server

```bash
python server.py                # serves on http://127.0.0.1:8000
```

Then open <http://localhost:8000>.

### Run tests

```bash
npm test                        # JS tests (node --test)
python -m pytest tests/ -v      # Python tests
```

### Environment variables

- `PORT` / `MAP_ENGINE_PORT`  -  listen port (default 8000).
- `MAP_ENGINE_HOST`  -  bind host (default 127.0.0.1).
- `MAP_ENGINE_ALLOWED_ORIGINS`  -  comma-separated CORS origins.

## GitHub Pages

The `main` branch workflow publishes the frontend from `static/` at
<https://ilzeroli.github.io/map_engine/>. The Python API is not hosted by
GitHub Pages. After deploying the API, set the repository Actions variable
`MAP_ENGINE_API_BASE_URL` to its HTTPS origin and allow
`https://ilzeroli.github.io` in the API's CORS configuration.

## Notes

The Python server implements proxy endpoints for free public data services.
It does not store data or require a database. Containerizing it (Dockerfile)
does not add missing endpoints; those must be implemented separately.