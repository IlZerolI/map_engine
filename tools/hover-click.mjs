import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(4500);

await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 700), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 } });
  return true;
})()`);
await sleep(4000);

const points = await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  const rect = v.scene.canvas.getBoundingClientRect();
  const markers = v.entities.values.filter((e) => e.billboard && !e._isCluster);
  const out = [];
  for (const m of markers) {
    const p = v.scene.cartesianToCanvasCoordinates(m.position.getValue(v.clock.currentTime));
    if (!p || !Number.isFinite(p.x) || Math.abs(p.x) > 5000) continue;
    out.push({ x: Math.round(rect.left + p.x), y: Math.round(rect.top + p.y), name: m.name });
  }
  return out.filter((p) => p.x > 250 && p.x < rect.right - 250 && p.y > 200 && p.y < rect.bottom - 150).slice(0, 3);
})()`);
console.log('candidate markers', JSON.stringify(points));

const first = points[0];
if (first) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: first.x, y: first.y, button: 'none' }, sessionId);
  await sleep(1200);
  const tip = await evaluate(cdp, sessionId, `(() => {
    const t = document.getElementById('poi-hover-tooltip');
    if (!t) return 'missing';
    const s = getComputedStyle(t);
    return { display: s.display, opacity: s.opacity, visibility: s.visibility, text: t.textContent.replace(/\\s+/g,' ').slice(0, 80) };
  })()`);
  console.log('tooltip', JSON.stringify(tip));
  await shot(cdp, sessionId, 'state-06-tooltip.png');

  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: first.x, y: first.y, button: 'left', clickCount: 1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: first.x, y: first.y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(2500);
  const card = await evaluate(cdp, sessionId, `(() => {
    const w = document.getElementById('map-info-window');
    return w ? { className: w.className, display: getComputedStyle(w).display, opacity: getComputedStyle(w).opacity, title: w.querySelector('#info-win-title')?.textContent, rect: w.getBoundingClientRect().toJSON() } : 'missing';
  })()`);
  console.log('card', JSON.stringify(card));
  await shot(cdp, sessionId, 'state-07-card.png');
}

await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
