/**
 * Scene/preset director for the map engine.
 *
 * Focused on:
 * - Camera fly-to presets with smooth easing
 * - Visual snapshot capture/restore
 * - Shot playback with holds and cancellation
 *
 * Not tied to Cesium; works with the 2D canvas camera API.
 */

const STORAGE_KEY = 'map_engine:sceneProject:v1';
const PROJECT_VERSION = 1;
const DEFAULT_DURATION_SEC = 2.2;
const DEFAULT_HOLD_SEC = 0.6;

function uid(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

export class SceneDirector {
  constructor({ camera, getCameraState, applyVisualState, onStateChange }) {
    this._destroyed = false;
    this._running = false;
    this._runToken = null;
    this._runAbort = null;
    this._loadGeneration = 0;
    this.camera = camera;
    this.getCameraState = getCameraState;
    this.applyVisualState = applyVisualState;
    this.onStateChange = onStateChange;

    this._project = this._loadProject();
    this._selectedSceneId = this._project.scenes[0]?.id || null;
    this._selectedShotId = this._project.scenes[0]?.shots[0]?.id || null;
  }

  _loadProject() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultProject();
      return normalizeProject(JSON.parse(raw));
    } catch {
      return createDefaultProject();
    }
  }

  _saveProject() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this._project));
    } catch (e) {
      console.warn('[Scenes] Could not persist project (storage unavailable):', e);
    }
  }

  get running() { return this._running; }

  listScenes() {
    return this._project.scenes.map((scene) => ({
      id: scene.id,
      title: scene.title,
      shots: scene.shots.length,
    }));
  }

  findSceneByQuery(query) {
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) return null;
    const scene = this._project.scenes.find((item) => item.id === query)
      || this._project.scenes.find((item) => item.title.toLowerCase() === q)
      || this._project.scenes.find((item) => item.title.toLowerCase().includes(q));
    return scene ? { id: scene.id, title: scene.title, shots: scene.shots.length } : null;
  }

  captureShot() {
    const scene = this._getSelectedScene();
    if (!scene) return null;
    const cameraState = this.getCameraState?.();
    if (!cameraState) return null;
    const shot = {
      id: uid('shot'),
      title: `Shot ${scene.shots.length + 1}`,
      durationSec: DEFAULT_DURATION_SEC,
      holdSec: DEFAULT_HOLD_SEC,
      camera: deepClone(cameraState),
      visual: this._captureVisualState(),
      layers: this._captureLayerStates(),
    };
    scene.shots.push(shot);
    this._selectedShotId = shot.id;
    this._saveProject();
    this._renderSceneSelect?.();
    this._renderShotList?.();
    return shot;
  }

  async loadShot(sceneId, shotId, { flyDuration = DEFAULT_DURATION_SEC } = {}) {
    if (this._destroyed) return { started: false, reason: 'destroyed' };
    if (this._running) return { started: false, reason: 'already-running' };
    const { scene, shot } = this._getShot(sceneId, shotId);
    if (!scene || !shot) return { started: false, reason: 'not-found' };

    this._loadAbort?.abort();
    const controller = new AbortController();
    this._loadAbort = controller;
    const token = this._loadToken(++this._loadGeneration, controller.signal);

    this._selectedSceneId = scene.id;
    this._selectedShotId = shot.id;
    this._renderSceneSelect?.();
    this._renderShotList?.();

    await this.applyVisualState?.(shot.visual || {}, { isCurrent: () => !token.cancelled });
    if (token.cancelled) return { started: false, reason: 'cancelled' };
    await this._applyLayerStates(shot.layers || {}, token);
    if (token.cancelled) return { started: false, reason: 'cancelled' };
    await this._flyCamera(shot.camera, flyDuration, token);
    if (token.cancelled) return { started: false, reason: 'cancelled' };

    if (this._loadAbort === controller) this._loadAbort = null;
    return { started: true };
  }

  async startScene(sceneId, { single = false } = {}) {
    if (this._destroyed || this._running) return { started: false };
    const queue = this._buildPlaybackQueue(sceneId || this._selectedSceneId || this._project.scenes[0]?.id, { single });
    if (!queue.length) return { started: false, reason: 'no-shots' };

    this._loadAbort?.abort();
    this._loadAbort = null;
    this._loadGeneration++;
    this._running = true;
    this._runAbort = new AbortController();
    this._runToken = { cancelled: false, signal: this._runAbort.signal };
    const token = this._runToken;
    this.onStateChange?.('running');

    try {
      for (let idx = 0; idx < queue.length; idx++) {
        if (token.cancelled) break;
        const { scene, shot } = queue[idx];
        this._selectedSceneId = scene.id;
        this._selectedShotId = shot.id;
        this._renderSceneSelect?.();
        this._renderShotList?.();

        await this.applyVisualState?.(shot.visual || {}, { isCurrent: () => !token.cancelled });
        if (token.cancelled) break;
        await this._applyLayerStates(shot.layers || {}, token);
        if (token.cancelled) break;
        await this._flyCamera(shot.camera, shot.durationSec || DEFAULT_DURATION_SEC, token);
        if (token.cancelled) break;
        await this._sleep((shot.holdSec || 0) * 1000, token);
        if (token.cancelled) break;
      }
      return { started: true, finished: !token.cancelled };
    } catch (error) {
      return { started: true, finished: false, error };
    } finally {
      this._finishRun();
    }
  }

  stopScene() {
    if (!this._running || !this._runToken) return;
    this._runToken.cancelled = true;
    this._runAbort?.abort();
    this._finishRun();
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this.stopScene();
    this._loadAbort?.abort();
    this.camera = null;
    this.getCameraState = null;
    this.applyVisualState = null;
    this.onStateChange = null;
  }

  _finishRun() {
    this._runAbort = null;
    this._runToken = null;
    this._running = false;
    this.onStateChange?.('idle');
  }

  async _flyCamera(cameraState, durationSec, token) {
    if (!this.camera || !cameraState || token.cancelled) return;
    const duration = Math.max(0.2, Number(durationSec) || DEFAULT_DURATION_SEC);
    const target = {
      center: new (globalThis.LatLng || class LatLng { constructor(lat, lng) { this.lat = lat; this.lng = lng; } })(cameraState.center?.lat || cameraState.lat, cameraState.center?.lng || cameraState.lng),
      zoom: typeof cameraState.zoom === 'number' ? cameraState.zoom : this.camera.zoom,
    };
    await this.camera.flyTo(target, duration);
  }

  _applyLayerStates(targetStates, token) {
    if (!this.onStateChange || typeof this.onStateChange.setLayerEnabled !== 'function') return Promise.resolve();
    const promises = [];
    for (const [id, entry] of Object.entries(targetStates)) {
      if (token?.cancelled) break;
      promises.push(this.onStateChange.setLayerEnabled(id, !!entry.enabled));
    }
    return Promise.allSettled(promises).then(() => undefined);
  }

  _captureVisualState() {
    return {};
  }

  _captureLayerStates() {
    if (!this.onStateChange || typeof this.onStateChange.getLayerStates !== 'function') return {};
    return this.onStateChange.getLayerStates?.() || {};
  }

  _getSelectedScene() {
    return this._project.scenes.find((scene) => scene.id === this._selectedSceneId) || null;
  }

  _getShot(sceneId, shotId) {
    const scene = this._project.scenes.find((item) => item.id === sceneId);
    const shot = scene?.shots.find((item) => item.shotId === shotId);
    return { scene, shot };
  }

  _buildPlaybackQueue(startSceneId, { single = false } = {}) {
    if (!this._project.scenes.length) return [];
    const startIdx = Math.max(0, this._project.scenes.findIndex((scene) => scene.id === startSceneId));
    const ordered = single
      ? this._project.scenes.slice(startIdx, startIdx + 1)
      : [...this._project.scenes.slice(startIdx), ...this._project.scenes.slice(0, startIdx)];
    const queue = [];
    for (const scene of ordered) {
      for (const shot of scene.shots) {
        queue.push({ scene, shot });
      }
    }
    return queue;
  }

  _loadToken(generation, signal = undefined) {
    const director = this;
    return {
      signal,
      get cancelled() { return director._loadGeneration !== generation; },
    };
  }

  async _sleep(ms, token) {
    if (ms <= 0 || token?.cancelled) return;
    const endAt = Date.now() + ms;
    while (Date.now() < endAt) {
      if (token?.cancelled) return;
      await new Promise((resolve) => setTimeout(resolve, 70));
    }
  }
}

function createDefaultProject() {
  return {
    version: PROJECT_VERSION,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    scenes: [],
  };
}

function normalizeProject(rawProject) {
  if (!rawProject || typeof rawProject !== 'object') return createDefaultProject();
  const scenes = Array.isArray(rawProject.scenes) ? rawProject.scenes : [];
  return {
    version: PROJECT_VERSION,
    createdAt: rawProject.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    scenes: scenes.filter((scene) => scene && (scene.shots?.length || scene.title)),
  };
}
