import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  LABEL_MODES,
  LABEL_MODE_META,
  LABEL_STORAGE_KEY,
  normalizeLabelMode,
  readLabelMode,
  writeLabelMode,
  labelPolicy,
  allowsUnpinnedLabels,
} from '../js/ui/labelModes.js';

import { createCameraCoordinator, destinationHeight } from '../js/core/cameraCoordinator.js';

const memoryStorage = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
};

const fakeCamera = () => {
  const calls = { flyTo: [], setView: [], cancelFlight: 0 };
  return {
    calls,
    flyTo(options) {
      calls.flyTo.push(options);
      return 'flight';
    },
    setView(options) {
      calls.setView.push(options);
    },
    cancelFlight() {
      calls.cancelFlight += 1;
    },
  };
};

const globeDestination = { x: 0, y: 0, z: 18_000_000 };
const streetDestination = { x: 0, y: 0, z: 600 };

describe('label modes', () => {
  test('exposes exactly the four documented modes', () => {
    assert.deepEqual([...LABEL_MODES], ['auto', 'expanded', 'onDemand', 'selected']);
    for (const mode of LABEL_MODES) {
      assert.ok(LABEL_MODE_META[mode].label);
      assert.ok(LABEL_MODE_META[mode].hint);
    }
  });

  test('unknown or missing values fall back to automatic', () => {
    assert.equal(normalizeLabelMode('nope'), 'auto');
    assert.equal(normalizeLabelMode(undefined), 'auto');
    assert.equal(normalizeLabelMode('selected'), 'selected');
  });

  test('the mode round-trips through storage under one key', () => {
    const storage = memoryStorage();
    assert.equal(readLabelMode(storage), 'auto');
    writeLabelMode(storage, 'expanded');
    assert.equal(storage.getItem(LABEL_STORAGE_KEY), 'expanded');
    assert.equal(readLabelMode(storage), 'expanded');
    writeLabelMode(storage, 'bogus');
    assert.equal(readLabelMode(storage), 'auto');
  });

  test('a broken storage implementation never throws', () => {
    const hostile = {
      getItem() {
        throw new Error('denied');
      },
      setItem() {
        throw new Error('denied');
      },
    };
    assert.equal(readLabelMode(hostile), 'auto');
    assert.doesNotThrow(() => writeLabelMode(hostile, 'selected'));
  });

  test('expanded shows more labels than automatic', () => {
    assert.ok(labelPolicy('expanded').unpinnedBudget > labelPolicy('auto').unpinnedBudget);
    assert.ok(labelPolicy('expanded').candidates.length > labelPolicy('auto').candidates.length);
  });

  test('on-demand allows only a handful of ordinary labels', () => {
    const policy = labelPolicy('onDemand');
    assert.ok(policy.unpinnedBudget > 0, 'others may appear when there is space');
    assert.ok(policy.unpinnedBudget < labelPolicy('auto').unpinnedBudget);
    assert.ok(allowsUnpinnedLabels('onDemand'));
  });

  test('selected-only shows no ordinary labels at all', () => {
    const policy = labelPolicy('selected');
    assert.equal(policy.unpinnedBudget, 0);
    assert.equal(allowsUnpinnedLabels('selected'), false);
  });

  test('pinned labels do not consume the ordinary budget', () => {
    assert.equal(labelPolicy('selected', { pinned: 2 }).budget, 2);
    assert.equal(labelPolicy('onDemand', { pinned: 3 }).budget, 7);
    // Negative/garbage counts cannot open the budget.
    assert.equal(labelPolicy('selected', { pinned: -5 }).budget, 0);
  });
});

