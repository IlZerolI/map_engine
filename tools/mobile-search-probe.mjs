import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';
const { cdp, sessionId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
// emulate mobile
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, touch: true }, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 45000);
await sleep(9000);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 30000);
await sleep(5000);
// focus input and type
const inputRect = await evaluate(cdp, sessionId, `(() => { const i=document.getElementById('search-input'); const r=i.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}; })()`);
console.log('input rect', JSON.stringify(inputRect));
await cdp.send('Input.dispatchMouseEvent', { type:'mousePressed', x:inputRect.x, y:inputRect.y, button:'left', buttons:1, clickCount:1 }, sessionId);
await cdp.send('Input.dispatchMouseEvent', { type:'mouseReleased', x:inputRect.x, y:inputRect.y, button:'left', buttons:0, clickCount:1 }, sessionId);
await sleep(500);
// type "sa"
for (const ch of 'sa') {
  await cdp.send('Input.dispatchKeyEvent', { type:'keyDown', text: ch }, sessionId);
  await cdp.send('Input.dispatchKeyEvent', { type:'keyUp', text: ch }, sessionId);
  await sleep(50);
}
await sleep(1500);
const state = await evaluate(cdp, sessionId, `(() => { const p=document.getElementById('search-suggestions'); const list=document.getElementById('suggestions-list'); return { hidden: p.classList.contains('hidden'), panelTop: p.getBoundingClientRect().top, rows: list.children.length, html: list.innerHTML.slice(0,200) }; })()`);
console.log('mobile search state', JSON.stringify(state));
process.exit(0);
