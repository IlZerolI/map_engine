import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer || window.__mapEngineViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(4000);

const PROBE = `(async () => {
  const v = window.__pe;
  const startFrame = v.scene.frameState.frameNumber;
  const d = []; let last = performance.now(); const t0 = performance.now();
  await new Promise((r) => { const t = (now) => { d.push(now - last); last = now; if (d.length < 40) requestAnimationFrame(t); else r(); }; requestAnimationFrame(t); setTimeout(r, 8000); });
  d.shift();
  const total = d.reduce((a, b) => a + b, 0);
  const secs = (performance.now() - t0) / 1000;
  return {
    rafFps: +(d.length / secs).toFixed(1),
    p50: +[...d].sort((a,b)=>a-b)[Math.floor(d.length/2)].toFixed(1),
    renderFps: +((v.scene.frameState.frameNumber - startFrame) / secs).toFixed(1),
    resolutionScale: v.resolutionScale,
    msaa: v.scene.msaaSamples,
  };
})()`;

const run = (js) => evaluate(cdp, sessionId, js);
await run(`(() => {
  const v = window.__cesiumViewer || window.__mapEngineViewer;
  window.__pe = v;
  v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 3000), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 } });
  return true;
})()`);
await sleep(4000);

const out = {};
out.baseline = await evaluate(cdp, sessionId, PROBE);

await run('window.__pe.useDefaultRenderLoop = false; true');
await sleep(500);
out.renderLoopOff = await evaluate(cdp, sessionId, PROBE);
await run('window.__pe.useDefaultRenderLoop = true; window.__pe.scene.requestRender(); true');

await run('window.__pe.resolutionScale = 0.5; true');
await sleep(1500);
out.halfResolution = await evaluate(cdp, sessionId, PROBE);

await run('window.__pe.resolutionScale = 1.0; true');
await sleep(1500);
out.fullResolution = await evaluate(cdp, sessionId, PROBE);

out.gpu = await run(`(() => {
  const gl = window.__pe.scene.context._gl;
  const d = gl.getExtension('WEBGL_debug_renderer_info');
  const dbg = gl.getExtension('WEBGL_debug_shaders');
  return { renderer: d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'n/a', vendor: d ? gl.getParameter(d.UNMASKED_VENDOR_WEBGL) : 'n/a' };
})()`);

console.log(JSON.stringify(out, null, 2));
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
