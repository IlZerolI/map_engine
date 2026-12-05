import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';
const { cdp, sessionId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 45000);
await sleep(9000);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 30000);
await sleep(8000);
await evaluate(cdp, sessionId, `window.__mapEngineCamera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 900), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-60), roll: 0 } }, { source: 'dbg' })`);
await sleep(8000);
// find a cluster
const cluster = await evaluate(cdp, sessionId, `(() => {
  const v=window.__mapEngineViewer; const c=v.scene.canvas; const top=c.getBoundingClientRect().top;
  for (let y=140; y<c.clientHeight-160; y+=10) {
    for (let x=120; x<c.clientWidth-200; x+=10) {
      const p=v.scene.pick(new Cesium.Cartesian2(x,y));
      if (p && p.id && p.id._isCluster) return {x, y:Math.round(y+top), count:p.id.name};
    }
  }
  return null;
})()`);
console.log('cluster', JSON.stringify(cluster));
if (cluster) {
  const spanBefore = await evaluate(cdp, sessionId, `(() => { const r=window.__mapEngineViewer.camera.computeViewRectangle(); return r? +(Cesium.Math.toDegrees(r.east)-Cesium.Math.toDegrees(r.west)).toFixed(5):null; })()`);
  await cdp.send('Input.dispatchMouseEvent', { type:'mousePressed', x:cluster.x, y:cluster.y, button:'left', buttons:1, clickCount:1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type:'mouseReleased', x:cluster.x, y:cluster.y, button:'left', buttons:0, clickCount:1 }, sessionId);
  await sleep(3500);
  const spanAfter = await evaluate(cdp, sessionId, `(() => { const r=window.__mapEngineViewer.camera.computeViewRectangle(); return r? +(Cesium.Math.toDegrees(r.east)-Cesium.Math.toDegrees(r.west)).toFixed(5):null; })()`);
  console.log('spanBefore', spanBefore, 'spanAfter', spanAfter, 'zoomedIn', spanAfter < spanBefore);
}
process.exit(0);
