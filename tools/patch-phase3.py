import pathlib, re, sys

p = pathlib.Path('static/js/mapFeatures.js')
s = p.read_text(encoding='utf-8', newline='')

def sub(pattern, repl, count=1, flags=0, label=''):
    global s
    new, n = re.subn(pattern, repl, s, count=count, flags=flags)
    if n == 0:
        print('MISS:', label or pattern[:60]); sys.exit(1)
    s = new

# 1. imports
sub(r"(import \{ createSearchController, SEARCH_CATEGORIES \} from '\./ui/searchUI\.js';)",
    r"\1\nimport { createCameraCoordinator } from './core/cameraCoordinator.js';\nimport {\n  LABEL_MODES,\n  LABEL_MODE_META,\n  labelPolicy,\n  readLabelMode,\n  writeLabelMode,\n} from './ui/labelModes.js';",
    label='imports')

# 2. module state + svg cache
sub(r"let infoWinResizeObserver = null;",
    """let infoWinResizeObserver = null;

/** Label visibility mode (persisted) and the labels that must never be hidden. */
let labelMode = readLabelMode();
const pinnedEntities = new Set();
let labelMpp = 0.35;

/**
 * Data-URI cache for marker/cluster artwork. Every POI refresh used to rebuild
 * and URL-encode an SVG per entity (30 of them per camera settle); the artwork
 * only depends on colour + category, so a handful of strings are reused.
 */
const svgUriCache = new Map();
function svgDataUri(key, build) {
  let uri = svgUriCache.get(key);
  if (!uri) {
    uri = 'data:image/svg+xml;utf8,' + encodeURIComponent(build());
    svgUriCache.set(key, uri);
  }
  return uri;
}""",
    label='state')

# 3. cluster artwork cache
sub(r"    const svg = clusterSvg\(c\.count, '#ff8a3d'\);",
    "    const imageUri = svgDataUri(`cluster:${Math.min(c.count, 100)}`, () => clusterSvg(c.count, '#ff8a3d'));",
    label='cluster svg')
sub(r"(name: `\$\{c\.count\} places`,(?:\r?\n\s*position: pos,)?\r?\n\s*billboard: \{\r?\n\s*)image: 'data:image/svg\+xml;utf8,' \+ encodeURIComponent\(svg\),",
    r"\1image: imageUri,",
    label='cluster image')

# 4. marker artwork cache
sub(r"    const svg = markerSvg\(color, iconPath\);",
    "    const imageUri = svgDataUri(`marker:${color}:${categoryKey}`, () => markerSvg(color, iconPath));",
    label='marker svg')
sub(r"(name: r\.title,\r?\n\s*position: pos,\r?\n\s*billboard: \{\r?\n\s*)image: 'data:image/svg\+xml;utf8,' \+ encodeURIComponent\(svg\),",
    r"\1image: imageUri,",
    label='marker image')

