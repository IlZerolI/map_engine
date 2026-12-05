import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 45000);
await sleep(9000);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 30000);

const out = {};

await evaluate(cdp, sessionId, `(() => {
  window.__view = () => {
    const v = window.__mapEngineViewer;
    if (!v || !v.camera) return { globe: true, s: null, span: null, notReady: true };
    const r = v.camera.computeViewRectangle();
    if (!r) return { globe: true, s: null, span: null };
    return {
      globe: false,
      s: +Cesium.Math.toDegrees(r.south).toFixed(4),
      span: +(Cesium.Math.toDegrees(r.east) - Cesium.Math.toDegrees(r.west)).toFixed(5),
    };
  };
  return true;
})()`);


// 1. Camera coordination: a view set right after boot must survive.
out.viewBefore = await evaluate(cdp, sessionId, 'window.__view()');
await evaluate(cdp, sessionId, `window.__mapEngineCamera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 900), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-60), roll: 0 } }, { source: 'verify' })`);
await sleep(6000);
out.viewAfter6s = await evaluate(cdp, sessionId, 'window.__view()');
out.cameraStats = await evaluate(cdp, sessionId, `window.__mapEngineCamera.stats()`);
out.labelsApi = await evaluate(cdp, sessionId, `({ mode: window.__mapEngineLabels.mode, modes: window.__mapEngineLabels.modes })`);

const countLabels = () => evaluate(cdp, sessionId, `(() => {
  const v = window.__mapEngineViewer;
  const all = v.entities.values.filter((e) => e.label);
  return { labels: all.length, visible: all.filter((e) => e.label.show).length, clusters: v.entities.values.filter((e) => e._isCluster).length };
})()`);

// 2. Label modes through the real control
const btnRect = await evaluate(cdp, sessionId, `(() => { const b = document.getElementById('label-mode-btn'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
out.controlPresent = !!btnRect;
if (btnRect) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: btnRect.x, y: btnRect.y, button: 'left', buttons: 1, clickCount: 1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: btnRect.x, y: btnRect.y, button: 'left', buttons: 0, clickCount: 1 }, sessionId);
  await sleep(500);
  out.menuOpen = await evaluate(cdp, sessionId, `!document.getElementById('label-mode-menu').classList.contains('hidden')`);
  await shot(cdp, sessionId, 'p3-label-menu.png');

  const optRect = await evaluate(cdp, sessionId, `(() => { const o = document.querySelector('[data-label-mode="expanded"]'); const r = o.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: optRect.x, y: optRect.y, button: 'left', buttons: 1, clickCount: 1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: optRect.x, y: optRect.y, button: 'left', buttons: 0, clickCount: 1 }, sessionId);
  await sleep(900);
  out.modeAfterClick = await evaluate(cdp, sessionId, `({ mode: window.__mapEngineLabels.mode, stored: localStorage.getItem('map-engine:label-mode'), btn: document.getElementById('label-mode-btn').dataset.mode, text: document.querySelector('.label-mode-value').textContent })`);
  await sleep(800);
  out.expanded = await countLabels();
  await shot(cdp, sessionId, 'p3-labels-expanded.png');
}

// 3. Mode effects on the same view
for (const mode of ['selected', 'onDemand', 'auto']) {
  await evaluate(cdp, sessionId, `window.__mapEngineLabels.setMode(${JSON.stringify(mode)})`);
  await sleep(900);
  out[mode] = await countLabels();
}

// 4. Cluster click keeps the camera coordinator's token moving and zooms in
const cluster = await evaluate(cdp, sessionId, `(() => {
  const v = window.__mapEngineViewer;
  const c = v.scene.canvas;
  const top = c.getBoundingClientRect().top;
  for (let y = 140; y < c.clientHeight - 160; y += 10) {
    for (let x = 120; x < c.clientWidth - 200; x += 10) {
      const p = v.scene.pick(new Cesium.Cartesian2(x, y));
      if (p && p.id && p.id._isCluster) return { x, y: Math.round(y + top), count: p.id.name };
    }
  }
  return null;
})()`);
out.cluster = cluster;
if (cluster) {
  const spanBefore = (await evaluate(cdp, sessionId, 'window.__view()')).span;
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cluster.x, y: cluster.y, button: 'left', buttons: 1, clickCount: 1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cluster.x, y: cluster.y, button: 'left', buttons: 0, clickCount: 1 }, sessionId);
  await sleep(3500);
  out.clusterZoom = await evaluate(cdp, sessionId, `({ ...window.__view(), token: window.__mapEngineCamera.token })`);
  out.clusterZoom.spanBefore = spanBefore;
  out.clusterZoom.zoomedIn = out.clusterZoom.span < spanBefore;
  await shot(cdp, sessionId, 'p3-cluster-zoom.png');
}

// 5. Fullscreen through a real (trusted) click
async function clickRect(sel) {
  const r = await evaluate(cdp, sessionId, `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`);
  if (!r) return false;
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', buttons: 1, clickCount: 1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', buttons: 0, clickCount: 1 }, sessionId);
  return true;
}
out.canvasBefore = await evaluate(cdp, sessionId, `(() => { const c = window.__mapEngineViewer.scene.canvas; return [c.clientWidth, c.clientHeight]; })()`);
await clickRect('#fullscreen-btn');
await sleep(1500);
out.fullscreen = await evaluate(cdp, sessionId, `(() => {
  const c = window.__mapEngineViewer.scene.canvas;
  const btn = document.getElementById('fullscreen-btn');
  return { active: !!document.fullscreenElement, pressed: btn.getAttribute('aria-pressed'), label: btn.getAttribute('aria-label'), canvas: [c.clientWidth, c.clientHeight], screen: [screen.width, screen.height] };
})()`);
await shot(cdp, sessionId, 'p3-fullscreen.png');
await clickRect('#fullscreen-btn');
await sleep(1500);
out.fullscreenExit = await evaluate(cdp, sessionId, `(() => {
  const c = window.__mapEngineViewer.scene.canvas;
  return { active: !!document.fullscreenElement, canvas: [c.clientWidth, c.clientHeight], pressed: document.getElementById('fullscreen-btn').getAttribute('aria-pressed') };
})()`);

console.log(JSON.stringify(out, null, 2));
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
