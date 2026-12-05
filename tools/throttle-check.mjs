import { launch, connect, setup, evaluate, sleep } from './cdp-harness.mjs';

const { cdp, sessionId } = (await launch(), await connect('about:blank'));
await setup(cdp, sessionId);
await cdp.send('Page.bringToFront', {}, sessionId);

const probe = `(async () => {
  const deltas = []; let last = performance.now();
  await new Promise((resolve) => {
    const tick = (now) => { deltas.push(now - last); last = now; if (deltas.length < 40) requestAnimationFrame(tick); else resolve(); };
    requestAnimationFrame(tick);
    setTimeout(resolve, 5000);
  });
  deltas.shift();
  const total = deltas.reduce((a, b) => a + b, 0);
  return { frames: deltas.length, fps: +(1000 / (total / deltas.length)).toFixed(1), median: +deltas.sort((a,b)=>a-b)[Math.floor(deltas.length/2)].toFixed(1) };
})()`;

console.log('blank page:', JSON.stringify(await evaluate(cdp, sessionId, probe)));
console.log('visibility:', await evaluate(cdp, sessionId, 'document.visibilityState'));

// Inspect the Chrome window state via Browser domain
const { windowId } = await cdp.send('Browser.getWindowForTarget', { targetId: (await cdp.send('Target.getTargets')).targetInfos.find(t => t.type === 'page' && t.url === 'about:blank').targetId });
console.log('window bounds:', JSON.stringify((await cdp.send('Browser.getWindowBounds', { windowId })).bounds));
await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal', left: 40, top: 40, width: 1460, height: 1000 } });
await sleep(800);
console.log('after normal:', JSON.stringify((await cdp.send('Browser.getWindowBounds', { windowId })).bounds));
console.log('after bring to front:', JSON.stringify(await evaluate(cdp, sessionId, probe)));
process.exit(0);
