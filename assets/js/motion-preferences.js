const MOTION_MODE = 'full';

export function getMotionMode() {
  return MOTION_MODE;
}

export function applyMotionMode() {
  const root = document.documentElement;
  root.dataset.motion = MOTION_MODE;
  root.classList.remove('motion-full', 'motion-balanced', 'motion-reduced', 'motion-off');
  root.classList.add('motion-full');

  window.dispatchEvent(new CustomEvent('motion-mode-change', { detail: { mode: MOTION_MODE } }));
  return MOTION_MODE;
}

export function initMotionPreferences() {
  applyMotionMode();
}
