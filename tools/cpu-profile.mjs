import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer || window.__mapEngineViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(4000);

await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer || window.__mapEngineViewer;
  v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 3000), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 } });
  return true;
})()`);
await sleep(3000);

await cdp.send('Profiler.enable', {}, sessionId);
await cdp.send('Profiler.setSamplingInterval', { interval: 200 }, sessionId);
await cdp.send('Profiler.start', {}, sessionId);
await sleep(4000);
const { profile } = await cdp.send('Profiler.stop', {}, sessionId);

const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const self = new Map();
const total = profile.timeDeltas.reduce((a, b) => a + b, 0);
for (let i = 0; i < profile.samples.length; i++) {
  const node = byId.get(profile.samples[i]);
  if (!node) continue;
  const key = `${node.callFrame.functionName || '(anonymous)'} @ ${(node.callFrame.url || '').split('/').slice(-2).join('/')}:${node.callFrame.lineNumber + 1}`;
  self.set(key, (self.get(key) || 0) + (profile.timeDeltas[i] || 0));
}

const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 22).map(([k, us]) => ({
  fn: k,
  ms: +(us / 1000).toFixed(1),
  pct: +((us / total) * 100).toFixed(1),
}));

console.log('samples', profile.samples.length, 'wall', (total / 1000).toFixed(0) + 'ms');
console.table(top);

// Frame health from within the page, right after profiling
const frames = await evaluate(cdp, sessionId, `(async () => {
  const d = []; let last = performance.now();
  await new Promise((r) => { const t = (now) => { d.push(now - last); last = now; if (d.length < 40) requestAnimationFrame(t); else r(); }; requestAnimationFrame(t); setTimeout(r, 8000); });
  d.shift();
  const total = d.reduce((a, b) => a + b, 0);
  return { fps: +(1000 / (total / d.length)).toFixed(1), p50: +[...d].sort((a,b)=>a-b)[Math.floor(d.length/2)].toFixed(1) };
})()`);
console.log('frames', JSON.stringify(frames));

await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
