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
      if (p && p.id && p.id.billboard && p.id._lat !== undefined && !p.id._isCluster) return { x, y, name: p.id.name };
    }
  }
  return null;
})()`);
console.log('single marker', JSON.stringify(hit));

const hover = await evaluate(cdp, sessionId, `(async () => {
  const v = window.__pe;
  const canvas = v.scene.canvas;
  const top = canvas.getBoundingClientRect().top;
  const init = { bubbles: true, cancelable: true, clientX: ${hit.x}, clientY: ${hit.y} + top, button: 0 };
  const counts = { canvas: 0, doc: 0 };
  const a = () => counts.canvas++; const b = () => counts.doc++;
  canvas.addEventListener('mousemove', a, { once: true });
  document.addEventListener('mousemove', b, { once: true });
  canvas.dispatchEvent(new MouseEvent('mousemove', init));
  await new Promise((r) => setTimeout(r, 600));
  const t = document.getElementById('poi-hover-tooltip');
  return { counts, tip: t ? { text: t.textContent.replace(/\\s+/g, ' ').trim().slice(0, 80), opacity: getComputedStyle(t).opacity } : 'missing' };
})()`);
console.log('hover', JSON.stringify(hover));
await shot(cdp, sessionId, 'state-14-tooltip.png');

const click = await evaluate(cdp, sessionId, `(async () => {
  const v = window.__pe;
  const canvas = v.scene.canvas;
  const top = canvas.getBoundingClientRect().top;
  const init = { bubbles: true, cancelable: true, clientX: ${hit.x}, clientY: ${hit.y} + top, button: 0 };
  canvas.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
  canvas.dispatchEvent(new MouseEvent('mouseup', { ...init, buttons: 0 }));
  canvas.dispatchEvent(new MouseEvent('click', init));
  await new Promise((r) => setTimeout(r, 2500));
  const w = document.getElementById('map-info-window');
  return w ? { display: getComputedStyle(w).display, title: (w.querySelector('#info-win-title') || w).textContent.replace(/\\s+/g, ' ').trim().slice(0, 80), rect: w.getBoundingClientRect().toJSON() } : 'missing';
})()`);
console.log('click', JSON.stringify(click));
await shot(cdp, sessionId, 'state-15-card.png');

await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
