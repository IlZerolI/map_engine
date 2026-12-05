import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';

const { cdp, sessionId, targetId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await cdp.send('Browser.setWindowBounds', {
  windowId: (await cdp.send('Browser.getWindowForTarget', { targetId })).windowId,
  bounds: { windowState: 'normal', left: 60, top: 60, width: 1460, height: 1000 },
}).catch(() => {});
await waitFor(cdp, sessionId, '!!(window.__cesiumViewer && window.__cesiumViewer.camera)');
await sleep(4000);

await evaluate(cdp, sessionId, `(() => {
  window.__ev = { move: 0, down: 0, up: 0 };
  document.addEventListener('mousemove', () => window.__ev.move++, true);
  document.addEventListener('mousedown', () => window.__ev.down++, true);
  document.addEventListener('mouseup', () => window.__ev.up++, true);
  window.__pickAt = (x, y) => {
    const p = new Cesium.Cartesian2(x, y);
    const picked = window.__cesiumViewer.scene.pick(p);
    return picked ? { id: picked.id?.name || picked.id?.id || 'object', hasBillboard: !!picked.id?.billboard } : null;
  };
  return true;
})()`);

await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 500, button: 'none' }, sessionId);
await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 700, y: 500, button: 'left', buttons: 1, clickCount: 1 }, sessionId);
await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 700, y: 500, button: 'left', buttons: 0, clickCount: 1 }, sessionId);
await sleep(800);

const out = await evaluate(cdp, sessionId, `({ events: window.__ev, focus: document.hasFocus(), visibility: document.visibilityState, pick: window.__pickAt(776, 505) })`);
console.log(JSON.stringify(out, null, 2));
await cdp.send('Target.closeTarget', { targetId });
process.exit(0);
