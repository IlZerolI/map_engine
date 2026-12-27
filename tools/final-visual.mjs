import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';
import fs from 'node:fs';
const { cdp, sessionId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
// collect console
await cdp.send('Runtime.enable', {}, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
// 1440
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 45000);
await sleep(12000);
await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId).then(r=>{
  fs.writeFileSync('screenshots/preview/final-1440.png', Buffer.from(r.data,'base64'));
});
console.log('1440 done');
// 390
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, touch: true }, sessionId);
await sleep(3000);
await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId).then(r=>{
  fs.writeFileSync('screenshots/preview/final-390.png', Buffer.from(r.data,'base64'));
});
console.log('390 done');
await sleep(1000);
const evs = cdp.events.filter(e=>e.method==='Runtime.consoleAPICalled');
const errs = evs.filter(e=> e.params.type==='error' || /error/i.test((e.params.args||[]).map(a=>a.value||'').join(' ')));
console.log('CONSOLE_ERROR_COUNT:', errs.length);
console.log('CONSOLE_ERRORS:', JSON.stringify(errs.slice(0,15).map(e=> (e.params.args||[]).map(a=>a.value||a.description||'').join(' '))));
console.log('CONSOLE_WARN_COUNT:', evs.filter(e=>e.params.type==='warning').length);
process.exit(0);
