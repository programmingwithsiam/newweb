/* =========================================================
   UI EFFECTS MODULE — Visual effects, animations, and interactions
   =========================================================
   Contains: particle background, header state, scroll reveal,
   typed text, tilt cards, parallax, and mobile menu.
   ========================================================= */

/* ---------- Ambient background dust (quiet, no connecting lines) ---------- */
export function initParticles() {
  const canvas = document.getElementById('particles');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let w = 0;
  let h = 0;
  let dpr = 1;
  let dots = [];
  let animationFrame = 0;
  let running = true;
  let visible = true;
  let lastFrame = 0;
  let mouseX = 0;
  let mouseY = 0;
  let targetMouseX = 0;
  let targetMouseY = 0;
  let scrollY = 0;
  let stage = document.querySelector('.cinematic-background');

  function resize() {
    w = window.innerWidth;
    h = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth < 760 ? 1.25 : 1.5);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const mode = document.documentElement.dataset.motion || 'balanced';
    const mobile = w < 760;
    const count = mobile
      ? (mode === 'full' ? 24 : 12)
      : (mode === 'full' ? 68 : 32);
    dots = Array.from({ length: count }, (_, index) => ({
      x: (Math.random() - 0.5) * w * 1.35,
      y: (Math.random() - 0.5) * h * 1.35,
      z: 0.25 + Math.random() * 0.75,
      size: 0.45 + Math.random() * (mobile ? 1.1 : 1.8),
      speed: 0.015 + Math.random() * (mode === 'full' ? 0.035 : 0.018),
      phase: Math.random() * Math.PI * 2,
      violet: index % 5 === 0
    }));
  }
  resize();
  window.addEventListener('resize', resize);

  function onPointerMove(event) {
    targetMouseX = (event.clientX / w - 0.5) * 2;
    targetMouseY = (event.clientY / h - 0.5) * 2;
  }

  function onScroll() {
    scrollY = window.scrollY || 0;
  }

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });

  document.addEventListener('visibilitychange', () => {
    visible = !document.hidden;
    if (visible && running) {
      cancelAnimationFrame(animationFrame);
      lastFrame = 0;
      animationFrame = requestAnimationFrame(draw);
    }
  });

  function draw() {
    if (!running || !visible) return;
    const mode = document.documentElement.dataset.motion || 'balanced';
    const frameInterval = mode === 'full' ? 16 : 32;
    const now = performance.now();
    if (now - lastFrame < frameInterval) {
      animationFrame = requestAnimationFrame(draw);
      return;
    }
    lastFrame = now;

    mouseX += (targetMouseX - mouseX) * (mode === 'full' ? 0.025 : 0.012);
    mouseY += (targetMouseY - mouseY) * (mode === 'full' ? 0.025 : 0.012);
    if (stage) {
      stage.style.setProperty('--cinematic-mx', `${mouseX.toFixed(3)}`);
      stage.style.setProperty('--cinematic-my', `${mouseY.toFixed(3)}`);
      stage.style.setProperty('--cinematic-scroll', `${Math.min(scrollY / 900, 1).toFixed(3)}`);
    }

    ctx.clearRect(0, 0, w, h);
    dots.forEach((p, index) => {
      p.y -= p.speed;
      p.phase += mode === 'full' ? 0.0025 : 0.001;
      if (p.y < -h * 0.7) p.y = h * 0.7;

      const depth = 0.55 + p.z * 0.65;
      const drift = Math.sin(p.phase + index) * (mode === 'full' ? 9 : 4) * p.z;
      const x = w * 0.5 + (p.x + drift - mouseX * 18 * p.z) * depth;
      const y = h * 0.5 + (p.y - mouseY * 12 * p.z - scrollY * 0.018 * p.z) * depth;
      if (x < -20 || x > w + 20 || y < -20 || y > h + 20) return;

      const radius = p.size * (0.65 + p.z * 1.15);
      ctx.beginPath();
      ctx.fillStyle = p.violet ? `rgba(167,139,250,${0.12 + p.z * 0.24})` : `rgba(214,231,255,${0.10 + p.z * 0.22})`;
      ctx.shadowBlur = mode === 'full' ? 8 * p.z : 3 * p.z;
      ctx.shadowColor = p.violet ? 'rgba(167,139,250,.45)' : 'rgba(120,190,255,.35)';
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.shadowBlur = 0;
    animationFrame = requestAnimationFrame(draw);
  }
  animationFrame = requestAnimationFrame(draw);

  return () => {
    running = false;
    cancelAnimationFrame(animationFrame);
    window.removeEventListener('resize', resize);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('scroll', onScroll);
    ctx.clearRect(0, 0, w, h);
  };
}

/* ---------- Single-page section navigation ---------- */
const portfolioPages = new Set(['home', 'about', 'projects', 'learn', 'community', 'contact']);

function normalizePage(page) {
  if (page === 'course') return 'learn';
  return portfolioPages.has(page) ? page : null;
}

let currentPortfolioPage = 'home';

function renderPortfolioPage(page, { scrollToSection = true } = {}) {
  currentPortfolioPage = page;

  document.querySelectorAll('section[data-page].page-hidden').forEach((section) => {
    section.classList.remove('page-hidden');
  });

  document.querySelectorAll('#nav a[data-page-link]').forEach((link) => {
    const isActive = link.dataset.pageLink === page;
    link.classList.toggle('is-current', isActive);
    if (isActive) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });

  if (scrollToSection) {
    const section = document.getElementById(page);
    if (section) requestAnimationFrame(() => section.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
}

export function activateSection(sectionId) {
  const route = String(sectionId || '').replace(/^#/, '');
  const target = normalizePage(route);
  if (!target) {
    const anchor = document.getElementById(route);
    const owningPage = normalizePage(anchor?.closest('section[data-page]')?.dataset.page);
    if (!anchor) return;
    if (owningPage && owningPage !== currentPortfolioPage) {
      renderPortfolioPage(owningPage, { scrollToSection: false });
    }
    requestAnimationFrame(() => anchor.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    return;
  }
  if (window.location.hash !== `#${target}`) {
    window.location.hash = target;
    return;
  }
  renderPortfolioPage(target);
}

function bindSingleSectionNavigation() {
  let initialized = false;
  const updatePage = () => {
    const route = decodeURIComponent(window.location.hash.slice(1));
    if (route.startsWith('project/')) {
      renderPortfolioPage('projects');
      initialized = true;
      return;
    }
    if (!route) {
      if (initialized) return;
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#home`);
      renderPortfolioPage('home');
      initialized = true;
      return;
    }

    const page = normalizePage(route);
    if (page) {
      renderPortfolioPage(page);
      initialized = true;
      return;
    }

    const anchor = document.getElementById(route);
    if (anchor) {
      const owningPage = normalizePage(anchor.closest('section[data-page]')?.dataset.page);
      if (owningPage) renderPortfolioPage(owningPage, { scrollToSection: false });
      requestAnimationFrame(() => anchor.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } else if (!initialized) {
      renderPortfolioPage('home');
    }
    initialized = true;
  };

  window.addEventListener('hashchange', updatePage);
  updatePage();
  bindNavActiveObserver();

  document.querySelectorAll('a[data-page-link]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      activateSection(link.dataset.pageLink);
      document.getElementById('nav')?.classList.remove('open');
    });
  });
}

function bindNavActiveObserver() {
  const navLinks = [...document.querySelectorAll('#nav a[href^="#"]')];
  const sections = navLinks
    .map(link => link.getAttribute('href')?.replace('#', ''))
    .filter(Boolean)
    .map(id => document.getElementById(id))
    .filter(Boolean);

  if (!sections.length) return;

  const observer = new IntersectionObserver((entries) => {
    const visible = entries
      .filter(entry => entry.isIntersecting)
      .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];

    if (!visible) return;

    const targetId = visible.target.id;
    navLinks.forEach(link => {
      const href = link.getAttribute('href');
      const isActive = href === `#${targetId}`;
      link.classList.toggle('is-current', isActive);
      if (isActive) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  }, {
    threshold: [0.2, 0.4, 0.7],
    rootMargin: '-10% 0px -45% 0px'
  });

  sections.forEach(section => observer.observe(section));
}

/* ---------- Header scroll state + smooth nav ---------- */
export function initHeader() {
  const header = document.getElementById('header');
  if (!header) return;
  window.addEventListener('scroll', () => {
    header.classList.toggle('scrolled', window.scrollY > 30);
  });

  document.querySelectorAll('#nav a').forEach(a => {
    a.addEventListener('click', () => {
      document.getElementById('nav')?.classList.remove('open');
    });
  });
  bindSingleSectionNavigation();
}

/* ---------- Mobile menu toggle ---------- */
export function initMobileMenu() {
  const btn = document.getElementById('menuBtn');
  const nav = document.getElementById('nav');
  btn?.addEventListener('click', () => nav?.classList.toggle('open'));
}

/* ---------- Typed hero text effect ---------- */
export function initTypedText() {
  const el = document.getElementById('typed-text');
  if (!el) return;
  const phrases = [
    'AI Engineer', 'Data Scientist', 'Python Developer',
    'ML Researcher', 'Computer Vision Enthusiast'
  ];
  let pIdx = 0, charIdx = 0, deleting = false;

  function tick() {
    const phrase = phrases[pIdx];
    if (!deleting) {
      el.textContent = phrase.slice(0, ++charIdx);
      if (charIdx === phrase.length) {
        deleting = true;
        setTimeout(tick, 1400);
        return;
      }
    } else {
      el.textContent = phrase.slice(0, --charIdx);
      if (charIdx === 0) {
        deleting = false;
        pIdx = (pIdx + 1) % phrases.length;
      }
    }
    setTimeout(tick, deleting ? 45 : 85);
  }
  tick();
}

/* ---------- Scroll reveal animation ---------- */
export function initRevealOnScroll() {
  const mode = document.documentElement.dataset.motion || 'balanced';
  if (mode === 'off' || mode === 'reduced') {
    document.querySelectorAll('.reveal, .cinematic-item').forEach(item => item.classList.add('in'));
    return;
  }

  const items = document.querySelectorAll('.reveal');
  const obs = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        e.target.classList.add('in');
        obs.unobserve(e.target);
      }
    });
  }, { threshold: 0.15 });
  items.forEach(i => obs.observe(i));
}

