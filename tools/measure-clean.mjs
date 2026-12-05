import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await cdp.send('Browser.setWindowBounds', {
  windowId: (await cdp.send('Browser.getWindowForTarget', { targetId })).windowId,
  bounds: { windowState: 'normal', left: 40, top: 40, width: 1460, height: 1000 },
}).catch(() => {});

const ready = await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
if (!ready) throw new Error('viewer missing');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer || window.__mapEngineViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(4000);

const FPS = (frames) => `(async () => {
  const d = []; let last = performance.now();
  await new Promise((resolve) => {
    const tick = (now) => { d.push(now - last); last = now; if (d.length < ${frames}) requestAnimationFrame(tick); else resolve(); };
    requestAnimationFrame(tick);
    setTimeout(resolve, 10000);
  });
  d.shift();
  const total = d.reduce((a, b) => a + b, 0);
  const sorted = [...d].sort((a, b) => a - b);
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 0;
  return {
    frames: d.length,
    fps: +(1000 / (total / d.length)).toFixed(1),
    p50: +pick(0.5).toFixed(1),
    p95: +pick(0.95).toFixed(1),
    max: +Math.max(...d).toFixed(1),
    over33: d.filter((x) => x > 33).length,
  };
})()`;

await evaluate(cdp, sessionId, `(() => {
  window.__pe = window.__cesiumViewer || window.__mapEngineViewer;
  window.__goto = (lon, lat, alt, pitch = -90) => window.__pe.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(lon, lat, alt),
    orientation: { heading: 0, pitch: Cesium.Math.toRadians(pitch), roll: 0 },
  });
  return true;
})()`);

const out = { views: {}, tabsBefore: (await cdp.send('Target.getTargets')).targetInfos.filter((t) => t.type === 'page').length };

for (const [name, lon, lat, alt, pitch] of [
  ['world', 18.4131, 43.8563, 12000000, -90],
  ['country', 18.4131, 43.8563, 700000, -90],
  ['city', 18.4131, 43.8563, 14000, -90],
  ['dense', 18.4131, 43.8563, 3000, -55],
  ['street', 18.4131, 43.8563, 500, -55],
]) {
  await evaluate(cdp, sessionId, `window.__goto(${lon}, ${lat}, ${alt}, ${pitch})`);
  await waitFor(cdp, sessionId, '(() => { const v = window.__pe; return v.scene.globe.tilesLoaded; })()', 20000);
  await sleep(2500);
  const fps = await evaluate(cdp, sessionId, FPS(30));
  const stats = await evaluate(cdp, sessionId, `(() => {
    const v = window.__pe;
    const list = v.entities.values.filter((e) => e._lat !== undefined || e.lat !== undefined);
    return {
      clusters: list.filter((e) => e._isCluster).length,
      singles: list.filter((e) => !e._isCluster).length,
      largestCluster: Math.max(0, ...list.filter((e) => e._isCluster).map((e) => e._clusterMembers?.length || 0)),
      labels: list.filter((e) => e.label && e.label.show).length,
    };
  })()`);
  const file = await shot(cdp, sessionId, `clean-${name}.png`);
  out.views[name] = { ...fps, ...stats, file };
  console.log(name, JSON.stringify(out.views[name]));
}

console.log(JSON.stringify(out, null, 2));
process.exit(0);
