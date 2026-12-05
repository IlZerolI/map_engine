/**
 * Optional development HUD: FPS, frame time, tile activity, entity counts and
 * the last search duration. Disabled by default; enable with `?perf=1` or
 * Ctrl+Shift+M. When disabled it does no per-frame work at all.
 */

const SAMPLE_MS = 500;

export function createPerfHud({ viewer, enabled = false } = {}) {
  let on = !!enabled;
  let rafId = 0;
  let lastSample = 0;
  let frames = 0;
  let lastFrameTime = 0;
  let el = null;
  const metrics = { fps: 0, frameMs: 0, tiles: 0, entities: 0, searchMs: 0 };

  function ensureElement() {
    if (el) return el;
    el = document.createElement('div');
    el.id = 'perf-hud';
    el.className = 'perf-hud';
    el.setAttribute('aria-live', 'off');
    el.innerHTML = `
      <div class="perf-hud-head"><span>PERFORMANCE</span><kbd>Ctrl+Shift+M</kbd></div>
      <dl class="perf-hud-grid">
        <dt>FPS</dt><dd data-k="fps">—</dd>
        <dt>Frame</dt><dd data-k="frameMs">—</dd>
        <dt>Tiles</dt><dd data-k="tiles">—</dd>
        <dt>Entities</dt><dd data-k="entities">—</dd>
        <dt>Search</dt><dd data-k="searchMs">—</dd>
        <dt>Heap</dt><dd data-k="heap">—</dd>
      </dl>`;
    document.body.appendChild(el);
    return el;
  }

  function render() {
    if (!el) return;
    const set = (key, value) => {
      const node = el.querySelector(`[data-k="${key}"]`);
      if (node) node.textContent = value;
    };
    set('fps', metrics.fps.toFixed(0));
    set('frameMs', `${metrics.frameMs.toFixed(1)} ms`);
    set('tiles', String(metrics.tiles));
    set('entities', String(metrics.entities));
    set('searchMs', metrics.searchMs ? `${metrics.searchMs.toFixed(0)} ms` : '—');
    const mem = performance.memory;
    set('heap', mem ? `${(mem.usedJSHeapSize / 1048576).toFixed(0)} MB` : 'n/a');
    el.dataset.fps = metrics.fps.toFixed(0);
  }

  function tick(now) {
    if (!on) return;
    frames += 1;
    if (lastFrameTime) {
      // Exponential average keeps the number readable without a history array.
      const delta = now - lastFrameTime;
      metrics.frameMs = metrics.frameMs ? metrics.frameMs * 0.85 + delta * 0.15 : delta;
    }
    lastFrameTime = now;

    if (now - lastSample >= SAMPLE_MS) {
      metrics.fps = lastSample ? (frames * 1000) / (now - lastSample) : 0;
      frames = 0;
      lastSample = now;
      if (viewer?.scene?.globe) {
        metrics.tiles = viewer.scene.globe.tilesLoaded ? 0 : viewer.scene.globe._surface?._tilesToRender?.length || 0;
      }
      metrics.entities = viewer?.entities?.values?.length || 0;
      render();
    }
    rafId = requestAnimationFrame(tick);
  }

  function start() {
    if (on) return;
    on = true;
    ensureElement().hidden = false;
    lastSample = 0;
    frames = 0;
    rafId = requestAnimationFrame(tick);
  }

  function stop() {
    on = false;
    cancelAnimationFrame(rafId);
    rafId = 0;
    if (el) el.hidden = true;
  }

  function toggle() {
    on ? stop() : start();
  }

  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey && event.shiftKey && (event.key === 'M' || event.key === 'm')) {
      event.preventDefault();
      toggle();
    }
  });

  installGlobalBridge();

  const api = { toggle, start, stop, metrics, get enabled() { return on; } };
  globalThis.__mapEngineHud = api;
  if (on) start();
  return api;
}

/** Small bridge so other modules can report timings without importing the HUD. */
function installGlobalBridge() {
  const bridge = globalThis.__mapEngineMetrics || (globalThis.__mapEngineMetrics = {});
  if (!bridge.reportSearch) {
    bridge.reportSearch = (ms) => {
      const hud = globalThis.__mapEngineHud;
      if (hud?.metrics) hud.metrics.searchMs = ms;
    };
  }
}
