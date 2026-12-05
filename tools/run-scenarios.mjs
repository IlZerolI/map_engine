import fs from 'node:fs';
import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const SARAJEVO = { lon: 18.4131, lat: 43.8563 };
const LONDON = { lon: -0.1278, lat: 51.5074 };

const FPS_PROBE = `(async () => {
  const deltas = [];
  let last = performance.now();
  await new Promise((resolve) => {
    const tick = (now) => {
      deltas.push(now - last);
      last = now;
      if (deltas.length < 150) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
    setTimeout(resolve, 8000);
  });
  deltas.shift();
  const sorted = [...deltas].sort((a, b) => a - b);
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 0;
  const total = deltas.reduce((a, b) => a + b, 0);
  return {
    frames: deltas.length,
    fps: deltas.length ? +(1000 / (total / deltas.length)).toFixed(1) : 0,
    p50: +pick(0.5).toFixed(1),
    p95: +pick(0.95).toFixed(1),
    max: +Math.max(...deltas).toFixed(1),
    over33ms: deltas.filter((d) => d > 33).length,
    over50ms: deltas.filter((d) => d > 50).length,
  };
})()`;

async function main() {
  const { reused } = await launch();
  const { cdp, sessionId } = await connect('http://127.0.0.1:8000/');
  await setup(cdp, sessionId);

  const net = [];
  cdp.events = net;

  const ready = await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
  if (!ready) {
    const state = await evaluate(cdp, sessionId, '({ title: document.title, url: location.href, cesium: typeof window.Cesium, viewerEl: !!document.querySelector(".cesium-viewer"), ready: document.readyState })');
    throw new Error('viewer never initialised: ' + JSON.stringify(state));
  }

  await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer || window.__mapEngineViewer; return v && v.scene.globe.tilesLoaded; })()');
  await sleep(4000);

  const info = await evaluate(cdp, sessionId, `(() => {
    const v = window.__cesiumViewer || window.__mapEngineViewer;
    const gl = v.scene.context._gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      visibility: document.visibilityState,
      viewport: [window.innerWidth, window.innerHeight],
      dpr: window.devicePixelRatio,
      renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'n/a',
      version: gl.getParameter(gl.VERSION),
      entities: v.entities.values.length,
      imagery: v.imageryLayers.length,
    };
  })()`);

  await evaluate(cdp, sessionId, `(() => {
    window.__pe = window.__cesiumViewer || window.__mapEngineViewer;
    window.__goto = (lon, lat, alt, pitch = -90) => {
      window.__pe.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(lon, lat, alt),
        orientation: { heading: 0, pitch: Cesium.Math.toRadians(pitch), roll: 0 },
      });
    };
    window.__poiStats = () => {
      const v = window.__pe;
      const list = v.entities.values.filter((e) => e._lat !== undefined || e.lat !== undefined);
      return {
        total: list.length,
        clusters: list.filter((e) => e._isCluster).length,
        singles: list.filter((e) => !e._isCluster).length,
        labelsVisible: list.filter((e) => e.label && e.label.show && e.label._text).length,
        clusterCounts: list.filter((e) => e._isCluster).map((e) => e._clusterMembers?.length || 0).sort((a, b) => b - a).slice(0, 8),
      };
    };
    return true;
  })()`);

  const results = { info, views: [] };

  async function goto(name, target, alt, pitch = -90) {
    net.length = 0;
    const startedAt = Date.now();
    const tileStart = await evaluate(cdp, sessionId, '(() => { const v = window.__pe; return { ready: v.scene.globe.tilesLoaded, pending: v.scene.globe.tilesLoaded ? 0 : 1 }; })()');
    await evaluate(cdp, sessionId, `window.__goto(${target.lon}, ${target.lat}, ${alt}, ${pitch})`);
    const loaded = await waitFor(
      cdp,
      sessionId,
      '(() => { const v = window.__pe; return v.scene.globe.tilesLoaded; })()',
      30000,
    );
    const tileMs = Date.now() - startedAt;
    // POI refresh is debounced 700 ms after the camera settles
    await sleep(2200);
    const stats = await evaluate(cdp, sessionId, 'window.__poiStats()');
    const fps = await evaluate(cdp, sessionId, FPS_PROBE);
    const file = await shot(cdp, sessionId, `${name}.png`);

    const tileRequests = net
      .filter((e) => e.method === 'Network.requestWillBeSent' && e.sessionId === sessionId)
      .map((e) => e.params.request.url)
      .filter((u) => /arcgisonline|world_imagery|MapServer\/tile|\.jpe?g/i.test(u));
    const unique = new Set(tileRequests);
    results.views.push({
      name,
      alt,
      pitch,
      tileMs,
      tilesLoaded: loaded,
      tileRequests: tileRequests.length,
      uniqueTileRequests: unique.size,
      duplicateTileRequests: tileRequests.length - unique.size,
      ...stats,
      fps,
      screenshot: file,
      initialTileState: tileStart,
    });
    console.log(name, JSON.stringify({ tileMs, ...stats, fps: fps.fps, p95: fps.p95, tiles: tileRequests.length }));
  }

  await goto('10-world', SARAJEVO, 12000000);
  await goto('11-country', SARAJEVO, 700000);
  await goto('12-city', SARAJEVO, 14000);
  await goto('13-dense', SARAJEVO, 3000);
  await goto('14-street', SARAJEVO, 500, -55);
  await goto('15-london-city', LONDON, 14000);

  // Marker rendering cost: same view with POI entities hidden, then restored.
  const markerCost = await evaluate(cdp, sessionId, `(async () => {
    const v = window.__pe;
    const probe = async () => {
      const deltas = []; let last = performance.now();
      await new Promise((resolve) => {
        const tick = (now) => { deltas.push(now - last); last = now; if (deltas.length < 90) requestAnimationFrame(tick); else resolve(); };
        requestAnimationFrame(tick);
        setTimeout(resolve, 5000);
      });
      deltas.shift();
      const total = deltas.reduce((a, b) => a + b, 0);
      return +(total / deltas.length).toFixed(2);
    };
    const pois = v.entities.values.filter((e) => e.billboard || e.label);
    const before = await probe();
    pois.forEach((e) => { e.show = false; });
    await new Promise((r) => setTimeout(r, 800));
    const hidden = await probe();
    pois.forEach((e) => { e.show = true; });
    return { withMarkersMs: before, withoutMarkersMs: hidden, markerEntities: pois.length };
  })()`);

  results.markerCost = markerCost;

  fs.writeFileSync('screenshots/metrics.json', JSON.stringify(results, null, 2));
  console.log('\nmarkerCost', JSON.stringify(markerCost));
  console.log('renderer', info.renderer, '| viewport', info.viewport.join('x'), '| visibility', info.visibility);
  process.exit(0);
}

main().catch((err) => {
  console.error('FAILED', err);
  process.exit(1);
});
