import { getMotionMode, initMotionPreferences } from './motion-preferences.js?v=20261206-full-motion-default-1';

let cleanup = null;
let sceneModulePromise = null;
let requestId = 0;

function setCinematicBackground(mode) {
  const currentRequestId = ++requestId;
  cleanup?.();
  cleanup = null;
  if (mode === 'off') return;

  if (!sceneModulePromise) {
    sceneModulePromise = import('./cinematic-scene.bundle.js?v=20261203-background-polish-1')
      .catch(error => {
        sceneModulePromise = null;
        console.error('Could not load the cinematic background module.', error);
        return null;
      });
  }

  sceneModulePromise.then(module => {
    if (module && currentRequestId === requestId) {
      cleanup = module.initCinematicBackground(mode);
    }
  });
}

initMotionPreferences();
setCinematicBackground(getMotionMode());

window.addEventListener('motion-mode-change', event => {
  setCinematicBackground(event.detail?.mode ?? getMotionMode());
});
