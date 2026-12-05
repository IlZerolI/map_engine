import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
await sleep(5000);

const out = await evaluate(cdp, sessionId, `(async () => {
  const v = window.__cesiumViewer || window.__mapEngineViewer;
  v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 14000), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-90), roll: 0 } });
  await new Promise((r) => setTimeout(r, 3000));

  const mod = await import('/static/js/ui/markerClustering.js');
  const pts = v.entities.values
    .filter((e) => typeof e._lat === 'number' || typeof e.lat === 'number')
    .map((e) => ({ lat: e._lat ?? e.lat, lon: e._lon ?? e.lon, kind: 'poi' }));

  const canvas = v.scene.canvas;
  const camera = v.camera;
  const frustum = camera.frustum;
  const formulaMpp = mod.metersPerPixel(camera.positionCartographic.height, Cesium.Math.toDegrees(camera.positionCartographic.latitude), canvas.clientHeight || 900);
  const frustumMpp = frustum.width ? frustum.width / canvas.clientWidth : null;

  // Empirical: screen distance between two points 1 km apart at screen centre.
  const a = Cesium.SceneTransforms.worldToWindowCoordinates(v.scene, Cesium.Cartesian3.fromDegrees(18.4131, 43.8563));
  const b = Cesium.SceneTransforms.worldToWindowCoordinates(v.scene, Cesium.Cartesian3.fromDegrees(18.4131, 43.8653));

  const groupsFormula = mod.clusterMarkers(pts, { metersPerPixel: formulaMpp, radiusPx: 44 });
  const groupsFrustum = mod.clusterMarkers(pts, { metersPerPixel: frustumMpp || formulaMpp, radiusPx: 44 });

  return {
    mode: v.scene.mode,
    sceneMode2D: Cesium.SceneMode.SCENE2D,
    cameraHeight: Math.round(camera.positionCartographic.height),
    canvas: [canvas.clientWidth, canvas.clientHeight],
    frustumWidth: frustum.width ? Math.round(frustum.width) : null,
    formulaMpp: +formulaMpp.toFixed(2),
    frustumMpp: frustumMpp ? +frustumMpp.toFixed(2) : null,
    empiricalMpp: a && b ? +((1000) / Math.hypot(b.x - a.x, b.y - a.y)).toFixed(2) : null,
    poiCount: pts.length,
    withFormula: { groups: groupsFormula.length, largest: Math.max(0, ...groupsFormula.map((g) => g.count)) },
    withFrustum: { groups: groupsFrustum.length, largest: Math.max(0, ...groupsFrustum.map((g) => g.count)) },
    spreadKm: (() => {
      if (!pts.length) return null;
      const lats = pts.map((p) => p.lat), lons = pts.map((p) => p.lon);
      return +(((Math.max(...lats) - Math.min(...lats)) * 111) + ((Math.max(...lons) - Math.min(...lons)) * 80)).toFixed(1);
    })(),
  };
})()`);

console.log(JSON.stringify(out, null, 2));
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
