import { launch, connect, setup, evaluate, waitFor, shot, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)');
await sleep(5000);

const rafRate = await evaluate(cdp, sessionId, `new Promise((resolve) => {
  let n = 0; const t0 = performance.now();
  const tick = () => { n++; if (performance.now() - t0 < 500) requestAnimationFrame(tick); else resolve({ frames: n, ms: Math.round(performance.now() - t0), hidden: document.visibilityState }); };
  requestAnimationFrame(tick);
})`);
console.log('raf', JSON.stringify(rafRate));

await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  v.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 700), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-55), roll: 0 } });
  return true;
})()`);
await sleep(3500);

const hit = await evaluate(cdp, sessionId, `(() => {
  const v = window.__cesiumViewer;
  const c = v.scene.canvas;
  const top = c.getBoundingClientRect().top;
  for (let y = 130; y < c.clientHeight - 150; y += 10) {
    for (let x = 200; x < c.clientWidth - 160; x += 10) {
      const p = v.scene.pick(new Cesium.Cartesian2(x, y));
      if (p && p.id && p.id.billboard && p.id._lat !== undefined && !p.id._isCluster) return { x, y: Math.round(y + top), name: p.id.name };
    }
  }
  return null;
})()`);
console.log('hit', JSON.stringify(hit));

await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hit.x, y: hit.y, button: 'none' }, sessionId);
await sleep(700);
const before = await evaluate(cdp, sessionId, `!!document.getElementById('poi-hover-tooltip')`);
await shot(cdp, sessionId, 'state-18-tooltip.png');
await sleep(400);
const after = await evaluate(cdp, sessionId, `(() => { const t = document.getElementById('poi-hover-tooltip'); return t ? { text: t.textContent.replace(/\\s+/g, ' ').trim().slice(0, 60), display: getComputedStyle(t).display, opacity: getComputedStyle(t).opacity } : 'missing'; })()`);
console.log('before/after', before, JSON.stringify(after));

await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
