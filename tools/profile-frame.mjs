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

const result = await evaluate(cdp, sessionId, `(async () => {
  const v = window.__cesiumViewer || window.__mapEngineViewer;
  const scene = v.scene;
  v.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 14000),
    orientation: { heading: 0, pitch: Cesium.Math.toRadians(-90), roll: 0 },
  });
  await new Promise((r) => setTimeout(r, 2500));

  const sample = async (frames = 30) => {
    const d = []; let last = performance.now();
    await new Promise((resolve) => {
      const tick = (now) => { d.push(now - last); last = now; if (d.length < frames) requestAnimationFrame(tick); else resolve(); };
      requestAnimationFrame(tick);
      setTimeout(resolve, 6000);
    });
    d.shift();
    const total = d.reduce((a, b) => a + b, 0);
    return +(total / d.length).toFixed(1);
  };

  const stages = scene.postProcessStages;
  const sharp = stages.get(6);
  const out = {};
  out.baseline = await sample();
  out.config = {
    resolutionScale: v.resolutionScale,
    msaa: scene.msaaSamples,
    shadows: scene.shadowMap.enabled,
    lighting: scene.globe.enableLighting,
    fog: scene.fog.enabled,
    skyAtmosphere: scene.skyAtmosphere.show,
    sse: scene.globe.maximumScreenSpaceError,
    tiles: scene.globe._surface ? scene.globe._surface._tilesToRender?.length : null,
    stageCount: stages.length,
  };

  // 1) fill rate: half resolution
  v.resolutionScale = 0.5;
  await new Promise((r) => setTimeout(r, 500));
  out.halfRes = await sample();
  v.resolutionScale = 1.0;

  // 2) post-processing
  const enabled = [];
  for (let i = 0; i < stages.length; i++) if (stages.get(i).enabled) enabled.push(stages.get(i).name);
  for (let i = 0; i < stages.length; i++) stages.get(i).enabled = false;
  await new Promise((r) => setTimeout(r, 500));
  out.noPostProcess = await sample();
  for (let i = 0; i < stages.length; i++) stages.get(i).enabled = enabled.includes(stages.get(i).name);
  out.enabledStages = enabled;

  // 3) globe cost
  scene.globe.show = false;
  await new Promise((r) => setTimeout(r, 500));
  out.noGlobe = await sample();
  scene.globe.show = true;

  // 4) atmosphere
  scene.skyAtmosphere.show = false;
  await new Promise((r) => setTimeout(r, 500));
  out.noAtmosphere = await sample();
  scene.skyAtmosphere.show = true;

  // 5) entities (markers)
  const pois = v.entities.values.filter((e) => e.billboard || e.label);
  pois.forEach((e) => { e.show = false; });
  await new Promise((r) => setTimeout(r, 500));
  out.noMarkers = await sample();
  pois.forEach((e) => { e.show = true; });

  // 6) canvas size for reference
  const c = scene.canvas;
  out.canvas = [c.width, c.height];
  out.dpr = window.devicePixelRatio;
  out.renderer = (() => { const gl = scene.context._gl; const d = gl.getExtension('WEBGL_debug_renderer_info'); return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'n/a'; })();
  return out;
})()`);

console.log(JSON.stringify(result, null, 2));
process.exit(0);
