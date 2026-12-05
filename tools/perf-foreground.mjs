import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const FPS = `(async () => {
  const deltas = []; let last = performance.now();
  await new Promise((resolve) => {
    const tick = (now) => { deltas.push(now - last); last = now; if (deltas.length < 120) requestAnimationFrame(tick); else resolve(); };
    requestAnimationFrame(tick);
    setTimeout(resolve, 9000);
  });
  deltas.shift();
  const sorted = [...deltas].sort((a, b) => a - b);
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 0;
  const total = deltas.reduce((a, b) => a + b, 0);
  return {
    frames: deltas.length,
    fps: +(1000 / (total / deltas.length)).toFixed(1),
    p50: +pick(0.5).toFixed(1),
    p95: +pick(0.95).toFixed(1),
    max: +Math.max(...deltas).toFixed(1),
    over33: deltas.filter((d) => d > 33).length,
  };
})()`;

const { cdp, sessionId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer || window.__mapEngineViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(3000);

await evaluate(cdp, sessionId, `(() => {
  window.__pe = window.__cesiumViewer || window.__mapEngineViewer;
  window.__goto = (lon, lat, alt, pitch = -90) => window.__pe.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(lon, lat, alt),
    orientation: { heading: 0, pitch: Cesium.Math.toRadians(pitch), roll: 0 },
  });
  return true;
})()`);

const out = {
  visibility: await evaluate(cdp, sessionId, 'document.visibilityState'),
  focused: await evaluate(cdp, sessionId, 'document.hasFocus()'),
  resolutionScale: await evaluate(cdp, sessionId, 'window.__pe.resolutionScale'),
  render: await evaluate(cdp, sessionId, `(() => {
    const v = window.__pe;
    return { msaa: v.scene.msaaSamples, fxaa: v.scene.postProcessStages.fxaa.enabled, bloom: v.scene.postProcessStages.bloom.enabled };
  })()`),
  views: {},
};

for (const [name, lon, lat, alt] of [
  ['street', 18.4131, 43.8563, 500],
  ['city', 18.4131, 43.8563, 14000],
  ['country', 18.4131, 43.8563, 700000],
]) {
  await evaluate(cdp, sessionId, `window.__goto(${lon}, ${lat}, ${alt})`);
  await waitFor(cdp, sessionId, '(() => { const v = window.__pe; return v.scene.globe.tilesLoaded; })()');
  await sleep(2500);
  out.views[name] = await evaluate(cdp, sessionId, FPS);
  console.log(name, JSON.stringify(out.views[name]));
}

// Cost of the custom sharpening/bloom stage if present.
out.stages = await evaluate(cdp, sessionId, `(() => {
  const stages = window.__pe.scene.postProcessStages;
  const list = [];
  for (let i = 0; i < stages.length; i++) list.push(stages.get(i).name || 'stage');
  return list;
})()`);

console.log(JSON.stringify(out, null, 2));
process.exit(0);
