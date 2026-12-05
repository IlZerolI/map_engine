import { SceneDirector } from '../scenes/director.js';
import { initAnnotations } from '../annotations/index.js';
import { initRealtimeVoiceCommands } from '../voice/realtimeVoice.js';
import { installScopeMask, destroyScopeMask } from '../cockpit/scopeMask.js';
import {
  installRenderGovernor,
  getRenderGovernorDiagnostics,
  governorRequestRender,
  holdContinuousRender,
  releaseContinuousRender,
} from '../core/renderGovernor.js';
import { startStandaloneChrome } from './startupChrome.js';
import { createRoutePlanner } from '../ui/routePlanner.js';
import { initExtensions } from '../core/mapEngineExtensions.js';
import { createCommandPalette } from '../ui/commandPalette.js';
import { initMapFeatures } from '../mapFeatures.js';

/** Attach scene tools, rendering listeners and the standalone debug handle. */
export function createStandaloneTools({
  scene,
  controls,
  data,
  loadingScreen,
  signal,
  defer,
}) {
  console.log('[Tools] Starting tools initialization');
  const { viewer, tileset, mapStackController } = scene;
  const { styleManager, weatherEffects, cockpitCloudEffects } = controls;
  const { dataManager } = data;
  console.log('[Tools] Creating scene director');
  const sceneDirector = new SceneDirector(viewer, styleManager, dataManager);
  defer(() => sceneDirector.destroy());
  console.log('[Tools] Initializing annotations');
  const annotations = initAnnotations({ viewer, tileset });
  defer(() => {
    if (window.__gevAnnotations === annotations) delete window.__gevAnnotations;
    annotations.destroy();
  });
  console.log('[Tools] Starting standalone chrome');
  defer(
    startStandaloneChrome({ loadingScreen, styleManager, dataManager, signal }),
  );
  console.log('[Tools] Installing render governor');
  installRenderGovernor(viewer);

  // Install the explicit scope mask used by the DISPLAY controls.
  installScopeMask(viewer);
  defer(() => destroyScopeMask());

  // The follow camera recomputes the tracked target's dead-reckon position
  // every frame — tracking anything is a per-frame animation. (perf wave 2)
  const removeTrackingListener = viewer.trackedEntityChanged.addEventListener(
    () => {
      if (viewer.trackedEntity) holdContinuousRender('tracked-entity');
      else releaseContinuousRender('tracked-entity');
    },
  );

  // Hidden-state suspension (perf wave 2): when the window/tab is hidden,
  // stop the default render loop outright — a hidden canvas repaints for
  // nobody, and browser rAF throttling still lets throttled frames burn
  // GPU. Holder/data state is untouched, so return is seamless: restore
  // the loop, refresh the one DOM surface we gated, render a frame.
  const syncVisibilitySuspension = () => {
    const hidden = document.hidden;
    viewer.useDefaultRenderLoop = !hidden;
    cockpitCloudEffects?.setSuspended?.(hidden);
    if (!hidden) {
      if (dataManager._panelRefreshPendingOnVisible) {
        dataManager._panelRefreshPendingOnVisible = false;
        dataManager._refreshTogglePanel();
      }
      governorRequestRender('visibility-restore');
    }
  };
  document.addEventListener('visibilitychange', syncVisibilitySuspension);
  defer(() =>
    document.removeEventListener('visibilitychange', syncVisibilitySuspension),
  );
  defer(() => {
    removeTrackingListener();
    releaseContinuousRender('tracked-entity');
  });
  // Apply the CURRENT state too — bootstrap can complete while the tab is
  // already hidden, and waiting for the next transition would leave the
  // loop burning behind a hidden tab. (perf wave 2 fix)
  syncVisibilitySuspension();

  window.__mapEngine = {
    viewer,
    styleManager,
    tileset,
    dataManager,
    sceneDirector,
    mapStackController,
    annotations,
    weatherEffects,
    cockpitCloudEffects,
    getRenderGovernorDiagnostics,
    requestRender: governorRequestRender,
  };
  const debug = window.__mapEngine;
  defer(() => {
    if (window.__mapEngine === debug) delete window.__mapEngine;
  });
  console.log('[Tools] Initializing voice commands');
  const voiceCommands = initRealtimeVoiceCommands({
    viewer,
    styleManager,
    dataManager,
    sceneDirector,
    annotations,
  });
  defer(() => {
    voiceCommands.stop({ removeUi: true });
    if (window.__gevVoiceCommands === voiceCommands)
      delete window.__gevVoiceCommands;
  });
  debug.voiceCommands = voiceCommands;

  // Route planner. Constructed here rather than in main.js so its teardown is
  // registered through the phase's own defer() and runs with the rest of the
  // tools stack on shutdown, instead of leaking listeners if main.js bails.
  console.log('[Tools] Initializing route planner');
  const routePlanner = createRoutePlanner({ viewer });
  defer(() => routePlanner.destroy());
  debug.routePlanner = routePlanner;

  // Wire up the map engine extensions (compass, fuel, elevation, i18n,
  // turn-by-turn, parking, speed limits, etc.) so they actually serve a
  // purpose instead of sitting unused.
  console.log('[Tools] Initializing map engine extensions');
  const extensions = initExtensions(viewer);
  defer(() => extensions.destroy?.());
  debug.extensions = extensions;

  // Command palette (Ctrl/Cmd-K) and the keyboard shortcuts that go with it.
  // Built last so it can see every registered data layer.
  console.log('[Tools] Initializing command palette');
  const commandPalette = createCommandPalette({ dataManager });
  defer(() => commandPalette.destroy());
  debug.commandPalette = commandPalette;

  console.log('[Tools] Tools initialization complete');
  // Initialize Google Maps-like features (search, place info, reverse geocode)
  const mapFeatures = initMapFeatures({ viewer });
  defer(() => mapFeatures.dispose?.());
  return { sceneDirector, annotations, voiceCommands, routePlanner, commandPalette };
}