# 5. declutter rewrite
declutter = '''/**
 * Place labels for the current camera scale using the active label mode.
 *
 * Done in metres rather than pixels: `scene.cartesianToCanvasCoordinates` and
 * its siblings return nonsense in this SCENE2D setup (tens of millions of
 * pixels), so screen-space collision silently hid every label. The current
 * metres-per-pixel is exact, so converting label sizes into metres is both
 * correct and cheap (no per-marker projection).
 *
 * Pinned labels (selected place / hovered marker) are placed first and are
 * never hidden; ordinary labels fill whatever space is left, according to the
 * mode's budget.
 */
function applyLabelDeclutter(mpp) {
  labelMpp = mpp;
  const Cesium = globalThis.Cesium;
  const metresPerDegree = 111320;
  const policy = labelPolicy(labelMode, { pinned: pinnedEntities.size });
  const placed = [];

  // Cluster badges are obstacles (a name must not sit on top of a count), but
  // individual pins are not: treating every pin as an obstacle at street zoom
  // dropped almost every label, and a name next to another pin reads fine.
  for (const entity of poiEntities) {
    if (!entity._isCluster) continue;
    const lat = entity._lat ?? entity.lat;
    const lon = entity._lon ?? entity.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const half = 25 * mpp;
    placed.push({ lat, lon, halfW: half, halfH: half, owner: entity });
  }

  // Pinned first, so a selected place always keeps its name.
  const ordered = poiEntities
    .filter((entity) => entity.label && !entity._isCluster)
    .sort((a, b) => Number(pinnedEntities.has(b)) - Number(pinnedEntities.has(a)));

  let unpinnedPlaced = 0;

  for (const entity of ordered) {
    const pinned = pinnedEntities.has(entity);
    if (!pinned && unpinnedPlaced >= policy.unpinnedBudget) {
      entity.label.show = false;
      continue;
    }
    const lat = entity._lat ?? entity.lat;
    const lon = entity._lon ?? entity.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      entity.label.show = false;
      continue;
    }
    const text = String(entity.label.text);
    const width = Math.min(240, 14 + text.length * 6.4);
    const halfW = (width / 2) * mpp;
    const halfH = 9 * mpp;
    const metresPerLon = metresPerDegree * Math.cos((lat * Math.PI) / 180);

    let chosen = null;
    for (const offsetPx of policy.candidates) {
      const boxLat = lat + (-offsetPx * mpp) / metresPerDegree;
      const clashes = placed.some((p) => {
        if (p.owner === entity) return false;
        const dx = Math.abs((lon - p.lon) * metresPerLon);
        const dy = Math.abs((boxLat - p.lat) * metresPerDegree);
        return dx < halfW + p.halfW && dy < halfH + p.halfH;
      });
      if (!clashes) {
        chosen = { offsetPx, boxLat };
        break;
      }
    }

    // A pinned name is shown even when it must overlap: hiding the place the
    // user just selected is worse than a little crowding.
    if (!chosen) {
      if (!pinned) {
        entity.label.show = false;
        continue;
      }
      chosen = { offsetPx: -23, boxLat: lat + (23 * mpp) / metresPerDegree };
    }

    entity.label.show = true;
    entity.label.pixelOffset = new Cesium.Cartesian2(0, chosen.offsetPx);
    placed.push({ lat: chosen.boxLat, lon, halfW, halfH, owner: entity });
    if (!pinned) unpinnedPlaced += 1;
  }
}

/** Re-run the (cheap) label plan once the next frame knows the real camera. */
function scheduleLabelRefresh() {
  const viewer = window.__mapEngineViewer;
  if (!viewer || pendingDeclutter) return;
  pendingDeclutter = () => {
    pendingDeclutter = null;
    applyLabelDeclutter(labelMpp);
  };
  viewer.scene.postRender.addEventListener(pendingDeclutter);
}

/** Keep a marker's name visible regardless of the mode (selection / hover). */
function pinLabel(entity, pinned = true) {
  if (!entity || entity._isCluster || !entity.label) return;
  const had = pinnedEntities.has(entity);
  if (pinned === had) return;
  if (pinned) pinnedEntities.add(entity);
  else pinnedEntities.delete(entity);
  scheduleLabelRefresh();
}
'''
sub(r"/\*\*\r?\n \* Hide labels that would overlap a marker badge or an already-placed label\.[\s\S]*?\r?\n\}\r?\n\r?\n/\*\* Setup camera move handler",
    lambda m: declutter + "\n/** Setup camera move handler",
    label='declutter')

# 6. hover pinning
sub(r"      if \(isPoi && entity !== lastHoveredEntity\) \{\r?\n        lastHoveredEntity = entity;\r?\n        showPoiTooltip\(entity, clientX, clientY\);\r?\n      \} else if \(!isPoi && lastHoveredEntity\) \{\r?\n        lastHoveredEntity = null;\r?\n        hidePoiTooltip\(\);\r?\n      \}",
    """      if (isPoi && entity !== lastHoveredEntity) {
        if (lastHoveredEntity) pinLabel(lastHoveredEntity, false);
        lastHoveredEntity = entity;
        // In the on-demand / selected modes the name appears with the tooltip.
        pinLabel(entity, true);
        showPoiTooltip(entity, clientX, clientY);
      } else if (!isPoi && lastHoveredEntity) {
        pinLabel(lastHoveredEntity, false);
        lastHoveredEntity = null;
        hidePoiTooltip();
      }""",
    label='hover pin')

sub(r"  canvas\.addEventListener\('mouseleave', \(\) => \{\r?\n    lastHoveredEntity = null;\r?\n    hidePoiTooltip\(\);\r?\n  \}\);",
    """  canvas.addEventListener('mouseleave', () => {
    if (lastHoveredEntity) pinLabel(lastHoveredEntity, false);
    lastHoveredEntity = null;
    hidePoiTooltip();
  });""",
    label='mouseleave pin')

p.write_text(s, encoding='utf-8', newline='')
print('mapFeatures part 1 written, bytes', len(s))
