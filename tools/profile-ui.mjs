import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer || window.__mapEngineViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(2500);

const SAMPLE = `(async () => {
  const d = []; let last = performance.now();
  await new Promise((resolve) => {
    const tick = (now) => { d.push(now - last); last = now; if (d.length < 15) requestAnimationFrame(tick); else resolve(); };
    requestAnimationFrame(tick);
    setTimeout(resolve, 5000);
  });
  d.shift();
  const total = d.reduce((a, b) => a + b, 0);
  const sorted = [...d].sort((a, b) => a - b);
  return { ms: +(total / d.length).toFixed(1), median: +sorted[Math.floor(sorted.length / 2)].toFixed(1), frames: d.length };
})()`;

const sample = () => evaluate(cdp, sessionId, SAMPLE);
const run = (js) => evaluate(cdp, sessionId, js);

await run(`(() => {
  const v = window.__cesiumViewer || window.__mapEngineViewer;
  v.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 14000),
    orientation: { heading: 0, pitch: Cesium.Math.toRadians(-90), roll: 0 },
  });
  return true;
})()`);
await sleep(2500);

const stats = await run(`(() => {
  const els = document.getElementsByTagName('*');
  let blur = 0;
  for (const el of els) {
    const s = getComputedStyle(el);
    if (s.backdropFilter && s.backdropFilter !== 'none') blur++;
  }
  return { domNodes: els.length, styleSheets: document.styleSheets.length, backdropFilters: blur };
})()`);

const result = { stats };
result.baseline = await sample();

await run(`(() => {
  const s = document.createElement('style');
  s.id = '__no-blur';
  s.textContent = '*{backdrop-filter:none !important;-webkit-backdrop-filter:none !important;}';
  document.head.appendChild(s);
  return true;
})()`);
await sleep(500);
result.noBlur = await sample();

await run(`(() => {
  const hidden = [];
  for (const el of [...document.body.children]) {
    if (el.id === 'atlas-layout' || el.tagName === 'SCRIPT') continue;
    hidden.push([el.id || el.tagName, el.style.display]);
    el.style.display = 'none';
  }
  window.__hiddenChrome = hidden;
  return true;
})()`);
await sleep(500);
result.noChrome = await sample();

await run(`(() => {
  for (const [id, display] of window.__hiddenChrome) {
    const el = document.getElementById(id) || [...document.body.children].find((c) => c.tagName === id);
    if (el) el.style.display = display;
  }
  document.getElementById('__no-blur')?.remove();
  return true;
})()`);
await sleep(500);
result.restored = await sample();

console.log(JSON.stringify(result, null, 2));
process.exit(0);
