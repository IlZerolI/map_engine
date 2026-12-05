import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);

const logs = [];
cdp.events = logs;
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
await sleep(6000);

const out = await evaluate(cdp, sessionId, `(async () => {
  const v = window.__cesiumViewer || window.__mapEngineViewer;
  const names = Object.keys(Cesium.SceneTransforms || {});
  let probe = null;
  try {
    const a = Cesium.SceneTransforms.worldToWindowCoordinates(v.scene, Cesium.Cartesian3.fromDegrees(18.4131, 43.8563));
    probe = { ok: true, a };
  } catch (err) {
    probe = { ok: false, error: String(err) };
  }
  let wgs = null;
  try {
    if (Cesium.SceneTransforms.wgs84ToWindowCoordinates) {
      wgs = Cesium.SceneTransforms.wgs84ToWindowCoordinates(v.scene, Cesium.Cartesian3.fromDegrees(18.4131, 43.8563));
    }
  } catch (err) { wgs = String(err); }
  return {
    names,
    probe,
    wgs84: wgs && { x: wgs.x, y: wgs.y },
    entityCount: v.entities.values.length,
    mode: v.scene.mode,
  };
})()`);

const errors = logs
  .filter((e) => e.method === 'Runtime.exceptionThrown')
  .map((e) => (e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text).slice(0, 400));

console.log(JSON.stringify({ out, errors }, null, 2));
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