describe('camera coordinator', () => {
  test('destinationHeight reads a globe destination', () => {
    assert.equal(destinationHeight(globeDestination), 18_000_000);
    assert.equal(destinationHeight(null), null);
  });

  test('a coordinated flight supersedes the previous one', () => {
    const camera = fakeCamera();
    const coordinator = createCameraCoordinator({ camera });
    coordinator.flyTo({ destination: streetDestination });
    assert.equal(camera.calls.flyTo.length, 1);
    assert.equal(camera.calls.cancelFlight, 1);

    coordinator.flyTo({ destination: { x: 1, y: 0, z: 800 } });
    assert.equal(camera.calls.flyTo.length, 2);
    assert.equal(camera.calls.cancelFlight, 2);
    assert.equal(coordinator.token, 2);
  });

  test('a superseded flight never runs its completion callback', () => {
    const camera = fakeCamera();
    const coordinator = createCameraCoordinator({ camera });
    let firstCompleted = 0;
    coordinator.flyTo({ destination: streetDestination, complete: () => { firstCompleted += 1; } });
    const firstPayload = camera.calls.flyTo[0];

    coordinator.flyTo({ destination: { x: 1, y: 0, z: 900 } });
    firstPayload.complete();
    assert.equal(firstCompleted, 0, 'stale completion must be dropped');

    camera.calls.flyTo[1].complete();
    assert.equal(firstCompleted, 0);
  });

  test('the current flight still completes', () => {
    const camera = fakeCamera();
    const coordinator = createCameraCoordinator({ camera });
    let done = 0;
    coordinator.flyTo({ destination: streetDestination, complete: () => { done += 1; } });
    camera.calls.flyTo[0].complete();
    assert.equal(done, 1);
  });

  test('setView marks a navigation and reaches the camera', () => {
    const camera = fakeCamera();
    const coordinator = createCameraCoordinator({ camera });
    coordinator.setView({ destination: streetDestination }, { source: 'test' });
    assert.equal(camera.calls.setView.length, 1);
    assert.equal(coordinator.hasNavigated, true);
  });

  test('the boot-to-globe animation cannot override a navigation', () => {
    const camera = fakeCamera();
    let clock = 1000;
    const coordinator = createCameraCoordinator({ camera }, { now: () => clock });
    coordinator.installGuard();

    coordinator.setView({ destination: streetDestination }, { source: 'test' });
    const raw = camera.flyTo;
    // A late startup animation (the app's own boot camera) tries to take over.
    raw({ destination: globeDestination, duration: 2.8 });
    assert.equal(camera.calls.flyTo.length, 0, 'boot flight was dropped');
    assert.equal(coordinator.blockedStartupFlights, 1);

    // Ordinary flights are untouched.
    raw({ destination: streetDestination });
    assert.equal(camera.calls.flyTo.length, 1);
    clock += 60_000;
  });

  test('the guard stops blocking once startup is over', () => {
    const camera = fakeCamera();
    let clock = 0;
    const coordinator = createCameraCoordinator({ camera }, { now: () => clock });
    coordinator.installGuard();
    coordinator.setView({ destination: streetDestination }, {});
    clock = 30_000;
    camera.flyTo({ destination: globeDestination });
    assert.equal(camera.calls.flyTo.length, 1, 'a later explicit globe flight is a real request');
    assert.equal(coordinator.blockedStartupFlights, 0);
  });

  test('the guard lets the globe animation through when nobody navigated yet', () => {
    const camera = fakeCamera();
    const coordinator = createCameraCoordinator({ camera });
    coordinator.installGuard();
    camera.flyTo({ destination: globeDestination });
    assert.equal(camera.calls.flyTo.length, 1);
    assert.equal(coordinator.blockedStartupFlights, 0);
  });

  test('coordinated flights bypass the boot guard', () => {
    const camera = fakeCamera();
    const coordinator = createCameraCoordinator({ camera });
    coordinator.installGuard();
    coordinator.setView({ destination: streetDestination }, {});
    coordinator.flyTo({ destination: globeDestination }, { source: 'reset-button' });
    assert.equal(camera.calls.flyTo.length, 1, 'an explicit reset may still fly to the globe');
    assert.equal(coordinator.blockedStartupFlights, 0);
  });

  test('user interaction counts as a navigation', () => {
    const camera = fakeCamera();
    const coordinator = createCameraCoordinator({ camera });
    coordinator.markUserInteraction();
    assert.equal(coordinator.hasNavigated, true);
    assert.equal(coordinator.userInteractions, 1);
    assert.equal(camera.calls.cancelFlight, 1);
  });

  test('stats are readable for diagnostics', () => {
    const camera = fakeCamera();
    const coordinator = createCameraCoordinator({ camera }, { now: () => 5000 });
    coordinator.markNavigated();
    const stats = coordinator.stats();
    assert.equal(stats.hasNavigated, true);
    assert.equal(stats.token, 1);
    assert.equal(stats.sinceNavigationMs, 0);
  });
});
