import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';
const { cdp, sessionId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 45000);
await sleep(25000);
await evaluate(cdp, sessionId, `window.__mapEngineCamera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 900), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-60), roll: 0 } }, { source: 'dbg' })`);
await sleep(8000);
const m0 = await evaluate(cdp, sessionId, `window.__mapEngineLabels.mode`);
console.log('mode0', JSON.stringify(m0));
await evaluate(cdp, sessionId, `window.__mapEngineLabels.setMode('selected')`);
await sleep(500);
const m1 = await evaluate(cdp, sessionId, `window.__mapEngineLabels.mode`);
console.log('mode1', JSON.stringify(m1));
// expose labelMode module? check if apply runs by counting after longer
await sleep(3000);
const c = await evaluate(cdp, sessionId, `(() => { const v=window.__mapEngineViewer; const all=v.entities.values.filter(e=>e.label); return {labels:all.length, visible:all.filter(e=>e.label.show).length}; })()`);
console.log('count', JSON.stringify(c));
process.exit(0);
