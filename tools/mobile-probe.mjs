import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId);
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sessionId);
await cdp.send('Page.reload', {}, sessionId);
await sleep(9000);

const out = await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  const canvasConnected = !!(v && v.scene && v.scene.canvas && v.scene.canvas.isConnected);
  const before = v ? Math.round(Cesium.Cartographic.fromCartesian(v.camera.position).height) : null;
  if (v) v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 1200) });
  return {
    viewer: !!v,
    canvasConnected,
    destroyed: v ? v.isDestroyed() : null,
    canvases: document.querySelectorAll('canvas').length,
    heightBefore: before,
    heightAfter: v ? Math.round(Cesium.Cartographic.fromCartesian(v.camera.position).height) : null,
    loadingVisible: (() => { const l = document.getElementById('loading-screen'); return l ? getComputedStyle(l).display : 'none'; })(),
    searchRows: document.querySelectorAll('#search-suggestions .suggestion-item').length,
  };
})()`);
console.log(JSON.stringify(out, null, 2));
await sleep(1200);
const after = await evaluate(cdp, sessionId, `Math.round(Cesium.Cartographic.fromCartesian(window.__cesiumViewer.camera.position).height)`);
console.log('height 1.2s later', after);

const net = await evaluate(cdp, sessionId, `(async () => {
  try {
    const r = await fetch('/api/search?q=sarajevo&limit=5');
    const j = await r.json();
    return { status: r.status, keys: Object.keys(j), count: Array.isArray(j) ? j.length : (j.results ? j.results.length : null) };
  } catch (e) { return String(e); }
})()`);
console.log('api', JSON.stringify(net));

await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
