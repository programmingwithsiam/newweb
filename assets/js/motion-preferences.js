const STORAGE_KEY = 'codewithsiam-motion-preference';

const MODES = ['full', 'balanced', 'reduced', 'off'];

function getStoredMode() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getMotionMode() {
  const stored = getStoredMode();
  if (MODES.includes(stored)) return stored;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'balanced';
}

export function applyMotionMode(mode, { persist = true } = {}) {
  const safeMode = MODES.includes(mode) ? mode : 'balanced';
  document.documentElement.dataset.motion = safeMode;
  document.documentElement.classList.remove('motion-full', 'motion-balanced', 'motion-reduced', 'motion-off');
  document.documentElement.classList.add(`motion-${safeMode}`);

  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, safeMode);
    } catch {
      // Motion preferences still work for the current visit.
    }
  }

  document.querySelectorAll('.reveal, .cinematic-item').forEach((element) => {
    if (safeMode === 'off' || safeMode === 'reduced') {
      element.classList.add('in');
    }
  });

  window.dispatchEvent(new CustomEvent('motion-mode-change', { detail: { mode: safeMode } }));
  return safeMode;
}

export function initMotionPreferences() {
  applyMotionMode(getMotionMode(), { persist: false });

  const existing = document.querySelector('.motion-preference');
  if (existing) return;

  const root = document.createElement('div');
  root.className = 'motion-preference';
  root.innerHTML = `
    <button type="button" class="motion-preference-toggle" aria-haspopup="dialog" aria-expanded="false" aria-controls="motionPreferencePanel">
      <i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i>
      <span>Motion</span>
    </button>
    <div class="motion-preference-panel" id="motionPreferencePanel" role="dialog" aria-label="Animation preference" hidden>
      <div class="motion-preference-head">
        <div>
          <strong>Motion experience</strong>
          <small>Choose how the page moves</small>
        </div>
        <button type="button" class="motion-preference-close" aria-label="Close motion settings">&times;</button>
      </div>
      <div class="motion-options" role="radiogroup" aria-label="Motion intensity">
        <button type="button" role="radio" data-motion-mode="full"><span>Full Motion</span><small>Cinematic effects</small></button>
        <button type="button" role="radio" data-motion-mode="balanced"><span>Balanced</span><small>Important reveals only</small></button>
        <button type="button" role="radio" data-motion-mode="reduced"><span>Reduced</span><small>Fast, minimal movement</small></button>
        <button type="button" role="radio" data-motion-mode="off"><span>Motion Off</span><small>No non-essential motion</small></button>
      </div>
    </div>
  `;
  document.body.appendChild(root);

  const toggle = root.querySelector('.motion-preference-toggle');
  const panel = root.querySelector('.motion-preference-panel');
  const close = root.querySelector('.motion-preference-close');
  const options = [...root.querySelectorAll('[data-motion-mode]')];

  function syncSelection() {
    const mode = getMotionMode();
    options.forEach((option) => {
      const selected = option.dataset.motionMode === mode;
      option.setAttribute('aria-checked', String(selected));
      option.classList.toggle('is-selected', selected);
    });
  }

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }

  toggle.addEventListener('click', () => setOpen(panel.hidden));
  close.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false);
  });
  document.addEventListener('pointerdown', (event) => {
    if (!root.contains(event.target)) setOpen(false);
  });

  options.forEach((option) => {
    option.addEventListener('click', () => {
      applyMotionMode(option.dataset.motionMode);
      syncSelection();
      setOpen(false);
      toggle.focus();
    });
  });

  syncSelection();
}
