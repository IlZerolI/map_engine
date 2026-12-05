const Cesium = globalThis.Cesium;;

/** Create a flat 2D map viewer (Google Maps-like) in caller-owned containers. */
export function createApplicationViewer({ container, creditContainer }) {
  if (!container || !creditContainer)
    throw new TypeError('Viewer and credit containers are required');
  const viewer = new Cesium.Viewer(container, {
    timeline: false,
    animation: false,
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    fullscreenButton: false,
    vrButton: false,
    selectionIndicator: false,
    infoBox: false,
    baseLayer: false,
    sceneMode: Cesium.SceneMode.SCENE2D,
    creditContainer,
    // Measured on a 1440x900 viewport (AMD Radeon integrated, ANGLE/D3D11):
    // msaaSamples 2 cost 57 ms/frame (17.5 fps) while samples 1 with FXAA cost
    // 19 ms/frame (53 fps). The multisample resolve, not the scene, was the
    // dominant cost, and FXAA keeps edges clean at a fraction of the bandwidth.
    msaaSamples: 1,
    // preserveDrawingBuffer forces a full framebuffer copy on every presented
    // frame (a large, constant GPU cost). The voice viewport capture grabs its
    // pixels inside scene.postRender instead, so the copy is not needed.
    contextOptions: { webgl: { preserveDrawingBuffer: false } },
  });
  try {
    viewer.targetFrameRate = 60;
    viewer.scene.globe.show = true;
    viewer.scene.globe.enableLighting = false;
    if (viewer.scene.skyAtmosphere) {
      viewer.scene.skyAtmosphere.show = false;
    }
    viewer.scene.fog.enabled = false;
    // Cheap edge antialiasing on top of the single-sample target.
    viewer.scene.postProcessStages.fxaa.enabled = true;
    viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#05060b');
    viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#0b0e14');
    viewer.scene.globe.showGroundAtmosphere = false;
    // Default is 2: every tile that is off by more than 2px is refined. 4
    // renders the same imagery with far fewer tiles/requests, which is the
    // single biggest win for tile-load stalls while panning.
    viewer.scene.globe.maximumScreenSpaceError = 4;

    const containerEl = typeof container === 'string' ? document.getElementById(container) : container;
    if (containerEl) {
      containerEl.style.width = '100%';
      containerEl.style.height = '100%';
      containerEl.style.position = 'absolute';
      containerEl.style.top = '0';
      containerEl.style.left = '0';
    }
    viewer.resize();

    return viewer;
  } catch (error) {
    viewer.destroy();
    throw error;
  }
}
