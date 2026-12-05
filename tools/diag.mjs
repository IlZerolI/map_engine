import { launch, connect, setup, evaluate, sleep } from './cdp-harness.mjs';

const { cdp, sessionId } = (await launch(), await connect());
await setup(cdp, sessionId);

const logs = [];
cdp.events = logs;

await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8000/' }, sessionId);
await sleep(12000);

const state = await evaluate(cdp, sessionId, `({
  title: document.title,
  readyState: document.readyState,
  hasCesiumScript: typeof window.Cesium !== 'undefined',
  cesiumViewerEl: !!document.querySelector('.cesium-viewer'),
  canvas: !!document.querySelector('.cesium-widget canvas'),
  globals: Object.keys(window).filter((k) => /cesium|viewer|mapEngine/i.test(k)).slice(0, 20),
  loadingText: document.querySelector('#loading-screen .loader-status')?.textContent,
  loaderVisible: document.querySelector('#loading-screen')?.offsetParent !== null,
  inner: [window.innerWidth, window.innerHeight],
})`);

const errors = logs
  .filter((e) => e.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(e.params.type))
  .map((e) => e.params.args.map((a) => a.value || a.description || a.type).join(' ').slice(0, 200))
  .slice(0, 15);

const exceptions = logs
  .filter((e) => e.method === 'Runtime.exceptionThrown')
  .map((e) => (e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text).slice(0, 300));

console.log(JSON.stringify({ state, errors, exceptions }, null, 2));
process.exit(0);
