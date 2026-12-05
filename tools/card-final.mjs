import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)', 40000);
await sleep(8000);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)', 30000);
await evaluate(cdp, sessionId, `window.__cesiumViewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 700), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-58), roll: 0 } })`);
await sleep(3500);

const hit = await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  const c = v.scene.canvas;
  const top = c.getBoundingClientRect().top;
  for (let y = 200; y < c.clientHeight - 200; y += 8) {
    for (let x = 260; x < c.clientWidth - 300; x += 8) {
      const p = v.scene.pick(new Cesium.Cartesian2(x, y));
      if (p && p.id && p.id.billboard && p.id._lat !== undefined && !p.id._isCluster) return { x, y: Math.round(y + top), name: p.id.name };
    }
  }
  return null;
})()`);
console.log('hit', JSON.stringify(hit));

await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hit.x, y: hit.y, button: 'none' }, sessionId);
await sleep(900);
await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: hit.x, y: hit.y, button: 'left', buttons: 1, clickCount: 1 }, sessionId);
await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hit.x, y: hit.y, button: 'left', buttons: 0, clickCount: 1 }, sessionId);
await sleep(5000);

const card = await evaluate(cdp, sessionId, `(() => {
  const w = document.getElementById('map-info-window');
  if (!w) return 'missing';
  const b = w.getBoundingClientRect();
  return { opacity: getComputedStyle(w).opacity, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), fits: b.left >= 0 && b.right <= innerWidth && b.top >= 56 && b.bottom <= innerHeight };
})()`);
console.log('card', JSON.stringify(card));
await shot(cdp, sessionId, 'card-final.png');
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
