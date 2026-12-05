import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)');
await waitFor(cdp, sessionId, '(() => { const v = window.__cesiumViewer; return v && v.scene.globe.tilesLoaded; })()');
await sleep(4500);

await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  window.__pe = v;
  v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 700), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 } });
  return true;
})()`);
await sleep(4000);

const hit = await evaluate(cdp, sessionId, `(() => {
  const v = window.__pe;
  const c = v.scene.canvas;
  for (let y = 120; y < c.clientHeight - 140; y += 12) {
    for (let x = 140; x < c.clientWidth - 140; x += 12) {
      const p = v.scene.pick(new Cesium.Cartesian2(x, y));
      if (p && p.id && p.id.billboard && p.id._lat !== undefined && !p.id._isCluster) {
        return { x, y, name: p.id.name };
      }
    }
  }
  return null;
})()`);
console.log('single marker', JSON.stringify(hit));
if (!hit) { await cdp.send('Target.closeTarget', { targetId }); process.exit(1); }

const tip = await evaluate(cdp, sessionId, `(async () => {
  const v = window.__pe;
  const action = v.screenSpaceEventHandler.getInputAction(Cesium.ScreenSpaceEventType.MOUSE_MOVE);
  if (!action) return 'no MOUSE_MOVE handler';
  action({ position: new Cesium.Cartesian2(${hit.x} - 1, ${hit.y}), endPosition: new Cesium.Cartesian2(${hit.x}, ${hit.y}) });
  await new Promise((r) => setTimeout(r, 900));
  const t = document.getElementById('poi-hover-tooltip');
  return t ? { text: t.textContent.replace(/\\s+/g, ' ').trim().slice(0, 90), display: getComputedStyle(t).display, opacity: getComputedStyle(t).opacity } : 'missing';
})()`);
console.log('tooltip', JSON.stringify(tip));
await shot(cdp, sessionId, 'state-12-tooltip.png');

const card = await evaluate(cdp, sessionId, `(async () => {
  const v = window.__pe;
  const action = v.screenSpaceEventHandler.getInputAction(Cesium.ScreenSpaceEventType.LEFT_CLICK);
  if (!action) return 'no LEFT_CLICK handler';
  action({ position: new Cesium.Cartesian2(${hit.x}, ${hit.y}) });
  await new Promise((r) => setTimeout(r, 2500));
  const w = document.getElementById('map-info-window');
  return w ? {
    display: getComputedStyle(w).display,
    opacity: getComputedStyle(w).opacity,
    title: (w.querySelector('#info-win-title') || w).textContent.replace(/\\s+/g, ' ').trim().slice(0, 90),
    photo: !!w.querySelector('img'),
    rect: w.getBoundingClientRect().toJSON(),
  } : 'missing';
})()`);
console.log('card', JSON.stringify(card));
await shot(cdp, sessionId, 'state-13-card.png');

await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
