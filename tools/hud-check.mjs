import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/?perf=1'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)', 40000);
await sleep(9000);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)', 30000);
await evaluate(cdp, sessionId, `window.__cesiumViewer && window.__cesiumViewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 900), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-60), roll: 0 } })`);
await sleep(3500);

const hud = await evaluate(cdp, sessionId, `(() => {
  const el = document.getElementById('perf-hud');
  if (!el) return 'missing';
  return { display: getComputedStyle(el).display, text: el.textContent.replace(/\\s+/g, ' ').trim().slice(0, 260) };
})()`);

const raf = await evaluate(cdp, sessionId, `new Promise((resolve) => {
  let n = 0; const deltas = []; let prev = performance.now(); const t0 = prev;
  const tick = (t) => { n++; deltas.push(t - prev); prev = t; if (t - t0 < 3000) requestAnimationFrame(tick); else resolve({ frames: n, fps: +(n / ((t - t0) / 1000)).toFixed(1), p50: +deltas.sort((a, b) => a - b)[Math.floor(deltas.length / 2)].toFixed(1) }); };
  requestAnimationFrame(tick);
})`);

const entities = await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  if (!v) return null;
  return { total: v.entities.values.length, clusters: v.entities.values.filter((e) => e._isCluster).length };
})()`);

console.log(JSON.stringify({ hud, raf, entities }, null, 2));
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
