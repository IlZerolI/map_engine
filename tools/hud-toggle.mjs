import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)', 40000);
await sleep(8000);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)', 30000);
await evaluate(cdp, sessionId, `window.__cesiumViewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 700), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-58), roll: 0 } })`);
await sleep(3500);

for (const type of ['keyDown', 'keyUp']) {
  await cdp.send('Input.dispatchKeyEvent', {
    type, modifiers: 2 | 1, key: 'M', code: 'KeyM', windowsVirtualKeyCode: 77, nativeVirtualKeyCode: 77,
  }, sessionId);
}
await sleep(1500);

const out = await evaluate(cdp, sessionId, `(() => {
  const el = document.getElementById('perf-hud');
  return el ? { display: getComputedStyle(el).display, text: el.textContent.replace(/\\s+/g, ' ').trim().slice(0, 220) } : 'missing';
})()`);

const raf = await evaluate(cdp, sessionId, `new Promise((resolve) => {
  let n = 0; const d = []; let prev = performance.now(); const t0 = prev;
  const tick = (t) => { n++; d.push(t - prev); prev = t; if (t - t0 < 3000) requestAnimationFrame(tick); else resolve({ fps: +(n / ((t - t0) / 1000)).toFixed(1), p50: +d.sort((a,b)=>a-b)[Math.floor(d.length/2)].toFixed(1) }); };
  requestAnimationFrame(tick);
})`);

console.log(JSON.stringify({ hud: out, raf }, null, 2));
await shot(cdp, sessionId, 'hud-street.png');
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
