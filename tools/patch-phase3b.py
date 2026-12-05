import pathlib, re, sys

p = pathlib.Path('static/js/mapFeatures.js')
s = p.read_text(encoding='utf-8', newline='')

def sub(pattern, repl, count=1, flags=0, label=''):
    global s
    new, n = re.subn(pattern, repl, s, count=count, flags=flags)
    if n == 0:
        print('MISS:', label or pattern[:70]); sys.exit(1)
    s = new

# 1. camera coordinator + label control, right after the viewer is exposed
sub(r"  // Expose viewer globally for navigation functions\r?\n  window\.__mapEngineViewer = viewer;",
    """  // Expose viewer globally for navigation functions
  window.__mapEngineViewer = viewer;

  // --- Camera ownership -------------------------------------------------
  // One coordinator owns programmatic camera moves: it cancels the previous
  // flight, drops stale completions and stops a late startup animation from
  // overriding a view someone already chose.
  const cameraCoordinator = createCameraCoordinator(viewer);
  cameraCoordinator.installGuard();
  window.__mapEngineCamera = cameraCoordinator;
  {
    const mapCanvas = viewer.scene.canvas;
    const noteUserNavigation = () => cameraCoordinator.markUserInteraction();
    // Any direct manipulation takes the camera away from a running animation.
    mapCanvas.addEventListener('pointerdown', noteUserNavigation, { passive: true });
    mapCanvas.addEventListener('wheel', noteUserNavigation, { passive: true });
    mapCanvas.addEventListener('touchstart', noteUserNavigation, { passive: true });
  }

  const labelControl = setupLabelModeControl();""",
    label='coordinator init')

# 2. search selection uses the coordinator
sub(r"    try \{\r?\n      viewer\.camera\.flyTo\(\{\r?\n        destination: Cesium\.Cartesian3\.fromDegrees\(lon, lat, height\),\r?\n        orientation: \{\r?\n          heading: viewer\.camera\.heading,\r?\n          pitch: Cesium\.Math\.toRadians\(tilt \? -55 : -90\),\r?\n          roll: 0,\r?\n        \},\r?\n        duration: 1\.6,\r?\n        easingFunction: Cesium\.EasingFunction\.QUADRATIC_IN_OUT,\r?\n      \}\);\r?\n    \} catch \{\r?\n      viewer\.camera\.setView\(\{ destination: Cesium\.Cartesian3\.fromDegrees\(lon, lat, height\) \}\);\r?\n    \}",
    """    const destination = Cesium.Cartesian3.fromDegrees(lon, lat, height);
    const orientation = {
      heading: viewer.camera.heading,
      pitch: Cesium.Math.toRadians(tilt ? -55 : -90),
      roll: 0,
    };
    try {
      cameraCoordinator.flyTo(
        { destination, orientation, duration: 1.6, easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT },
        { source: 'search-select' },
      );
    } catch {
      cameraCoordinator.setView({ destination, orientation }, { source: 'search-select' });
    }""",
    label='selectPlace fly')

# 3. cluster click uses the coordinator too
sub(r"        const currentAlt = viewer\.camera\.positionCartographic\.height;\r?\n        viewer\.camera\.flyTo\(\{\r?\n          destination: Cesium\.Cartesian3\.fromDegrees\(lon, lat, Math\.max\(currentAlt \* 0\.35, 2500\)\),\r?\n          duration: 1\.5,\r?\n          complete: \(\) => \{\r?\n            // After zoom, refresh POIs will re-run with smaller metersPerPixel and uncluster\r?\n            refreshPOIs\(viewer\);\r?\n          \},\r?\n        \}\);",
    """        const currentAlt = viewer.camera.positionCartographic.height;
        const coordinator = window.__mapEngineCamera;
        const flight = {
          destination: Cesium.Cartesian3.fromDegrees(lon, lat, Math.max(currentAlt * 0.35, 2500)),
          duration: 1.5,
          complete: () => {
            // After zoom, refresh POIs will re-run with smaller metersPerPixel and uncluster
            refreshPOIs(viewer);
          },
        };
        if (coordinator) coordinator.flyTo(flight, { source: 'cluster-zoom' });
        else viewer.camera.flyTo(flight);""",
    label='cluster zoom')

