import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';
const { cdp, sessionId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, touch: true }, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 45000);
await sleep(9000);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 30000);
await sleep(5000);
// focus input via touch
const inputRect = await evaluate(cdp, sessionId, `(() => { const i=document.getElementById('search-input'); const r=i.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}; })()`);
await cdp.send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[{x:inputRect.x,y:inputRect.y,id:1}] }, sessionId);
await cdp.send('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] }, sessionId);
await sleep(500);
for (const ch of 'sa') {
  await cdp.send('Input.dispatchKeyEvent', { type:'keyDown', text: ch }, sessionId);
  await cdp.send('Input.dispatchKeyEvent', { type:'keyUp', text: ch }, sessionId);
  await sleep(50);
}
await sleep(1500);
const rowRect = await evaluate(cdp, sessionId, `(() => { const r=document.querySelector('.suggestion-row'); const b=r.getBoundingClientRect(); return {x:Math.round(b.x+b.width/2), y:Math.round(b.y+b.height/2)}; })()`);
console.log('rowRect', JSON.stringify(rowRect));
// tap row
await cdp.send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[{x:rowRect.x,y:rowRect.y,id:1}] }, sessionId);
await sleep(50);
await cdp.send('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] }, sessionId);
await sleep(1500);
const after = await evaluate(cdp, sessionId, `(() => { const p=document.getElementById('search-suggestions'); return { hidden: p.classList.contains('hidden'), input: document.getElementById('search-input').value }; })()`);
console.log('after touch select', JSON.stringify(after));
process.exit(0);
