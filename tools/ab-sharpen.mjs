import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer || window.__mapEngineViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(3000);

const SAMPLE = `(async () => {
  const d = []; let last = performance.now();
  await new Promise((resolve) => {
    const tick = (now) => { d.push(now - last); last = now; if (d.length < 60) requestAnimationFrame(tick); else resolve(); };
    requestAnimationFrame(tick);
    setTimeout(resolve, 12000);
  });
  d.shift();
  const total = d.reduce((a, b) => a + b, 0);
  const sorted = [...d].sort((a, b) => a - b);
  return { fps: +(1000 / (total / d.length)).toFixed(1), p50: +sorted[Math.floor(sorted.length / 2)].toFixed(1), n: d.length };
})()`;

const run = (js) => evaluate(cdp, sessionId, js);
await run(`(() => {
  const v = window.__cesiumViewer || window.__mapEngineViewer;
  window.__pe = v;
  window.__stage = (() => { const s = v.scene.postProcessStages; for (let i = 0; i < s.length; i++) if (s.get(i).name === 'mapEngine_sharpen') return s.get(i); return null; })();
  v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 3000), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 } });
  return true;
})()`);
await sleep(3000);

const out = { reps: [] };
for (let i = 0; i < 2; i++) {
  await run('window.__stage.enabled = true; true');
  await sleep(600);
  const on = await evaluate(cdp, sessionId, SAMPLE);
  await run('window.__stage.enabled = false; true');
  await sleep(600);
  const off = await evaluate(cdp, sessionId, SAMPLE);
  out.reps.push({ on, off });
  console.log(`rep${i + 1} sharpen ON ${JSON.stringify(on)} | OFF ${JSON.stringify(off)}`);
}
console.log(JSON.stringify(out));
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
