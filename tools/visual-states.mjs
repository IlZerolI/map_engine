import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer || window.__mapEngineViewer)');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer || window.__mapEngineViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(4500);
// The app finishes booting asynchronously; make sure the global is still there.
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)');

await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer || window.__mapEngineViewer;
  window.__pe = v;
  v.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 500),
    orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 },
  });
  return true;
})()`);
await sleep(3500);

const markerPoint = await evaluate(cdp, sessionId, `(() => {
  const v = window.__pe;
  const canvas = v.scene.canvas;
  const rect = canvas.getBoundingClientRect();
  const t = v.clock.currentTime;
  const markers = v.entities.values.filter((e) => e.billboard && !e._isCluster && e.position);
  for (const m of markers) {
    const p = v.scene.cartesianToCanvasCoordinates(m.position.getValue(t));
    if (!p) continue;
    const x = rect.left + p.x;
    const y = rect.top + p.y;
    if (x > rect.left + 200 && x < rect.right - 220 && y > rect.top + 160 && y < rect.bottom - 120) {
      return { x: Math.round(x), y: Math.round(y), name: m.name, total: markers.length };
    }
  }
  return { total: markers.length };
})()`);
console.log('marker target', JSON.stringify(markerPoint));

await shot(cdp, sessionId, 'state-01-street-base.png');

if (markerPoint.x) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: markerPoint.x, y: markerPoint.y, button: 'none' }, sessionId);
  await sleep(900);
  await shot(cdp, sessionId, 'state-02-hover-tooltip.png');
  console.log('tooltip visible:', await evaluate(cdp, sessionId, '(() => { const t = document.getElementById("poi-tooltip"); return t ? { display: getComputedStyle(t).display, opacity: getComputedStyle(t).opacity, text: t.textContent.slice(0, 60) } : null; })()'));

  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: markerPoint.x, y: markerPoint.y, button: 'left', clickCount: 1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: markerPoint.x, y: markerPoint.y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(1600);
  await shot(cdp, sessionId, 'state-03-marker-card.png');
  console.log('card:', await evaluate(cdp, sessionId, `(() => {
    const w = document.getElementById('map-info-window');
    return w && !w.classList.contains('hidden') ? { title: w.querySelector('#info-win-title')?.textContent, rect: w.getBoundingClientRect().toJSON() } : null;
  })()`));
}

// Search-driven selection: real typing + real click on the first suggestion
await evaluate(cdp, sessionId, `(() => { const i = document.getElementById('search-input'); i.focus(); i.value = 'sarajevo'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await sleep(1800);
await shot(cdp, sessionId, 'state-04-search-dropdown.png');

const rowPoint = await evaluate(cdp, sessionId, `(() => {
  const row = document.querySelector('#suggestions-list .suggestion-row');
  if (!row) return null;
  const r = row.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})()`);

if (rowPoint) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rowPoint.x, y: rowPoint.y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(2600);
  await shot(cdp, sessionId, 'state-05-selected-place.png');
  console.log('selection:', await evaluate(cdp, sessionId, `(() => ({
    input: document.getElementById('search-input').value,
    panelOpen: document.getElementById('info-panel').classList.contains('open'),
    name: document.getElementById('place-name')?.textContent,
    details: document.querySelectorAll('#place-details .place-detail-row').length,
    selectedMarkers: window.__pe.entities.values.filter((e) => e.name === '__selected-place').length,
    cameraHeight: Math.round(window.__pe.camera.positionCartographic.height),
  }))()`));
}

await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