/* ---------- 3D tilt on cards with mouse move ---------- */
export function initTiltCards() {
  const cards = document.querySelectorAll('.tilt-card');
  const canTilt = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (!canTilt) return;

  const maxTilt = 7;

  cards.forEach(card => {
    if (card.dataset.tiltInitialized === 'true') return;
    card.dataset.tiltInitialized = 'true';

    card.addEventListener('pointermove', (e) => {
      if (document.documentElement.dataset.motion !== 'full') return;
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const rotX = ((y / rect.height) * 2 - 1) * -maxTilt;
      const rotY = ((x / rect.width) * 2 - 1) * maxTilt;
      card.classList.add('is-tilting');
      card.style.setProperty('--pointer-x', `${(x / rect.width) * 100}%`);
      card.style.setProperty('--pointer-y', `${(y / rect.height) * 100}%`);
      card.style.transform = `perspective(900px) rotateX(${rotX}deg) rotateY(${rotY}deg) translateY(-4px)`;
    });
    card.addEventListener('pointerleave', () => {
      card.classList.remove('is-tilting');
      card.style.transform = '';
      card.style.setProperty('--pointer-x', '50%');
      card.style.setProperty('--pointer-y', '50%');
    });
  });
}

/* ---------- Hero 3D parallax (mouse-follow) ---------- */
export function initHero3dParallax() {
  if (document.documentElement.dataset.heroParallaxInitialized === 'true') return;
  document.documentElement.dataset.heroParallaxInitialized = 'true';
  document.addEventListener('mousemove', (e) => {
    if (document.documentElement.dataset.motion !== 'full') return;
    const stage = document.getElementById('hero3d');
    if (!stage) return;
    const x = (e.clientX / window.innerWidth - 0.5) * 14;
    const y = (e.clientY / window.innerHeight - 0.5) * 14;
    stage.style.transform = `rotateY(${x}deg) rotateX(${-y}deg)`;
  });
}

/* ---------- Skill bars (static, no animation needed) ---------- */
export function initSkillBars() {
  // Skill tags are static; no animation needed
  // See .skill-tag in style.css for styling
}
