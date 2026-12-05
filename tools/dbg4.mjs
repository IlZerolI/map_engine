import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';
const { cdp, sessionId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 45000);
await sleep(9000);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 30000);
await sleep(8000);
const before = await evaluate(cdp, sessionId, `(() => { const v=window.__mapEngineViewer; return v.entities.values.filter(e=>e.label&&e.label.show).length; })()`);
await evaluate(cdp, sessionId, `(() => { const v=window.__mapEngineViewer; const e=v.entities.values.find(x=>x.label); e.label.show = false; return true; })()`);
const after = await evaluate(cdp, sessionId, `(() => { const v=window.__mapEngineViewer; return v.entities.values.filter(e=>e.label&&e.label.show).length; })()`);
console.log('before', before, 'after', after);
// try ConstantProperty
await evaluate(cdp, sessionId, `(() => { const v=window.__mapEngineViewer; const e=v.entities.values.find(x=>x.label); e.label.show = new Cesium.ConstantProperty(false); return true; })()`);
const after2 = await evaluate(cdp, sessionId, `(() => { const v=window.__mapEngineViewer; return v.entities.values.filter(e=>e.label&&e.label.show).length; })()`);
console.log('after ConstantProperty', after2);
process.exit(0);