# 4. fullscreen: real API, failure handling, resize, state
sub(r"  const fullscreenBtn = document\.getElementById\('fullscreen-btn'\);\r?\n  if \(fullscreenBtn\) \{\r?\n    fullscreenBtn\.onclick = async \(\) => \{[\s\S]*?\r?\n    \}\);\r?\n  \}",
    """  // --- Fullscreen -------------------------------------------------------
  // The map is a canvas: entering or leaving fullscreen changes the element
  // size, so Cesium must be told to resize, and the control has to reflect the
  // *actual* browser state (it can also be left with Esc or F11).
  const fullscreenBtn = document.getElementById('fullscreen-btn');
  if (fullscreenBtn) {
    const syncFullscreenState = () => {
      const active = Boolean(document.fullscreenElement);
      fullscreenBtn.classList.toggle('is-active', active);
      fullscreenBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      fullscreenBtn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
      fullscreenBtn.title = active ? 'Exit fullscreen' : 'Enter fullscreen';
      // Cesium reads its container size every frame, but the resize must wait
      // for the browser to apply the new viewport.
      requestAnimationFrame(() => {
        try {
          viewer.resize();
          viewer.scene.requestRender?.();
        } catch {
          /* viewer disposed */
        }
      });
    };

    fullscreenBtn.onclick = async () => {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        }
      } catch (error) {
        // Rejections are normal: the API can be disabled by policy, by an
        // iframe's allow list, or by the browser's own gesture rules.
        showToast('Fullscreen is not available here');
        console.warn('[Fullscreen] request rejected:', error?.name || error);
        syncFullscreenState();
      }
    };

    document.addEventListener('fullscreenchange', syncFullscreenState);
    document.addEventListener('fullscreenerror', () => {
      showToast('Fullscreen is not available here');
      syncFullscreenState();
    });
    syncFullscreenState();
  }""",
    label='fullscreen')

# 5. label mode control implementation (before initMapFeatures)
sub(r"export function initMapFeatures\(\{ viewer \}\) \{",
    """/** Compact label-mode control: a button, a menu, and a persisted choice. */
function setupLabelModeControl() {
  const button = document.getElementById('label-mode-btn');
  const menu = document.getElementById('label-mode-menu');
  if (!button || !menu) return null;

  const close = () => {
    menu.classList.add('hidden');
    button.setAttribute('aria-expanded', 'false');
  };
  const open = () => {
    menu.classList.remove('hidden');
    button.setAttribute('aria-expanded', 'true');
  };

  const render = () => {
    const meta = LABEL_MODE_META[labelMode] || LABEL_MODE_META.auto;
    button.dataset.mode = labelMode;
    const value = button.querySelector('.label-mode-value');
    if (value) value.textContent = meta.short;
    button.title = `Labels: ${meta.label} — ${meta.hint}`;
    button.setAttribute('aria-label', `Labels: ${meta.label}`);
    menu.querySelectorAll('[data-label-mode]').forEach((option) => {
      const active = option.dataset.labelMode === labelMode;
      option.setAttribute('aria-checked', active ? 'true' : 'false');
      option.classList.toggle('is-active', active);
    });
  };

  const setMode = (mode, { announce = false } = {}) => {
    if (!LABEL_MODES.includes(mode)) return;
    labelMode = mode;
    writeLabelMode(globalThis.localStorage, mode);
    render();
    // Re-plan from the already known positions: no camera work, no refetch.
    scheduleLabelRefresh();
    if (announce) {
      const meta = LABEL_MODE_META[mode];
      showToast(`Labels: ${meta.label}`);
    }
  };

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (menu.classList.contains('hidden')) open();
    else close();
  });

  menu.addEventListener('click', (event) => {
    const option = event.target.closest('[data-label-mode]');
    if (!option) return;
    setMode(option.dataset.labelMode, { announce: true });
    close();
    button.focus({ preventScroll: true });
  });

  document.addEventListener('pointerdown', (event) => {
    if (menu.contains(event.target) || button.contains(event.target)) return;
    close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });

  render();
  return { setMode, render, get mode() { return labelMode; } };
}

export function initMapFeatures({ viewer }) {""",
    label='label control')

# 6. label control is created at init; keep the reference used by tests
sub(r"  const labelControl = setupLabelModeControl\(\);",
    "  const labelControl = setupLabelModeControl();\n  window.__mapEngineLabels = {\n    get mode() { return labelMode; },\n    setMode: (mode) => labelControl?.setMode(mode),\n    modes: LABEL_MODES,\n    pinned: () => pinnedEntities.size,\n  };",
    label='labels global')

p.write_text(s, encoding='utf-8', newline='')
print('phase3b applied, bytes', len(s))
