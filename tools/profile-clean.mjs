import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await cdp.send('Browser.setWindowBounds', {
  windowId: (await cdp.send('Browser.getWindowForTarget', { targetId })).windowId,
  bounds: { windowState: 'normal', left: 40, top: 40, width: 1460, height: 1000 },
}).catch(() => {});
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer || window.__mapEngineViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(3000);

const SAMPLE = (n) => `(async () => {
  const d = []; let last = performance.now();
  await new Promise((resolve) => {
    const tick = (now) => { d.push(now - last); last = now; if (d.length < ${n}) requestAnimationFrame(tick); else resolve(); };
    requestAnimationFrame(tick);
    setTimeout(resolve, 10000);
  });
  d.shift();
  const total = d.reduce((a, b) => a + b, 0);
  const sorted = [...d].sort((a, b) => a - b);
  return { fps: +(1000 / (total / d.length)).toFixed(1), p50: +sorted[Math.floor(sorted.length / 2)].toFixed(1), frames: d.length };
})()`;

const run = (js) => evaluate(cdp, sessionId, js);
const sample = () => evaluate(cdp, sessionId, SAMPLE(30));

await run(`(() => {
  const v = window.__cesiumViewer || window.__mapEngineViewer;
  window.__pe = v;
  v.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 3000),
    orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 },
  });
  return true;
})()`);
await sleep(3000);

const out = {};
out.baseline = await sample();
out.resolutionScale = await run('window.__pe.resolutionScale');

const stages = await run(`(() => { const s = window.__pe.scene.postProcessStages; const r = []; for (let i = 0; i < s.length; i++) r.push([s.get(i).name, s.get(i).enabled]); return r; })()`);
out.stages = stages;

await run(`(() => { const s = window.__pe.scene.postProcessStages; for (let i = 0; i < s.length; i++) s.get(i).enabled = false; return true; })()`);
await sleep(800);
out.noPost = await sample();

await run(`(() => { window.__pe.resolutionScale = 0.65; return true; })()`);
await sleep(800);
out.scale65 = await sample();
await run(`(() => { window.__pe.resolutionScale = 1; return true; })()`);

// Bare Cesium viewer for a reference frame cost on this GPU
const bare = await run(`(async () => {
  const host = document.createElement('div');
  host.id = '__bare';
  host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#000';
  document.body.appendChild(host);
  const bareViewer = new Cesium.Viewer(host, {
    imageryProvider: new Cesium.ArcGisMapServerImageryProvider({
      url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer',
    }),
    baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false,
    navigationHelpButton: false, animation: false, timeline: false, fullscreenButton: false,
    selectionIndicator: false, infoBox: false, requestRenderMode: false,
  });
  bareViewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 3000),
    orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 },
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 40 && !bareViewer.scene.globe.tilesLoaded; i++) await wait(250);
  await wait(2500);
  const d = []; let last = performance.now();
  await new Promise((resolve) => {
    const tick = (now) => { d.push(now - last); last = now; if (d.length < 30) requestAnimationFrame(tick); else resolve(); };
    requestAnimationFrame(tick);
    setTimeout(resolve, 10000);
  });
  d.shift();
  const total = d.reduce((a, b) => a + b, 0);
  window.__bareViewer = bareViewer;
  return { fps: +(1000 / (total / d.length)).toFixed(1), p50: +(total / d.length).toFixed(1), frames: d.length };
})()`);
out.bareCesium = bare;

await run(`(() => { window.__bareViewer.destroy(); document.getElementById('__bare').remove(); return true; })()`);

console.log(JSON.stringify(out, null, 2));
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
