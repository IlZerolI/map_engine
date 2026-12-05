import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId);
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sessionId);
await cdp.send('Page.reload', {}, sessionId);
await sleep(4000);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)', 40000);
await sleep(9000);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)', 30000);

const setView = () => evaluate(cdp, sessionId, `(() => {
  window.__cesiumViewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 900), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-60), roll: 0 } });
  return Math.round(Cesium.Cartographic.fromCartesian(window.__cesiumViewer.camera.position).height);
})()`);
console.log('setView ->', await setView());
await sleep(2200);

const h = await evaluate(cdp, sessionId, 'Math.round(Cesium.Cartographic.fromCartesian(window.__cesiumViewer.camera.position).height)');
if (h > 5000) { await setView(); await sleep(1200); }
await shot(cdp, sessionId, 'mobile-05-layout.png');

const layout = await evaluate(cdp, sessionId, `(() => {
  const bar = document.getElementById('title-bar');
  const buttons = [...bar.querySelectorAll('button')].map((b) => {
    const q = b.getBoundingClientRect();
    const mid = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2);
    return { id: b.id, reachable: !!(mid && (mid === b || b.contains(mid))) };
  });
  const s = document.getElementById('search-container').getBoundingClientRect();
  return { search: { x: Math.round(s.x), y: Math.round(s.y), w: Math.round(s.width), h: Math.round(s.height) }, buttons, height: Math.round(Cesium.Cartographic.fromCartesian(window.__cesiumViewer.camera.position).height) };
})()`);
console.log('layout', JSON.stringify(layout));

const picks = await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  const c = v.scene.canvas;
  const top = c.getBoundingClientRect().top;
  const singles = []; let cluster = null;
  for (let y = 150; y < c.clientHeight - 160; y += 8) {
    for (let x = 60; x < c.clientWidth - 60; x += 8) {
      const p = v.scene.pick(new Cesium.Cartesian2(x, y));
      if (!p || !p.id || !p.id.billboard) continue;
      if (p.id._isCluster && !cluster) cluster = { x, y: Math.round(y + top) };
      if (!p.id._isCluster && p.id._lat !== undefined && !singles.length) singles.push({ x, y: Math.round(y + top), name: p.id.name });
      if (cluster && singles.length) return { single: singles[0], cluster };
    }
  }
  return { single: singles[0] || null, cluster };
})()`);
console.log('picks', JSON.stringify(picks));

if (picks.single) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: picks.single.x, y: picks.single.y, id: 1 }] }, sessionId);
  await sleep(80);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
  await sleep(2600);
  const card = await evaluate(cdp, sessionId, `(() => {
    const w = document.getElementById('map-info-window');
    if (!w) return 'missing';
    const b = w.getBoundingClientRect();
    return { display: getComputedStyle(w).display, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), fits: b.x >= 0 && b.right <= innerWidth && b.y >= 56 };
  })()`);
  console.log('card', JSON.stringify(card));
  await shot(cdp, sessionId, 'mobile-06-card.png');
}

await cdp.send('Emulation.clearDeviceMetricsOverride', {}, sessionId);
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
