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

const picks = await evaluate(cdp, sessionId, `(() => {
  const v = window.__pe;
  const c = v.scene.canvas;
  const top = c.getBoundingClientRect().top;
  const single = [];
  let cluster = null;
  for (let y = 130; y < c.clientHeight - 150; y += 10) {
    for (let x = 140; x < c.clientWidth - 160; x += 10) {
      const p = v.scene.pick(new Cesium.Cartesian2(x, y));
      if (!p || !p.id || !p.id.billboard) continue;
      if (p.id._isCluster && !cluster && x > 300) cluster = { x, y: Math.round(y + top), name: p.id.name };
      if (!p.id._isCluster && p.id._lat !== undefined && single.length < 1 && x > 200) single.push({ x, y: Math.round(y + top), name: p.id.name });
      if (cluster && single.length) return { single: single[0], cluster };
    }
  }
  return { single: single[0] || null, cluster };
})()`);
console.log('picks', JSON.stringify(picks));

if (picks.single) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: picks.single.x, y: picks.single.y, button: 'none' }, sessionId);
  await sleep(900);
  const tip = await evaluate(cdp, sessionId, `(() => {
    const t = document.getElementById('poi-hover-tooltip');
    return t ? { text: t.textContent.replace(/\\s+/g, ' ').trim().slice(0, 90), opacity: getComputedStyle(t).opacity, display: getComputedStyle(t).display } : 'missing';
  })()`);
  console.log('tooltip', JSON.stringify(tip));
  await shot(cdp, sessionId, 'state-16-tooltip.png');

  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: picks.single.x, y: picks.single.y, button: 'left', buttons: 1, clickCount: 1 }, sessionId);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: picks.single.x, y: picks.single.y, button: 'left', buttons: 0, clickCount: 1 }, sessionId);
  await sleep(3000);
  const card = await evaluate(cdp, sessionId, `(() => {
    const w = document.getElementById('map-info-window');
    return w ? { display: getComputedStyle(w).display, opacity: getComputedStyle(w).opacity, title: (w.querySelector('#info-win-title') || w).textContent.replace(/\\s+/g, ' ').trim().slice(0, 90), photo: !!w.querySelector('img'), rect: w.getBoundingClientRect().toJSON() } : 'missing';
  })()`);
  console.log('card', JSON.stringify(card));
  await shot(cdp, sessionId, 'state-17-card.png');
}

await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
