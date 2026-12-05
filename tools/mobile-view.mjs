import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId);
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sessionId);
await cdp.send('Page.reload', {}, sessionId);
await sleep(4000);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)', 40000);
await sleep(8000);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)', 30000);

const view = () => evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  const r = v.camera.computeViewRectangle();
  const deg = (x) => +Cesium.Math.toDegrees(x).toFixed(4);
  return { w: deg(r.west), e: deg(r.east), s: deg(r.south), n: deg(r.north), spanLon: +(deg(r.east) - deg(r.west)).toFixed(4), spanLat: +(deg(r.north) - deg(r.south)).toFixed(4) };
})()`);

await evaluate(cdp, sessionId, `window.__cesiumViewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 900), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-60), roll: 0 } })`);
await sleep(2500);
const start = await view();
console.log('start', JSON.stringify(start));
await shot(cdp, sessionId, 'mobile-07-map.png');

// Pan with a real touch drag
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 560, id: 1 }] }, sessionId);
for (let i = 1; i <= 12; i++) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195, y: 560 - i * 15, id: 1 }] }, sessionId);
  await sleep(40);
}
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
await sleep(1800);
const panned = await view();
console.log('pan', JSON.stringify({ start, panned, changed: panned.spanLat !== start.spanLat || panned.s !== start.s }));

// Pinch out
const h0 = (await view()).spanLon;
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 150, y: 480, id: 1 }, { x: 240, y: 480, id: 2 }] }, sessionId);
for (let i = 1; i <= 12; i++) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 150 - i * 7, y: 480, id: 1 }, { x: 240 + i * 7, y: 480, id: 2 }] }, sessionId);
  await sleep(40);
}
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
await sleep(1800);
const pinched = await view();
console.log('pinch', JSON.stringify({ spanBefore: h0, spanAfter: pinched.spanLon, zoomedIn: pinched.spanLon < h0 }));

// Marker card via a real click on a pick-verified marker
const hit = await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  const c = v.scene.canvas;
  const top = c.getBoundingClientRect().top;
  for (let y = 160; y < c.clientHeight - 200; y += 8) {
    for (let x = 60; x < c.clientWidth - 80; x += 8) {
      const p = v.scene.pick(new Cesium.Cartesian2(x, y));
      if (p && p.id && p.id.billboard && p.id._lat !== undefined && !p.id._isCluster) return { x, y: Math.round(y + top), name: p.id.name };
    }
  }
  return null;
})()`);
console.log('picker', JSON.stringify(hit));
if (hit) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hit.x, y: hit.y, button: 'none' }, sessionId);
  await sleep(700);
  await shot(cdp, sessionId, 'mobile-08-tooltip.png');
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: hit.x, y: hit.y, button: 'left', buttons: 1, clickCount: 1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hit.x, y: hit.y, button: 'left', buttons: 0, clickCount: 1 }, sessionId);
  await sleep(2600);
  const card = await evaluate(cdp, sessionId, `(() => {
    const w = document.getElementById('map-info-window');
    if (!w) return 'missing';
    const b = w.getBoundingClientRect();
    return { display: getComputedStyle(w).display, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), fits: b.left >= 0 && b.right <= innerWidth + 1 && b.top >= 55 };
  })()`);
  console.log('card', JSON.stringify(card));
  await shot(cdp, sessionId, 'mobile-09-card.png');
}

// Full-screen-ish control check: locate + fullscreen buttons reachable
const ctrl = await evaluate(cdp, sessionId, `(() => {
  const out = [];
  for (const b of document.querySelectorAll('#map-controls button')) {
    const q = b.getBoundingClientRect();
    const mid = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2);
    out.push({ id: b.id, size: Math.round(Math.min(q.width, q.height)), reachable: !!(mid && (mid === b || b.contains(mid))) });
  }
  return out;
})()`);
console.log('controls', JSON.stringify(ctrl));

await cdp.send('Emulation.clearDeviceMetricsOverride', {}, sessionId);
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
