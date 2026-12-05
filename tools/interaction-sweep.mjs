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
  const w = c.clientWidth, h = c.clientHeight;
  for (let y = 120; y < h - 120; y += 14) {
    for (let x = 120; x < w - 120; x += 14) {
      const p = v.scene.pick(new Cesium.Cartesian2(x, y));
      if (p && p.id && p.id.billboard && p.id._lat !== undefined) {
        return { x, y, name: p.id.name, cluster: !!p.id._isCluster, count: p.id._clusterCount || null };
      }
    }
  }
  return null;
})()`);
console.log('picked', JSON.stringify(hit));

if (hit) {
  const hover = await evaluate(cdp, sessionId, `(async () => {
    const canvas = window.__pe.scene.canvas;
    const top = canvas.getBoundingClientRect().top;
    const base = { bubbles: true, cancelable: true, clientX: ${hit.x}, clientY: ${hit.y} + top, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
    canvas.dispatchEvent(new PointerEvent('pointermove', { ...base, buttons: 0 }));
    await new Promise((r) => setTimeout(r, 800));
    const tip = document.getElementById('poi-hover-tooltip');
    return tip ? { text: tip.textContent.replace(/\\s+/g, ' ').trim().slice(0, 70), display: getComputedStyle(tip).display, opacity: getComputedStyle(tip).opacity, rect: tip.getBoundingClientRect().toJSON() } : 'missing';
  })()`);
  console.log('hover', JSON.stringify(hover));
  await shot(cdp, sessionId, 'state-10-tooltip.png');

  const click = await evaluate(cdp, sessionId, `(async () => {
    const canvas = window.__pe.scene.canvas;
    const top = canvas.getBoundingClientRect().top;
    const base = { bubbles: true, cancelable: true, clientX: ${hit.x}, clientY: ${hit.y} + top, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...base, buttons: 1 }));
    await new Promise((r) => setTimeout(r, 40));
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0 }));
    await new Promise((r) => setTimeout(r, 2500));
    const w = document.getElementById('map-info-window');
    return w ? {
      className: w.className,
      display: getComputedStyle(w).display,
      title: (w.querySelector('#info-win-title') || w).textContent.replace(/\\s+/g, ' ').trim().slice(0, 80),
      rect: w.getBoundingClientRect().toJSON(),
    } : 'missing';
  })()`);
  console.log('click', JSON.stringify(click));
  await shot(cdp, sessionId, 'state-11-card.png');
}

await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
