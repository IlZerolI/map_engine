const Cesium = globalThis.Cesium;;
import { createApplicationViewer } from '../app/viewer.js';
import { registerDataCredits } from '../data/dataCredits.js';
import { configureCreditKeyboardAccess } from '../ui/creditKeyboard.js';
import { MapStackController } from '../ui/mapStackController.js';
import { loadPhotorealisticTileset } from '../startup/mapStartup.js';
import { initLogoGaze } from '../ui/logoGaze.js';
import { uninstallRenderGovernor } from '../core/renderGovernor.js';
import { describeError } from './errors.js';

/** Construct the standalone globe using the caller's local configuration. */
export async function createStandaloneScene({
  googleApiKey,
  cesiumToken,
  loaderStatus,
  signal,
  defer,
}) {
  defer(initLogoGaze());

  loaderStatus.textContent = 'Configuring viewer...';
  const creditContainer = document.createElement('div');
  creditContainer.id = 'cesium-credits';
  document.body.appendChild(creditContainer);
  defer(() => creditContainer.remove());
  const viewer = createApplicationViewer({
    container: 'cesiumContainer',
    creditContainer,
  });
  globalThis.__cesiumViewer = viewer;
  defer(() => {
    uninstallRenderGovernor(viewer);
    if (!viewer.isDestroyed()) viewer.destroy();
  });
  registerDataCredits(viewer);
  configureCreditKeyboardAccess(document);
  // Owner directive 2026-09: strip the Cesium/ion logo chip from the credit
  // line — CesiumJS's MIT license requires copyright notice, which
  // DATA_SOURCES.md + dataCredits.js carry, not an on-screen badge. The
  // Google 3D Tiles logo stays: Google's ToS requires it while their tiles
  // are displayed, and it only appears when a Google route actually loaded.
  // The badge's DOM materializes on the first rendered frame, so attempt it
  // immediately and then keep retrying per frame until it lands.
  const removeCesiumLogoCredit = () => {
    try {
      const creditDisplay = viewer.scene.frameState.creditDisplay;
      const el = creditDisplay?._cesiumCredit?._element
        || creditContainer.querySelector('.cesium-credit-logoContainer a[href*="cesium.com"]');
      el?.parentElement?.remove();
      return !!el;
    } catch {
      return true; // a Cesium build without these internals — stop retrying
    }
  };
  if (!removeCesiumLogoCredit()) {
    let attempts = 0;
    const onPostRender = () => {
      attempts += 1;
      if (removeCesiumLogoCredit() || attempts > 30) {
        viewer.scene.postRender.removeEventListener(onPostRender);
      }
    };
    viewer.scene.postRender.addEventListener(onPostRender);
    defer(() => viewer.scene.postRender.removeEventListener(onPostRender));
  }
  loaderStatus.textContent =
    googleApiKey || cesiumToken
      ? 'Loading Google 3D Tiles...'
      : 'Loading the keyless globe...';
  const photoreal = await loadPhotorealisticTileset(Cesium, {
    googleApiKey,
    cesiumToken,
  });
  const tileset = photoreal.tileset;
  defer(() => {
    if (tileset && !tileset.isDestroyed()) {
      if (!viewer.scene.primitives.remove(tileset)) tileset.destroy();
    }
  });
  signal.throwIfAborted();
  if (tileset) {
    viewer.scene.primitives.add(tileset);
    viewer.scene.globe.show = false;
    console.info(`[Init] Google 3D Tiles loaded via ${photoreal.route}.`);
  } else {
    if (photoreal.errors.length) {
      const tileError = photoreal.errors.at(-1);
      console.warn(
        '[Init] Google 3D Tiles unavailable, using the keyless globe:',
        tileError,
      );
      const tileErrorDetail = describeError(tileError);
      loaderStatus.textContent = `Google 3D Tiles unavailable (${tileErrorDetail}). Loading the keyless globe...`;
    }
    viewer.scene.globe.show = true;
  }

  loaderStatus.textContent = 'Initializing systems...';

  const mapStackController = new MapStackController(viewer, {
    googleTileset: tileset,
    cesiumToken,
    initialStack: tileset ? 'photoreal' : 'esri-imagery',
    onChange: (state) => {
      window.dispatchEvent(
        new CustomEvent('gev:map-stack-changed', { detail: state }),
      );
    },
    onError: (message) => console.warn('[MapStack]', message),
  });
  defer(() => mapStackController.destroy());
  console.log('[Scene] Setting initial stack: esri-imagery');

  // Cesium's globe baseColor is the colour of the SPHERE, and scene.backgroundColor
  // is what shows outside it. Neither is a CSS surface, so minimal.css cannot
  // reach them: in dark mode the globe rendered with a white sphere poking through
  // wherever imagery tiles had not loaded yet, which is most of the first minute.
  // Both follow the resolved scheme, and are re-applied if the user flips it.
  const applySchemeColors = () => {
    const dark = document.documentElement.getAttribute('data-scheme') === 'dark'
      || (!document.documentElement.getAttribute('data-scheme')
          && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
    const sphere = dark
      ? Cesium.Color.fromCssColorString('#12161f')
      : Cesium.Color.fromCssColorString('#f4f4f2');
    const backdrop = dark
      ? Cesium.Color.fromCssColorString('#05070c')
      : Cesium.Color.fromCssColorString('#ffffff');
    viewer.scene.globe.baseColor = sphere;
    viewer.scene.backgroundColor = backdrop;
    viewer.scene.requestRender();
  };
  applySchemeColors();
  defer(() => {
    window.removeEventListener('mapengine:scheme-changed', applySchemeColors);
  });
  window.addEventListener('mapengine:scheme-changed', applySchemeColors);

  const stackPromise = mapStackController.setStack('esri-imagery', {
    silent: true,
  });
  const stackTimeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('MapStack.setStack timeout after 20s')), 20000)
  );
  await Promise.race([stackPromise, stackTimeout]);
  console.log('[Scene] Stack set complete');
  console.log('[Scene] Active stack:', mapStackController.getActiveId());
  console.log('[Scene] Globe show:', viewer.scene.globe.show);
  console.log('[Scene] Globe baseColor:', viewer.scene.globe.baseColor?.toCssColorString?.() || 'default');
  console.log('[Scene] Scene mode:', viewer.scene.mode);
  console.log('[Scene] Camera position:', viewer.camera.position?.toArray?.() || 'unknown');
  console.log('[Scene] Container size:', viewer.container.clientWidth, 'x', viewer.container.clientHeight);
  console.log('[Scene] Canvas size:', viewer.scene.canvas.clientWidth, 'x', viewer.scene.canvas.clientHeight);
  
  viewer.scene.requestRender();
  viewer.resize();
  
  setTimeout(() => {
    viewer.resize();
    console.log('[Scene] Delayed resize done');
  }, 100);
  
  const resizeObserver = new ResizeObserver(() => {
    viewer.resize();
  });
  resizeObserver.observe(viewer.scene.canvas);
  
  const handleResize = () => {
    viewer.resize();
  };
  window.addEventListener('resize', handleResize);
  defer(() => window.removeEventListener('resize', handleResize));
  
  setTimeout(() => {
    console.log('[Scene] 2s later - globe.show:', viewer.scene.globe.show);
    console.log('[Scene] 2s later - imagery layers:', viewer.imageryLayers.length);
    console.log('[Scene] 2s later - camera altitude:', viewer.camera.positionCartographic?.height || 'unknown');
    console.log('[Scene] 2s later - canvas size:', viewer.scene.canvas.clientWidth, 'x', viewer.scene.canvas.clientHeight);
    console.log('[Scene] 2s later - container size:', viewer.container.clientWidth, 'x', viewer.container.clientHeight);
  }, 2000);

  setTimeout(() => {
    viewer.resize();
    console.log('[Scene] Final resize - canvas size:', viewer.scene.canvas.clientWidth, 'x', viewer.scene.canvas.clientHeight);
  }, 500);

  signal.throwIfAborted();
  return { viewer, tileset, mapStackController };
}
