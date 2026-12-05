import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer || window.__mapEngineViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(4000);

const PROBE = `(async () => {
  const v = window.__pe;
  const start = v.scene.frameState.frameNumber;
  const d = []; let last = performance.now(); const t0 = performance.now();
  await new Promise((r) => { const t = (now) => { d.push(now - last); last = now; if (d.length < 30) requestAnimationFrame(t); else r(); }; requestAnimationFrame(t); setTimeout(r, 8000); });
  d.shift();
  const secs = (performance.now() - t0) / 1000;
  return { fps: +((v.scene.frameState.frameNumber - start) / secs).toFixed(1), ms: +(1000 / ((v.scene.frameState.frameNumber - start) / secs)).toFixed(1), msaa: v.scene.msaaSamples };
})()`;

const run = (js) => evaluate(cdp, sessionId, js);
await run(`(() => {
  const v = window.__cesiumViewer || window.__mapEngineViewer;
  window.__pe = v;
  const s = v.scene;
  window.__probeSet = [];
  v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 3000), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 } });
  return true;
})()`);
await sleep(4000);

const out = {};
const capture = async (name) => { out[name] = await evaluate(cdp, sessionId, PROBE); console.log(name, JSON.stringify(out[name])); };

await capture('baseline');

// MSAA is settable in Cesium and rebuilds the framebuffers.
await run('window.__pe.scene.msaaSamples = 1; true');
await sleep(1500);
await capture('msaa1');

await run('window.__pe.scene.postProcessStages.fxaa.enabled = true; true');
await sleep(800);
await capture('msaa1_fxaa');

await run('window.__pe.scene.msaaSamples = 2; window.__pe.scene.postProcessStages.fxaa.enabled = false; true');
await sleep(1200);

await run('window.__pe.scene.globe.show = false; true');
await sleep(1200);
await capture('noGlobe');

await run('window.__pe.scene.globe.show = true; window.__pe.scene.skyBox.show = false; window.__pe.scene.sun.show = false; true');
await sleep(1200);
await capture('noSkyBoxSun');

await run('window.__pe.scene.skyBox.show = true; window.__pe.scene.sun.show = true; true');

const info = await run(`(() => {
  const s = window.__pe.scene;
  return {
    imageryLayers: window.__pe.imageryLayers.length,
    terrain: !!s.terrainProvider && s.terrainProvider.constructor.name,
    globeDepthTest: s.globe.depthTestAgainstTerrain,
    translucency: s.globe.translucency.enabled,
    showGroundAtmosphere: s.globe.showGroundAtmosphere,
    fog: s.fog.enabled,
    canvas: [s.canvas.width, s.canvas.height],
    dpr: window.devicePixelRatio,
  };
})()`);
out.info = info;

console.log(JSON.stringify(out, null, 2));
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
