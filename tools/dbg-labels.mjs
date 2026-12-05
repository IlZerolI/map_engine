import { launch, connect, setup, evaluate, waitFor, sleep } from './cdp-harness.mjs';
const { cdp, sessionId } = (await launch(), await connect('http://127.0.0.1:8000/'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);
await waitFor(cdp, sessionId, '!!(window.__mapEngineViewer && window.__mapEngineViewer.camera)', 45000);
await sleep(25000);
// fly to Sarajevo
await evaluate(cdp, sessionId, `window.__mapEngineCamera.setView({ destination: Cesium.Cartesian3.fromDegrees(18.4131, 43.8563, 900), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-60), roll: 0 } }, { source: 'dbg' })`);
await sleep(8000);
console.log('mode', await evaluate(cdp, sessionId, `window.__mapEngineLabels.mode`));
console.log('count before', await evaluate(cdp, sessionId, `(() => { const v=window.__mapEngineViewer; const all=v.entities.values.filter(e=>e.label); return {labels:all.length, visible:all.filter(e=>e.label.show).length}; })()`));
await evaluate(cdp, sessionId, `window.__mapEngineLabels.setMode('selected')`);
await sleep(2000);
console.log('mode after', await evaluate(cdp, sessionId, `window.__mapEngineLabels.mode`));
console.log('count after selected', await evaluate(cdp, sessionId, `(() => { const v=window.__mapEngineViewer; const all=v.entities.values.filter(e=>e.label); return {labels:all.length, visible:all.filter(e=>e.label.show).length}; })()`));
console.log('pendingDeclutter', await evaluate(cdp, sessionId, `typeof pendingDeclutter`));
// force apply
await evaluate(cdp, sessionId, `window.__mapEngineViewer.scene.postRender.raiseEvent()`);
await sleep(500);
console.log('count after raise', await evaluate(cdp, sessionId, `(() => { const v=window.__mapEngineViewer; const all=v.entities.values.filter(e=>e.label); return {labels:all.length, visible:all.filter(e=>e.label.show).length}; })()`));
await cdp.send('Target.closeTarget', { targetId: (await cdp.send('Target.getTargetInfo',{})).targetInfo.targetId }).catch(()=>{});
process.exit(0);
