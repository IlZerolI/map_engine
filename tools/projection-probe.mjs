import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(5000);

const out = await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 500), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 } });
  const markers = v.entities.values.filter((e) => e.billboard && e.position);
  const t = v.clock.currentTime;
  const sample = markers.slice(0, 4).map((m) => {
    const pos = m.position.getValue(t);
    let canvas = null, buffer = null, threw = null;
    try { canvas = v.scene.cartesianToCanvasCoordinates(pos); } catch (err) { threw = String(err); }
    try { buffer = Cesium.SceneTransforms.worldToDrawingBufferCoordinates(v.scene, pos); } catch (err) { threw = String(err); }
    return {
      name: m.name,
      canvas: canvas && { x: Math.round(canvas.x), y: Math.round(canvas.y) },
      buffer: buffer && { x: Math.round(buffer.x), y: Math.round(buffer.y) },
      threw,
    };
  });
  const c = v.scene.canvas;
  return {
    canvasSize: [c.clientWidth, c.clientHeight],
    bufferSize: [c.width, c.height],
    resolutionScale: v.resolutionScale,
    dpr: window.devicePixelRatio,
    sample,
  };
})()`);

console.log(JSON.stringify(out, null, 2));
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
