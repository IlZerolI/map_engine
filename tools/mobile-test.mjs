import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId);
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sessionId);
await cdp.send('Page.reload', {}, sessionId);
await sleep(4000);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)', 40000);
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer; return v && v.scene.globe.tilesLoaded; })()', 40000);
// Let the boot sequence finish its own camera flight before we take over.
await sleep(9000);

await evaluate(cdp, sessionId, `(() => {
  window.__touch = { start: 0, move: 0, end: 0 };
  document.addEventListener('touchstart', () => window.__touch.start++, true);
  document.addEventListener('touchmove', () => window.__touch.move++, true);
  document.addEventListener('touchend', () => window.__touch.end++, true);
  return true;
})()`);

for (let attempt = 0; attempt < 5; attempt++) {
  await evaluate(cdp, sessionId, `(() => {
    window.__cesiumViewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 1200), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-60), roll: 0 } });
    return true;
  })()`);
  await sleep(2000);
  const h = await evaluate(cdp, sessionId, 'Math.round(Cesium.Cartographic.fromCartesian(window.__cesiumViewer.camera.position).height)');
  if (h < 5000) { console.log('camera height', h, 'attempt', attempt + 1); break; }
}
await sleep(2500);
await shot(cdp, sessionId, 'mobile-01-map.png');

const layout = await evaluate(cdp, sessionId, `(() => {
  const r = (id) => { const e = document.getElementById(id); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
  const btns = [...document.querySelectorAll('#map-controls button')].map((b) => { const q = b.getBoundingClientRect(); return Math.round(Math.min(q.width, q.height)); });
  const bar = document.getElementById('title-bar');
  const covered = [...bar.querySelectorAll('button')].map((b) => {
    const q = b.getBoundingClientRect();
    const mid = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2);
    return { id: b.id, reachable: !!(mid && (mid === b || b.contains(mid))) };
  });
  return {
    viewport: [innerWidth, innerHeight],
    search: r('search-container'),
    controls: r('map-controls'),
    minControl: Math.min(...btns),
    infoToggle: r('info-toggle'),
    overflowX: document.documentElement.scrollWidth > innerWidth,
    barButtons: covered,
    loaderOpacity: getComputedStyle(document.getElementById('loading-screen')).opacity,
  };
})()`);
console.log('layout', JSON.stringify(layout));

await evaluate(cdp, sessionId, `(() => { const i = document.getElementById('search-input'); i.focus(); i.value = 'sarajevo'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
for (let i = 0; i < 25; i++) {
  const n = await evaluate(cdp, sessionId, `document.querySelectorAll('#search-suggestions .suggestion-item').length`);
  if (n > 0) break;
  await sleep(400);
}
await sleep(500);
const dd = await evaluate(cdp, sessionId, `(() => {
  const d = document.getElementById('search-suggestions');
  const b = d.getBoundingClientRect();
  const row = d.querySelector('.suggestion-item');
  const rb = row ? row.getBoundingClientRect() : null;
  return { display: getComputedStyle(d).display, x: Math.round(b.x), w: Math.round(b.width), bottom: Math.round(b.bottom), rows: d.querySelectorAll('.suggestion-item').length, rowHeight: rb ? Math.round(rb.height) : null, insideViewport: b.x >= 0 && b.right <= innerWidth };
})()`);
console.log('dropdown', JSON.stringify(dd));
await shot(cdp, sessionId, 'mobile-02-dropdown.png');

const rowPt = await evaluate(cdp, sessionId, `(() => { const r = document.querySelector('#search-suggestions .suggestion-item'); if (!r) return null; const b = r.getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`);
if (rowPt) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: rowPt.x, y: rowPt.y, id: 1 }] }, sessionId);
  await sleep(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
  await sleep(3200);
  const panel = await evaluate(cdp, sessionId, `(() => {
    const p = document.getElementById('info-panel');
    const b = p.getBoundingClientRect();
    return { open: p.classList.contains('open'), width: Math.round(b.width), left: Math.round(b.left), name: document.getElementById('place-name')?.textContent, overflowX: document.documentElement.scrollWidth > innerWidth };
  })()`);
  console.log('panel', JSON.stringify(panel));
  await shot(cdp, sessionId, 'mobile-03-panel.png');
  await evaluate(cdp, sessionId, `(() => { document.getElementById('info-panel-close').click(); return true; })()`);
  await sleep(700);
}

const cam = () => evaluate(cdp, sessionId, `(() => { const c = Cesium.Cartographic.fromCartesian(window.__cesiumViewer.camera.position); return { h: Math.round(c.height), lat: +Cesium.Math.toDegrees(c.latitude).toFixed(4), lon: +Cesium.Math.toDegrees(c.longitude).toFixed(4) }; })()`);

const before = await cam();
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 520, id: 1 }] }, sessionId);
for (let i = 1; i <= 10; i++) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195, y: 520 - i * 16, id: 1 }] }, sessionId);
  await sleep(45);
}
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
await sleep(2000);
const afterPan = await cam();
const touchCounts = await evaluate(cdp, sessionId, 'window.__touch');
console.log('pan', JSON.stringify({ before, afterPan, touch: touchCounts, moved: before.lat !== afterPan.lat || before.lon !== afterPan.lon }));

const h0 = afterPan.h;
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 160, y: 480, id: 1 }, { x: 230, y: 480, id: 2 }] }, sessionId);
for (let i = 1; i <= 12; i++) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 160 - i * 6, y: 480, id: 1 }, { x: 230 + i * 6, y: 480, id: 2 }] }, sessionId);
  await sleep(45);
}
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
await sleep(2200);
const h1 = (await cam()).h;
console.log('pinch', JSON.stringify({ before: h0, after: h1, zoomedIn: h1 < h0 }));

const fs = await evaluate(cdp, sessionId, `(async () => {
  const btn = document.getElementById('fullscreen-btn');
  if (!btn) return 'missing';
  const before = !!document.fullscreenElement;
  btn.click();
  await new Promise((r) => setTimeout(r, 800));
  const entered = !!document.fullscreenElement;
  if (entered) document.exitFullscreen().catch(() => {});
  return { supported: document.fullscreenEnabled, before, entered };
})()`);
console.log('fullscreen', JSON.stringify(fs));

await shot(cdp, sessionId, 'mobile-04-after-gestures.png');
await cdp.send('Emulation.clearDeviceMetricsOverride', {}, sessionId);
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
