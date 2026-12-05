import { initFirstRunExperience } from '../startup/firstRunExperience.js';
import { initKeySetup } from '../startup/keySetup.js';

/** Reveal welcome controls only after restoration and the loading transition. */
export function startStandaloneChrome({
  loadingScreen,
  styleManager,
  dataManager,
  signal,
}) {
  console.log('[StartupChrome] Starting...');
  let disposed = false;
  let firstRun;
  let revealTimer;
  let resolveDelay;
  const minimumDelay = new Promise((resolve) => {
    resolveDelay = resolve;
  });
  const delayTimer = setTimeout(resolveDelay, 1000);
  const revealFirstRun = () => {
    console.log('[StartupChrome] revealFirstRun called');
    if (disposed || signal.aborted || firstRun) return;
    firstRun = initFirstRunExperience({ styleManager, dataManager });
    clearTimeout(revealTimer);
    loadingScreen.removeEventListener('transitionend', revealFirstRun);
  };
  const chromePromise = Promise.all([styleManager.initialRestorePromise, minimumDelay])
    .catch(() => {
      console.log('[StartupChrome] Promise.all rejected');
    })
    .then(() => {
      console.log('[StartupChrome] Promise.all resolved, hiding loading screen');
      if (disposed || signal.aborted) return;
      loadingScreen.classList.add('hidden');
      loadingScreen.style.display = 'none';
      loadingScreen.addEventListener('transitionend', revealFirstRun, {
        once: true,
      });
      revealTimer = setTimeout(revealFirstRun, 900);
    });
  
  const chromeTimeout = new Promise((resolve) =>
    setTimeout(() => {
      console.warn('[StartupChrome] Timeout: forcing loading screen hidden');
      if (disposed || signal.aborted) return;
      loadingScreen.classList.add('hidden');
      loadingScreen.style.display = 'none';
      resolve();
    }, 8000)
  );
  
  Promise.race([chromePromise, chromeTimeout]).catch(() => {
    console.warn('[StartupChrome] Race failed');
  });
  const keySetup = initKeySetup({ signal });
  // Own the pending initializer too; it must not reveal a dialog after abort.
  void keySetup.catch(() =>
    console.error('Provider settings initialization failed'),
  );
  return async () => {
    disposed = true;
    clearTimeout(delayTimer);
    clearTimeout(revealTimer);
    resolveDelay();
    loadingScreen.removeEventListener('transitionend', revealFirstRun);
    firstRun?.destroy();
    (await keySetup.catch(() => null))?.destroy();
  };
}
