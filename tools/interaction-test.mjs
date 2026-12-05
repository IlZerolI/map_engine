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

const info = await evaluate(cdp, sessionId, `(() => {
  const v = window.__pe;
  const rect = v.scene.canvas.getBoundingClientRect();
  const markers = v.entities.values.filter((e) => e.billboard && !e._isCluster);
  const pts = [];
  for (const m of markers) {
    const p = v.scene.cartesianToCanvasCoordinates(m.position.getValue(v.clock.currentTime));
    if (!p || !Number.isFinite(p.x)) continue;
    const x = p.x, y = p.y;
    if (x > 260 && x < rect.width - 260 && y > 200 && y < rect.height - 160) pts.push({ x: Math.round(x), y: Math.round(y), name: m.name });
  }
  return pts.slice(0, 3);
})()`);
console.log('points', JSON.stringify(info));

const target = info[0];
if (target) {
  const hover = await evaluate(cdp, sessionId, `(async () => {
    const v = window.__pe;
    const canvas = v.scene.canvas;
    const init = { bubbles: true, cancelable: true, clientX: ${target.x}, clientY: ${target.y} + canvas.getBoundingClientRect().top, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
    canvas.dispatchEvent(new PointerEvent('pointermove', { ...init, buttons: 0 }));
    await new Promise((r) => setTimeout(r, 700));
    const tip = document.getElementById('poi-hover-tooltip');
    return tip ? { text: tip.textContent.replace(/\\s+/g, ' ').trim().slice(0, 70), display: getComputedStyle(tip).display, opacity: getComputedStyle(tip).opacity } : 'missing';
  })()`);
  console.log('hover', JSON.stringify(hover));
  await shot(cdp, sessionId, 'state-08-tooltip.png');

  const click = await evaluate(cdp, sessionId, `(async () => {
    const v = window.__pe;
    const canvas = v.scene.canvas;
    const top = canvas.getBoundingClientRect().top;
    const init = { bubbles: true, cancelable: true, clientX: ${target.x}, clientY: ${target.y} + top, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }));
    await new Promise((r) => setTimeout(r, 2200));
    const w = document.getElementById('map-info-window');
    return w ? {
      className: w.className,
      display: getComputedStyle(w).display,
      title: w.querySelector('#info-win-title')?.textContent || w.textContent.slice(0, 60),
      rect: w.getBoundingClientRect().toJSON(),
      hero: !!w.querySelector('#info-win-hero img, #info-win-photo'),
    } : 'missing';
  })()`);
  console.log('click', JSON.stringify(click));
  await shot(cdp, sessionId, 'state-09-card.png');
}

await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
