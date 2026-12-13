/* =========================================================
   SIAM.DEV — PREMIUM AI PORTFOLIO — MAIN SCRIPT
   =========================================================
   NOTE: Real authentication now lives in auth.js / auth-app.js
   (Firebase Authentication). This file now orchestrates modular
   components for better code organization.
   
   Modules imported:
   - ui-effects.js - Visual effects (particles, header, animations)
   - animations.js - Timed animations (stat counters, etc.)
   - page-renderers.js - Page rendering (courses, live hub, chat)
   ========================================================= */

// Import all modules
import { initHeader, initTypedText, initRevealOnScroll, initTiltCards, initMobileMenu, initSkillBars, initHero3dParallax, activateSection } from './ui-effects.js?v=20261206-project-reveal-1';
import { initStatCounters } from './animations.js';
import { initCourseDeck, initLiveNotification, initLiveHub, setCurrentSignedInUid, loadCourses, syncCourseRoute, getCurrentCourse, getCourseProgress, getCourseRoute, pushCourseRoute, getCourseStateLabel, getCourseCardMeta, renderPublicCoursePreview, renderPublishedCourseCatalog, renderLanguageExplorer, bindCourseFilters, renderUpcomingCourses, updateHeroMetrics, updateProgressBar, showCourseCatalogError } from './page-renderers.js?v=20261213-smart-content-loading-1';
import { getLessonVideoSource } from './courses-db.js?v=20261213-smart-content-loading-1';
import { initMotionPreferences, getMotionMode } from './motion-preferences.js?v=20261206-full-motion-default-1';

/* =========================================================
   MAIN SITE EFFECTS ORCHESTRATOR
   ========================================================= */
let siteEffectsInitialized = false;
let chatToggleInitialized = false;
let cinematicCleanup = null;
let cinematicSceneModule = null;
let cinematicSceneImport = null;
let cinematicRequestId = 0;

function setCinematicBackground(mode) {
  const requestId = ++cinematicRequestId;
  cinematicCleanup?.();
  cinematicCleanup = null;
  if (mode === 'off') return;

  if (cinematicSceneModule) {
    cinematicCleanup = cinematicSceneModule.initCinematicBackground(mode);
    return;
  }

  if (!cinematicSceneImport) {
    cinematicSceneImport = import('./cinematic-scene.bundle.js?v=20261203-background-polish-1')
      .then(module => {
        cinematicSceneModule = module;
        return module;
      })
      .catch(error => {
        cinematicSceneImport = null;
        console.error('Could not load the cinematic background module.', error);
        return null;
      });
  }

  cinematicSceneImport.then(module => {
    if (module && requestId === cinematicRequestId) {
      cinematicCleanup = module.initCinematicBackground(mode);
    }
  });
}

function initSiteEffects() {
  if (siteEffectsInitialized) return;
  siteEffectsInitialized = true;

  initMotionPreferences();
  const motionMode = getMotionMode();

  // Initialize all UI effects
  setCinematicBackground(motionMode);
  initHeader();
  initTypedText();
  if (motionMode !== 'off') initRevealOnScroll();
  initStatCounters();
  initSkillBars();
  if (motionMode === 'full') {
    initTiltCards();
    initHero3dParallax();
  }
  initMobileMenu();

  // Initialize page-specific features
  initCourseDeck();
  initLiveNotification();
  initLiveHub();
  initChatToggle();

  window.addEventListener('motion-mode-change', (event) => {
    const mode = event.detail?.mode;
    setCinematicBackground(mode);

    if (mode === 'full') {
      initTiltCards();
      initHero3dParallax();
    } else {
      document.querySelectorAll('.tilt-card').forEach((card) => {
        card.classList.remove('is-tilting');
        card.style.transform = '';
      });
    }

    if (mode === 'off' || mode === 'reduced') {
      document.querySelectorAll('.reveal').forEach(element => element.classList.add('in'));
    } else {
      initRevealOnScroll();
    }
  });
}

/* Live hub rendering moved to page-renderers.js */

/* Live notification moved to page-renderers.js */

const COURSE_PROGRESS_KEY = 'siam_portfolio_course_progress'; // local cache only; source of truth is Firestore progress/{uid}
let cachedCourses = [];
let coursePlatformInitialized = false;
let selectedCourseId = null;
let selectedLessonId = null;
let currentCourseProgress = {};
let currentSearchValue = '';
let courseCatalogFilter = 'all';
let courseLanguageFilter = 'all';
let activeCourse = null;
let activeLessonNotes = '';
let collapsedModules = new Set();
let currentSignedInUid = null; // set by auth-app.js via window.handleAuthStateChange()
let lessonPlayerVisible = false;
let mobileVideoOrientationLock = null;

async function enterCourseVideoFullscreen(video) {
  const requestFullscreen = video?.requestFullscreen || video?.webkitRequestFullscreen;
  if (!requestFullscreen) {
    video?.webkitEnterFullscreen?.();
    return;
  }
  try {
    await requestFullscreen.call(video);
  } catch (error) {
    console.warn('Could not open video fullscreen.', error);
    return;
  }
  const orientation = screen.orientation;
  if (!window.matchMedia('(max-width: 768px)').matches || !orientation?.lock) return;
  try {
    await orientation.lock('landscape');
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      mobileVideoOrientationLock = orientation;
    } else {
      orientation.unlock?.();
    }
  } catch (error) {
    console.warn('Could not lock video orientation to landscape.', error);
  }
}

async function toggleCourseVideoFullscreen(video) {
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    const exitFullscreen = document.exitFullscreen || document.webkitExitFullscreen;
    try {
      await exitFullscreen?.call(document);
    } catch (error) {
      console.warn('Could not exit video fullscreen.', error);
    }
    return;
  }
  await enterCourseVideoFullscreen(video);
}

function releaseCourseVideoOrientation() {
  if (document.fullscreenElement || document.webkitFullscreenElement || !mobileVideoOrientationLock) return;
  const orientation = mobileVideoOrientationLock;
  mobileVideoOrientationLock = null;
  try {
    orientation.unlock?.();
  } catch (error) {
    console.warn('Could not release video orientation lock.', error);
  }
}

document.addEventListener('fullscreenchange', releaseCourseVideoOrientation);
document.addEventListener('webkitfullscreenchange', releaseCourseVideoOrientation);

// getCourseProgress is now imported from page-renderers.js (see line 17)

function getYoutubeEmbedUrl(url) {
  if (!url) return null;
  const value = String(url).trim();
  let id = /^[\w-]{11}$/.test(value) ? value : null;
  try {
    if (!id) {
      const parsed = new URL(value);
      const candidate = parsed.hostname === 'youtu.be'
        ? parsed.pathname.slice(1)
        : parsed.searchParams.get('v') || parsed.pathname.split('/').filter(Boolean).pop();
      id = candidate && /^[\w-]{11}$/.test(candidate) ? candidate : null;
    }
  } catch {
    return null;
  }
  return id ? `https://www.youtube.com/embed/${id}?controls=1&rel=0&playsinline=1` : null;
}

function getYoutubeThumbnailUrl(url) {
  const embed = getYoutubeEmbedUrl(url);
  const id = embed?.match(/embed\/([\w-]{11})/)?.[1];
  return id ? `https://img.youtube.com/vi/${id}/maxresdefault.jpg` : '';
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

const GITHUB_PROJECTS_USERNAME = 'programmingwithsiam';
const GITHUB_PROJECTS_PAGE_SIZE = 12;
const GITHUB_PROJECTS_API_URL = `https://api.github.com/users/${GITHUB_PROJECTS_USERNAME}/repos?per_page=${GITHUB_PROJECTS_PAGE_SIZE}&sort=updated&direction=desc`;
const GITHUB_PROJECTS_CACHE_KEY = 'codewithsiam_github_projects_v2';
const GITHUB_PROJECTS_CACHE_TTL = 10 * 60 * 1000;
const githubProjectDetails = new Map();
const PROJECT_DETAIL_HASH_PREFIX = '#project/';
let projectReadmeRequestId = 0;
let githubProjectPage = 0;
let githubProjectHasMore = true;
let githubProjectLoadPromise = null;
let githubProjectObserver = null;
let githubProjectsInitialized = false;

const PROJECT_DESCRIPTION_FALLBACKS = {
  'siam-portfolio': 'My personal portfolio website. It introduces me, showcases the projects I have built, and helps visitors get in touch.',
  'newweb': 'A JavaScript website project focused on a responsive layout and interactive page behavior.',
  'Lenden-': 'A Dart mobile app for tracking money given and received, including who owes what.',
  'Advanced-Text-generator-': 'A Python project that generates text from a prompt and explores natural language processing.',
  'House-price-predictor-': 'A Python machine-learning model that predicts house prices from features such as size, rooms, and location.',
  'Advanced-Sentiment-analyzer-': 'A Python natural-language-processing project that classifies text sentiment as positive or negative.'
};

function safeStorageGet(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be unavailable in private browsing or when its quota is full.
  }
}

function getProjectEmoji(name) {
  const lower = String(name || '').toLowerCase();
  if (/(image|vision|cv|face|detect|ocr)/.test(lower)) return '🖼️';
  if (/(sentiment|text|nlp|language|chat|bot|assistant|llm|gen)/.test(lower)) return '💬';
  if (/(dashboard|data|analytics|visual|plot|chart)/.test(lower)) return '📈';
  if (/(house|price|estate|predict|regress)/.test(lower)) return '🏠';
  if (/(game|snake|tetris|arcade|play)/.test(lower)) return '🎮';
  if (/(website|portfolio|app|web|frontend|landing|site)/.test(lower)) return '🌐';
  if (/(automation|scraper|bot|api|server|backend)/.test(lower)) return '🤖';
  if (/(model|ml|deep|ai|learning|research)/.test(lower)) return '🧠';
  return '🚀';
}

function getProjectGradient(name) {
  const palettes = [
    ['#0f2027', '#203a43', '#2c5364'],
    ['#1a1a2e', '#16213e', '#0f3460'],
    ['#0d0d0d', '#1a3a2a', '#0a5c36'],
    ['#2d1b69', '#11998e', '#38ef7d'],
    ['#3b1d72', '#7b2ff7', '#f107a3'],
    ['#1f4037', '#99f2c8', '#2ed8a7'],
    ['#141e30', '#243b55', '#4cc9f0'],
    ['#000000', '#434343', '#bdbdbd']
  ];
  const hash = Array.from(String(name || '')).reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return palettes[hash % palettes.length];
}

function getProjectThumbnailArt(name) {
  const lower = String(name || '').toLowerCase();
  if (/(house|price|estate|predict|regress)/.test(lower)) {
    return '<path class="thumb-fill" d="M24 62 62 29l38 33v39H24z"/><path class="thumb-line" d="M43 101V72h20v29M31 59V43h12"/><path class="thumb-fill" d="M119 25h31l11 12-11 12h-31z"/><path class="thumb-line" d="m118 99 17-18 13 9 25-27m-11 0h11v11"/><text class="thumb-text" x="139" y="42">$</text>';
  }
  if (/(sentiment|mood|emotion)/.test(lower)) {
    return '<circle class="thumb-fill" cx="60" cy="57" r="34"/><circle class="thumb-eye" cx="49" cy="49" r="3"/><circle class="thumb-eye" cx="71" cy="49" r="3"/><path class="thumb-line" d="M45 66q15 15 30 0"/><circle class="thumb-fill" cx="143" cy="54" r="25"/><circle class="thumb-eye" cx="135" cy="48" r="2.5"/><circle class="thumb-eye" cx="151" cy="48" r="2.5"/><path class="thumb-line" d="M133 65q10-10 20 0"/><rect class="thumb-track" x="27" y="102" width="146" height="9" rx="4.5"/><rect class="thumb-fill" x="27" y="102" width="91" height="9" rx="4.5"/>';
  }
  if (/(lenden|mobile|phone|app)/.test(lower)) {
    return '<rect class="thumb-device" x="38" y="8" width="57" height="104" rx="10"/><path class="thumb-line" d="M57 17h18"/><rect class="thumb-fill" x="47" y="30" width="39" height="17" rx="3"/><rect class="thumb-card" x="47" y="54" width="39" height="17" rx="3"/><rect class="thumb-fill" x="47" y="78" width="39" height="17" rx="3"/><circle class="thumb-fill" cx="145" cy="39" r="20"/><text class="thumb-text" x="145" y="46">৳</text><path class="thumb-line" d="M111 78h54m-9-8 9 8-9 8m7 19h-53m8-8-8 8 8 8"/>';
  }
  if (/(text|sentiment|chat|language|generator|nlp|news)/.test(lower)) {
    return '<path class="thumb-fill" d="M22 17h124a7 7 0 0 1 7 7v48a7 7 0 0 1-7 7H75L55 96V79H22a7 7 0 0 1-7-7V24a7 7 0 0 1 7-7z"/><path class="thumb-line" d="M31 35h94M31 49h70M31 64h48"/><rect class="thumb-cursor" x="103" y="57" width="6" height="17"/><path class="thumb-line" d="M171 20v16m-8-8h16m-10 30v10m-5-5h10"/>';
  }
  if (/(dashboard|data|analytics|visual|plot|chart|stock)/.test(lower)) {
    return '<rect class="thumb-window" x="14" y="12" width="172" height="96" rx="6"/><path class="thumb-line" d="M14 30h172"/><circle class="thumb-dot" cx="26" cy="21" r="2.5"/><circle class="thumb-dot" cx="35" cy="21" r="2.5"/><rect class="thumb-card" x="26" y="39" width="42" height="24" rx="3"/><rect class="thumb-fill" x="76" y="39" width="42" height="24" rx="3"/><rect class="thumb-card" x="126" y="39" width="42" height="24" rx="3"/><path class="thumb-line" d="m29 91 22-15 18 7 26-17 19 12 22-22 25 10"/>';
  }
  if (/(image|vision|classifier|recogn|face|detect|digit)/.test(lower)) {
    return '<rect class="thumb-window" x="14" y="12" width="172" height="96" rx="6"/><path class="thumb-line" d="M14 30h172"/><circle class="thumb-dot" cx="26" cy="21" r="2.5"/><circle class="thumb-dot" cx="35" cy="21" r="2.5"/><rect class="thumb-card" x="26" y="40" width="58" height="53" rx="4"/><circle class="thumb-fill" cx="55" cy="61" r="13"/><path class="thumb-line" d="M34 86q21-24 42 0m16-36h52m-52 13h42m-42 13h48"/>';
  }
  return '<rect class="thumb-window" x="14" y="12" width="172" height="96" rx="6"/><path class="thumb-line" d="M14 30h172"/><circle class="thumb-dot" cx="26" cy="21" r="2.5"/><circle class="thumb-dot" cx="35" cy="21" r="2.5"/><circle class="thumb-fill" cx="47" cy="58" r="14"/><path class="thumb-line" d="M72 50h62M72 62h44"/><rect class="thumb-card" x="30" y="82" width="36" height="18" rx="3"/><rect class="thumb-card" x="74" y="82" width="36" height="18" rx="3"/><rect class="thumb-card" x="118" y="82" width="36" height="18" rx="3"/>';
}

function renderProjectThumbnail(name, language, index = 0, large = false) {
  const palettes = [
    { background: '#3b2113', accent: '#ff9b6b', short: 'HTML' },
    { background: '#0f2f2a', accent: '#5fe0b7', short: 'JS' },
    { background: '#10303f', accent: '#6cc7ff', short: 'DART' },
    { background: '#14213f', accent: '#8fb0ff', short: 'PY' },
    { background: '#2e1740', accent: '#e0a3ff', short: 'AI' },
    { background: '#40161f', accent: '#ff8fa3', short: 'ML' }
  ];
  const paletteIndex = Array.from(String(name || '')).reduce((sum, char) => sum + char.charCodeAt(0), 0) % palettes.length;
  const palette = palettes[paletteIndex];
  const direction = index % 2 === 1 ? ' is-reversed' : '';
  const clip = index % 3 === 2;
  const note = String(name || 'project').replace(/[-_]+/g, ' ').split(' ').slice(0, 2).join(' ');
  const caption = String(name || 'Project').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

  return `
    <div class="project-header${direction}${large ? ' is-large' : ''}"
      style="--project-bg:${palette.background};--project-accent:${palette.accent}">
      <span class="project-hand-note">${escapeHtml(note)}</span>
      <svg class="project-hand-arrow" viewBox="0 0 92 60" aria-hidden="true"><path d="M3 6C30 2 58 12 72 40"/><path d="m62 36 11 6 3-13"/></svg>
      <div class="project-polaroid">
        ${clip
          ? '<svg class="project-paper-clip" viewBox="0 0 18 46" aria-hidden="true"><path d="M5 14v21a4 4 0 0 0 8 0V9a6 6 0 0 0-12 0v24"/></svg>'
          : `<span class="project-tape${index % 3 === 1 ? ' is-cool' : ''}" aria-hidden="true"></span>`}
        <div class="project-preview-art">
          <svg viewBox="0 0 200 120" role="img" aria-label="${escapeHtml(caption)} project preview">
            <g class="project-art-illustration">${getProjectThumbnailArt(name)}</g>
          </svg>
        </div>
        <span class="project-polaroid-caption">${escapeHtml(caption)}</span>
      </div>
      <span class="project-language-sticker">${escapeHtml(palette.short || language || 'CODE')}</span>
      <svg class="project-doodle" viewBox="0 0 46 24" aria-hidden="true"><path d="M2 16q5-12 10 0t10 0 10 0 10 0"/><path d="M40 3v6M37 6h6"/></svg>
    </div>
  `;
}

function getProjectDetailName() {
  if (!window.location.hash.startsWith(PROJECT_DETAIL_HASH_PREFIX)) return '';
  try {
    return decodeURIComponent(window.location.hash.slice(PROJECT_DETAIL_HASH_PREFIX.length));
  } catch (error) {
    console.error('Invalid project detail route:', error);
    return '';
  }
}

function getReadmeSummary(markdown) {
  const blocks = String(markdown || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' ')
    .split(/\n\s*\n/)
    .map(block => block
      .replace(/<img\b[^>]*>/gi, ' ')
      .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/<[^>]+>/g, ' ')
      .replace(/^#{1,6}\s.*$/gm, ' ')
      .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '')
      .replace(/^\s*>+\s?/gm, '')
      .replace(/\s+/g, ' ')
      .trim())
      .filter(block => block.length > 35 && !/^https?:\/\//i.test(block));
  return blocks[0]?.slice(0, 520) || '';
}

async function loadProjectReadmeSummary(repo, fallbackDescription) {
  if (fallbackDescription) return;
  const requestId = ++projectReadmeRequestId;
  const target = document.querySelector('#githubProjectDetail .project-detail-description');
  if (!target) return;
  target.textContent = 'Loading project summary from its README…';

  try {
    const url = `https://api.github.com/repos/${GITHUB_PROJECTS_USERNAME}/${encodeURIComponent(repo.name)}/readme`;
    const response = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
    if (!response.ok) throw new Error(`README request failed: ${response.status}`);

    const readme = await response.json();
    const binary = atob(String(readme.content || '').replace(/\s/g, ''));
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    const summary = getReadmeSummary(new TextDecoder().decode(bytes));
    if (requestId !== projectReadmeRequestId || !target.isConnected) return;
    target.textContent = summary || 'This repository does not have a short project description. Open the source code to explore it.';
  } catch (error) {
    if (requestId !== projectReadmeRequestId || !target.isConnected) return;
    target.textContent = 'A project summary is not available yet. Open the source code to see how the project works.';
    console.warn(`Could not load README summary for ${repo.name}:`, error);
  }
}

function renderGitHubProjectDetail(repo) {
  const list = document.getElementById('githubProjectsList');
  const detail = document.getElementById('githubProjectDetail');
  if (!list || !detail) return;

  const repoName = String(repo.name || 'Project');
  const repoUrl = `https://github.com/${GITHUB_PROJECTS_USERNAME}/${encodeURIComponent(repoName)}`;
  const sourceUrl = `https://github.dev/${GITHUB_PROJECTS_USERNAME}/${encodeURIComponent(repoName)}`;
  const topics = Array.isArray(repo.topics) ? repo.topics.filter(Boolean) : [];
  const description = String(repo.description || PROJECT_DESCRIPTION_FALLBACKS[repoName] || '').trim();
  const gradient = getProjectGradient(repoName).join(', ');
  const highlights = topics.length
    ? topics.map(topic => `<li>${escapeHtml(topic)}</li>`).join('')
    : `<li>${repo.language ? `Written in ${escapeHtml(repo.language)}.` : 'Browse the repository source to explore how it is built.'}</li>`;

  detail.innerHTML = `
    <a class="project-detail-back" href="#projects"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> All projects</a>
    ${renderProjectThumbnail(repoName, repo.language, 0, true)}
    <div class="project-detail-layout">
      <div class="project-detail-copy">
        <p class="project-detail-eyebrow">PROJECT DETAILS</p>
        <h2>${escapeHtml(repoName)}</h2>
        <h3>What this project does</h3>
        <p class="project-detail-description">${escapeHtml(description || 'Loading project summary from its README…')}</p>
        <h3>Technologies and topics</h3>
        <ul class="project-detail-highlights">${highlights}</ul>
      </div>
      <aside class="project-detail-source">
        <p class="project-detail-eyebrow">SOURCE CODE</p>
        <div class="project-detail-stats">
          <span><strong>${Number(repo.stargazers_count) || 0}</strong> stars</span>
          <span><strong>${Number(repo.forks_count) || 0}</strong> forks</span>
          <span><strong>${escapeHtml(repo.archived ? 'Archived' : 'Public')}</strong> repository</span>
        </div>
        <div class="project-detail-topics">
          ${(topics.length ? topics : [repo.language || 'Open source'])
            .map(topic => `<span>${escapeHtml(topic)}</span>`).join('')}
        </div>
        <div class="project-detail-actions">
          <a class="btn-sm" href="${repoUrl}" target="_blank" rel="noopener noreferrer">
            GitHub repository <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
          </a>
          <a class="btn-sm btn-ghost" href="${sourceUrl}" target="_blank" rel="noopener noreferrer">
            View Source <i class="fa-solid fa-code" aria-hidden="true"></i>
          </a>
        </div>
      </aside>
    </div>
  `;

  list.hidden = true;
  detail.hidden = false;
  loadProjectReadmeSummary(repo, description);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showGitHubProjectList() {
  projectReadmeRequestId += 1;
  const list = document.getElementById('githubProjectsList');
  const detail = document.getElementById('githubProjectDetail');
  if (!list || !detail) return;
  list.hidden = false;
  detail.hidden = true;
  detail.replaceChildren();
}

async function renderProjectRoute() {
  const projectName = getProjectDetailName();
  if (!projectName) {
    showGitHubProjectList();
    return;
  }

  while (!githubProjectDetails.has(projectName) && githubProjectHasMore) {
    const previousPage = githubProjectPage;
    await loadNextGitHubProjectPage();
    if (githubProjectPage === previousPage) return;
  }
  const repo = githubProjectDetails.get(projectName);
  if (repo) renderGitHubProjectDetail(repo);
}

function renderGitHubProjectCards(repos, { append = false } = {}) {
  const grid = document.getElementById('githubProjectsGrid');
  if (!grid) return;
  const cards = repos.map((repo, index) => {
    const name = escapeHtml(repo.name || 'Project');
    const description = escapeHtml(repo.description || 'Open-source project from Siam\'s GitHub profile.');
    const projectUrl = `https://github.com/${GITHUB_PROJECTS_USERNAME}/${encodeURIComponent(repo.name)}`;
    const sourceUrl = `https://github.dev/${GITHUB_PROJECTS_USERNAME}/${encodeURIComponent(repo.name)}`;
    const tags = Array.isArray(repo.topics) && repo.topics.length ? repo.topics.slice(0, 3) : [repo.language || 'GitHub'];
    const status = repo.archived ? 'Archived' : 'Public';

    return `<article class="project-card tilt-card" data-project-name="${name}" data-project-url="${projectUrl}"
        tabindex="0" role="link" aria-label="View details for ${name}">
        ${renderProjectThumbnail(repo.name, repo.language, githubProjectDetails.size - repos.length + index)}
        <div class="project-body">
          <div class="project-tags">${tags.map(tag => `<span class="ptag">${escapeHtml(tag)}</span>`).join('')}</div>
          <h3>${name}</h3><p>${description}</p>
          <div class="project-meta"><span class="badge-acc">${status}</span>
            <span class="badge-lang">${escapeHtml(repo.language || 'Code')}</span>
            <span class="badge-stars" aria-label="${repo.stargazers_count || 0} stars">★ ${repo.stargazers_count || 0}</span>
          </div>
          <div class="project-links"><a href="${projectUrl}" target="_blank" rel="noopener noreferrer" class="btn-sm">GitHub</a>
            <a href="${sourceUrl}" target="_blank" rel="noopener noreferrer" class="btn-sm btn-ghost">View Source</a></div>
        </div>
      </article>`;
  }).join('');

  grid.querySelectorAll('.project-card-skeleton').forEach(card => card.remove());
  if (append) grid.insertAdjacentHTML('beforeend', cards);
  else grid.innerHTML = cards;

  grid.querySelectorAll('.project-card:not([data-project-bound])').forEach(card => {
    const repo = githubProjectDetails.get(card.dataset.projectName);
    if (!repo) return;
    card.dataset.projectBound = 'true';
    card.addEventListener('click', event => {
      if (event.target.closest('a')) return;
      window.location.hash = `${PROJECT_DETAIL_HASH_PREFIX}${encodeURIComponent(repo.name)}`;
    });
    card.addEventListener('keydown', event => {
      if ((event.key === 'Enter' || event.key === ' ') && !event.target.closest('a')) {
        event.preventDefault();
        window.location.hash = `${PROJECT_DETAIL_HASH_PREFIX}${encodeURIComponent(repo.name)}`;
      }
    });
  });
}

function getCachedGitHubProjectPage(page) {
  const cached = safeStorageGet(GITHUB_PROJECTS_CACHE_KEY);
  if (!cached || cached.expiresAt <= Date.now()) return null;
  const pageData = cached.pages?.[page];
  return pageData && Array.isArray(pageData.repos)
    ? { repos: pageData.repos, hasMore: pageData.hasMore === true }
    : null;
}

async function fetchGitHubProjectPage(page) {
  const cachedPage = getCachedGitHubProjectPage(page);
  if (cachedPage) return cachedPage;

  const response = await fetch(`${GITHUB_PROJECTS_API_URL}&page=${page}`, {
    headers: { Accept: 'application/vnd.github+json' }
  });
  if (!response.ok) throw new Error(`GitHub request failed: ${response.status}`);

  const repos = await response.json();
  const hasMore = /rel="next"/.test(response.headers.get('Link') || '');
  const cache = safeStorageGet(GITHUB_PROJECTS_CACHE_KEY);
  const pages = cache && cache.expiresAt > Date.now() ? cache.pages || {} : {};
  pages[page] = { repos, hasMore };
  safeStorageSet(GITHUB_PROJECTS_CACHE_KEY, {
    pages,
    expiresAt: Date.now() + GITHUB_PROJECTS_CACHE_TTL
  });
  return { repos, hasMore };
}

async function loadNextGitHubProjectPage() {
  if (githubProjectLoadPromise) return githubProjectLoadPromise;
  if (!githubProjectHasMore) return;

  const grid = document.getElementById('githubProjectsGrid');
  const countElement = document.getElementById('githubProjectCount');
  const loadMore = document.getElementById('githubProjectsLoadMore');
  const firstPage = githubProjectPage === 0;
  const nextPage = githubProjectPage + 1;
  if (loadMore) {
    loadMore.disabled = true;
    loadMore.textContent = 'Loading projects…';
  }
  if (!firstPage && grid) {
    grid.insertAdjacentHTML('beforeend', Array.from({ length: 3 }, () =>
      '<article class="project-card project-card-skeleton" aria-hidden="true"><span></span><i></i><i></i></article>'
    ).join(''));
  }

  githubProjectLoadPromise = (async () => {
    const { repos, hasMore } = await fetchGitHubProjectPage(nextPage);
    const publicRepos = (Array.isArray(repos) ? repos : [])
      .filter(repo => !repo.private && !repo.fork && repo.name)
      .filter(repo => !githubProjectDetails.has(repo.name));

    publicRepos.forEach(repo => githubProjectDetails.set(repo.name, repo));
    if (publicRepos.length) renderGitHubProjectCards(publicRepos, { append: !firstPage });
    else if (firstPage && !grid?.querySelector('.project-card')) {
      grid.innerHTML = '<div class="empty-message">No public projects available yet.</div>';
    }

    githubProjectPage = nextPage;
    githubProjectHasMore = hasMore;
    if (countElement) {
      countElement.textContent = `${githubProjectDetails.size} projects loaded${hasMore ? ' · scroll for more' : ''}`;
    }
    if (loadMore) {
      loadMore.hidden = !hasMore;
      loadMore.disabled = false;
      loadMore.textContent = 'Load more projects';
    }
    if (!hasMore) githubProjectObserver?.disconnect();
    return publicRepos;
  })().catch(error => {
    console.error('Failed to load GitHub projects:', error);
    grid?.querySelectorAll('.project-card-skeleton').forEach(card => card.remove());
    if (loadMore) {
      loadMore.hidden = false;
      loadMore.disabled = false;
      loadMore.textContent = 'Retry loading projects';
    }
    const visibleCount = grid?.querySelectorAll('.project-card').length || 0;
    if (countElement && visibleCount) countElement.textContent = `${visibleCount} projects · GitHub refresh unavailable`;
    else if (grid) grid.innerHTML = '<div class="empty-message">GitHub projects could not be loaded right now. Please try again.</div>';
    return [];
  }).finally(() => {
    githubProjectLoadPromise = null;
  });

  return githubProjectLoadPromise;
}

function initGitHubProjects() {
  if (githubProjectsInitialized) return;
  githubProjectsInitialized = true;
  const grid = document.getElementById('githubProjectsGrid');
  const loadMore = document.getElementById('githubProjectsLoadMore');
  const sentinel = document.getElementById('githubProjectsLoadMoreSentinel');
  const section = document.getElementById('projects');
  if (!grid || !section) return;

  window.addEventListener('hashchange', () => { void renderProjectRoute(); });
  loadMore?.addEventListener('click', () => { void loadNextGitHubProjectPage(); });
  const fallbackCount = grid.querySelectorAll('.project-card').length;
  const countElement = document.getElementById('githubProjectCount');
  if (countElement && fallbackCount) countElement.textContent = `${fallbackCount} featured projects`;

  if ('IntersectionObserver' in window) {
    const sectionObserver = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      sectionObserver.disconnect();
      void loadNextGitHubProjectPage().then(() => renderProjectRoute());
    }, { rootMargin: '400px 0px' });
    sectionObserver.observe(section);

    if (sentinel) {
      githubProjectObserver = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) void loadNextGitHubProjectPage();
      }, { rootMargin: '300px 0px' });
      githubProjectObserver.observe(sentinel);
    }
  } else {
    void loadNextGitHubProjectPage().then(() => renderProjectRoute());
  }

  if (getProjectDetailName()) void renderProjectRoute();
}

function getCoursePercent(course) {
  const total = course?.lessons?.length || 0;
  const completed = getCompletedLessons(course).size;
  return total ? Math.round((completed / total) * 100) : 0;
}

// getCourseRoute and pushCourseRoute are now imported from page-renderers.js

// getCourseStateLabel and getCourseCardMeta are now imported from page-renderers.js

// renderPublishedCourseCatalog, renderLanguageExplorer, and bindCourseFilters are now imported from page-renderers.js
// The initialization will be handled after DOM loads

// renderPublicCoursePreview is now imported from page-renderers.js

function saveCourseProgress(progress) {
  localStorage.setItem(COURSE_PROGRESS_KEY, JSON.stringify(progress));
  currentCourseProgress = progress;

  // Fire-and-forget push to Firestore so progress follows the signed-in
  // user across devices/browsers. No-op if nobody is signed in.
  if (currentSignedInUid && activeCourse) {
    const courseId = activeCourse.id;
    const courseProgress = progress[courseId];
    if (courseProgress) {
      import('./courses-db.js?v=20261213-smart-content-loading-1')
        .then(({ saveUserCourseProgress }) => saveUserCourseProgress(currentSignedInUid, courseId, courseProgress))
        .catch(err => console.error('Cloud progress sync failed:', err));
    }
  }
}


function getCourseLessonTotal(course) {
  if (!course) return 0;
  if (Number.isFinite(Number(course.totalLessonCount)) && Number(course.totalLessonCount) > 0) {
    return Number(course.totalLessonCount);
  }
  const moduleTotal = Array.isArray(course.modules)
    ? course.modules.reduce((sum, module) => {
      if (Array.isArray(module.lessonCatalog)) return sum + module.lessonCatalog.length;
      if (Array.isArray(module.lessons)) return sum + module.lessons.length;
      return sum;
    }, 0)
    : 0;
  if (moduleTotal) return moduleTotal;
  return Array.isArray(course.lessons) ? course.lessons.length : 0;
}

function normalizeCourse(course) {
  const lessons = Array.isArray(course.lessons) ? course.lessons : [];
  const modules = Array.isArray(course.modules) && course.modules.length
    ? course.modules
    : [{
      id: `${course.id}-module-1`,
      title: course.moduleTitle || 'Course Module',
      lessons: lessons.map(lesson => ({ id: lesson.id, title: lesson.title, duration: lesson.duration || '0 min' }))
    }];

  return {
    ...course,
    lessons,
    modules,
    totalLessonCount: getCourseLessonTotal({ ...course, lessons, modules }),
    description: course.description || 'A premium course designed to help you build real-world skills.',
    status: course.status || 'published',
    category: course.category || 'Python',
    moduleTitle: course.moduleTitle || 'Course Module',
    createdAt: course.createdAt || Date.now()
  };
}

// loadCourses, getCurrentCourse, getCurrentLesson, getCompletedLessons, 
// updateProgressBar, updateHeroMetrics are now imported from page-renderers.js

function renderModuleList(course) {
  const container = document.getElementById('moduleList');
  if (!container) return;
  const completed = getCompletedLessons(course);
  const query = currentSearchValue.trim().toLowerCase();
  const content = course.modules.map(module => {
    const visibleLessons = (module.lessons || []).filter(lesson => {
      const text = `${lesson.title} ${lesson.duration || ''}`.toLowerCase();
      return !query || text.includes(query);
    });
    if (!visibleLessons.length) return '';
    const collapsed = collapsedModules.has(module.id);
    return `
      <div class="module-group ${collapsed ? 'is-collapsed' : ''}">
        <button type="button" class="module-toggle" data-module-id="${module.id}" aria-expanded="${collapsed ? 'false' : 'true'}">
          <strong>${module.title}</strong>
          <span class="course-badge">${visibleLessons.length}</span>
        </button>
        <div class="module-lessons">
          ${visibleLessons.map(lesson => `
            <button type="button" class="lesson-button ${lesson.id === selectedLessonId ? 'active' : ''} ${completed.has(lesson.id) ? 'complete' : ''}" data-lesson-id="${lesson.id}">
              <span class="lesson-info">
                ${completed.has(lesson.id) ? '<span class="lesson-check">✓</span>' : '<span class="lesson-check"></span>'}
                <span class="lesson-title">${lesson.title}</span>
              </span>
              <span class="lesson-action"><span>${lesson.duration || '0 min'}</span> ${completed.has(lesson.id) ? 'Review' : 'Start'} <i class="fa-solid fa-arrow-right"></i></span>
            </button>
          `).join('')}
        </div>
      </div>
    `;
  }).join('');
  container.innerHTML = content || '<p class="course-description">No lessons match your search.</p>';
}

function getLessonNotesKey(courseId, lessonId) {
  return `siam_course_notes_${courseId}_${lessonId}`;
}

function getLessonPlaybackKey(courseId, lessonId) {
  return `siam_course_playback_${courseId}_${lessonId}`;
}

function saveLessonNotes(course, lesson, notes) {
  if (!course || !lesson) return;
  activeLessonNotes = notes;
  localStorage.setItem(getLessonNotesKey(course.id, lesson.id), notes);
}

function loadLessonNotes(course, lesson) {
  if (!course || !lesson) return '';
  const notes = localStorage.getItem(getLessonNotesKey(course.id, lesson.id)) || '';
  activeLessonNotes = notes;
  return notes;
}

function renderCourseDetail(course) {
  activeCourse = course;
  const lesson = getCurrentLesson(course);
  if (!lesson) {
    const courseProgressText = document.getElementById('courseOverviewProgressText');
    document.querySelector('.course-lesson-player')?.classList.add('hidden');

    if (courseProgressText) {
      courseProgressText.textContent = 'No lessons';
    }

    return;
  }

  const video = document.getElementById('courseVideo');
  const placeholder = document.getElementById('videoPlaceholder');
  const skeleton = document.getElementById('videoSkeleton');
  const currentLessonTitle = document.getElementById('currentLessonTitle');
  const currentLessonMeta = document.getElementById('currentLessonMeta');
  const currentLessonDuration = document.getElementById('currentLessonDuration');
  const currentLessonStatus = document.getElementById('currentLessonStatus');
  const currentLessonDescription = document.getElementById('currentLessonDescription');
  const lessonNotesInput = document.getElementById('lessonNotesInput');
  const lessonResources = document.getElementById('lessonResources');
  const totalLessonsBadge = document.getElementById('totalLessonsBadge');
  const totalDurationBadge = document.getElementById('totalDurationBadge');
  const totalLessonCount = getCourseLessonTotal(course);
  const sidebarCourseTitle = document.getElementById('sidebarCourseTitle');
  const overviewThumbnail = document.getElementById('courseOverviewThumbnail');
  const overviewTitle = document.getElementById('courseOverviewTitle');
  const overviewDescription = document.getElementById('courseOverviewDescription');
  const overviewInstructor = document.getElementById('courseOverviewInstructor');
  const overviewLessons = document.getElementById('courseOverviewLessons');
  const overviewDuration = document.getElementById('courseOverviewDuration');
  const overviewNextLesson = document.getElementById('courseOverviewNextLesson');
  const overviewStartBtn = document.getElementById('courseOverviewStartBtn');
  const lessonPlayer = document.querySelector('.course-lesson-player');
  if (lessonPlayer) lessonPlayer.classList.toggle('hidden', !lessonPlayerVisible);

  const courseThumbnail = course.thumbnail || getYoutubeThumbnailUrl(course.videoUrl);
  const totalLessonDuration = Array.isArray(course.lessons) ? course.lessons.reduce((sum, item) => sum + parseInt(String(item.duration).match(/\d+/)?.[0] || '0', 10), 0) : 0;
  if (overviewThumbnail) {
    overviewThumbnail.src = courseThumbnail || '';
    overviewThumbnail.alt = `${course.title} thumbnail`;
    overviewThumbnail.classList.toggle('hidden', !courseThumbnail);
  }
  if (overviewTitle) overviewTitle.textContent = course.title;
  if (overviewDescription) overviewDescription.textContent = course.description;
  if (overviewInstructor) overviewInstructor.textContent = course.instructor || 'CodeWithSiam';
  if (overviewLessons) overviewLessons.textContent = `${totalLessonCount} Lessons`;
  if (overviewDuration) overviewDuration.textContent = `${totalLessonDuration} min`;
  if (overviewNextLesson) overviewNextLesson.textContent = lesson.title;
  if (overviewStartBtn) overviewStartBtn.innerHTML = `<i class="fa-solid fa-play"></i> ${getCompletedLessons(course).has(lesson.id) ? 'Review Lesson' : 'Start Lesson'}`;

  const currentIndex = course.lessons.findIndex(item => item.id === lesson.id);
  const prevBtn = document.getElementById('prevLessonBtn');
  const nextBtn = document.getElementById('nextLessonBtn');
  if (prevBtn) prevBtn.disabled = currentIndex <= 0;
  if (nextBtn) nextBtn.disabled = currentIndex < 0 || currentIndex >= course.lessons.length - 1;

  if (sidebarCourseTitle) sidebarCourseTitle.textContent = course.title;
  const totalDuration = Array.isArray(course.lessons) ? course.lessons.reduce((sum, item) => sum + (parseInt(String(item.duration).match(/\d+/)?.[0] || '0', 10)), 0) : 0;
  if (totalLessonsBadge) totalLessonsBadge.textContent = `${totalLessonCount} lessons`;
  if (totalDurationBadge) totalDurationBadge.textContent = `${totalDuration} min`;

  if (currentLessonTitle) currentLessonTitle.textContent = lesson.title;
  if (currentLessonMeta) currentLessonMeta.textContent = course.title;
  if (currentLessonDuration) currentLessonDuration.textContent = lesson.duration || '0 min';
  if (currentLessonStatus) currentLessonStatus.textContent = getCompletedLessons(course).has(lesson.id) ? 'Completed' : 'Queued';
  if (currentLessonDescription) currentLessonDescription.textContent = lesson.notes || course.description;
  const lessonPlayerTitle = document.getElementById('lessonPlayerTitle');
  if (lessonPlayerTitle) lessonPlayerTitle.textContent = lesson.title;
  if (lessonNotesInput) {
    lessonNotesInput.value = loadLessonNotes(course, lesson);
    lessonNotesInput.placeholder = lesson.notes ? `Notes for ${lesson.title}` : 'Capture key ideas, reminders, and setup steps...';
  }
  if (lessonResources) {
    const resources = Array.isArray(lesson.resources) && lesson.resources.length ? lesson.resources : ['Practice prompt', 'Supplementary guide'];
    // Build resource list with download links where possible
    lessonResources.innerHTML = '';
    resources.forEach(res => {
      const li = document.createElement('li');
      if (typeof res === 'string' && /^(https?:\/\/)/i.test(res)) {
        const a = document.createElement('a');
        a.href = res;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = res.split('/').pop() || res;
        a.setAttribute('aria-label', `Open resource ${a.textContent}`);
        li.appendChild(a);
      } else if (typeof res === 'string' && /\.(pdf|zip|py|js|txt)$/i.test(res)) {
        // treat as filename placeholder: create downloadable blob with placeholder content
        const blob = new Blob([`Resource: ${res}\n\nThis is a placeholder file generated by CodeWithSiam.`], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = res;
        a.textContent = res;
        a.setAttribute('aria-label', `Download ${res}`);
        li.appendChild(a);
      } else {
        const span = document.createElement('span');
        span.textContent = res;
        li.appendChild(span);
      }
      lessonResources.appendChild(li);
    });
  }

  // Watch on YouTube link (opens the lesson video in YouTube)
  const watchLink = document.getElementById('watchOnYoutube');
  if (watchLink) {
    // Do not expose external video URL to unauthenticated visitors.
    const externalUrl = currentSignedInUid && !course.accessDenied ? (lesson.videoUrl || course.videoUrl || '') : '';
    if (externalUrl) {
      watchLink.href = externalUrl;
      watchLink.classList.remove('hidden');
    } else {
      watchLink.href = '#';
      watchLink.classList.add('hidden');
    }
  }

  if (video) {
    const source = getLessonVideoSource(lesson) || getLessonVideoSource(course);
    const ytFrame = document.getElementById('courseYoutubeFrame');
    const videoControls = document.getElementById('videoControls');

    ytFrame?.classList.add('hidden');
    ytFrame?.removeAttribute('src');
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.classList.add('hidden');
    videoControls?.classList.add('hidden');
    skeleton?.classList.add('hidden');
    placeholder?.classList.add('hidden');

    if (source?.type === 'youtube') {
      if (ytFrame) {
        ytFrame.src = `https://www.youtube.com/embed/${source.id}?rel=0&playsinline=1&controls=1`;
        ytFrame.classList.remove('hidden');
      }
    } else if (source?.type === 'mp4') {
      video.src = source.url;
      video.classList.remove('hidden');
      videoControls?.classList.remove('hidden');
      video.load();
    } else {
      placeholder?.classList.remove('hidden');
      if (placeholder) placeholder.textContent = 'Video is not available yet';
    }
  }

  // Restore saved playback rate for this lesson (persist per-lesson)
  try {
    const savedRate = parseFloat(localStorage.getItem(getLessonPlaybackKey(course.id, lesson.id)) || '1');
    if (video && Number.isFinite(savedRate) && savedRate > 0) {
      video.playbackRate = savedRate;
      const speedSelect = document.getElementById('speedSelect');
      if (speedSelect) speedSelect.value = String(savedRate);
    }
  } catch (e) {
    // ignore
  }

  const progress = getCourseProgress();
  if (progress?.[course.id]?.lessonProgress?.[lesson.id]) {
    if (video && !Number.isNaN(progress[course.id].lessonProgress[lesson.id])) {
      video.currentTime = progress[course.id].lessonProgress[lesson.id];
    }
  }

  saveCourseProgress({
    ...progress,
    [course.id]: {
      ...(progress[course.id] || {}),
      lastLessonId: lesson.id,
      lastUpdated: Date.now()
    }
  });

  updateProgressBar(course);
  renderModuleList(course);
}

function saveLessonProgress(course, lesson, time = 0) {
  const progress = getCourseProgress();
  const courseProgress = progress[course.id] || {};
  progress[course.id] = {
    ...courseProgress,
    lastLessonId: lesson.id,
    lastUpdated: Date.now(),
    lessonProgress: {
      ...(courseProgress.lessonProgress || {}),
      [lesson.id]: time
    }
  };
  saveCourseProgress(progress);
}

function toggleLessonComplete(course, lesson) {
  if (!currentSignedInUid) {
    window.openAuthModal?.('Sign in to save your progress.');
    return;
  }
  const progress = getCourseProgress();
  const courseProgress = progress[course.id] || {};
  const completed = new Set(courseProgress.completedLessons || []);
  completed.add(lesson.id);
  progress[course.id] = {
    ...courseProgress,
    completedLessons: Array.from(completed),
    lastLessonId: lesson.id,
    lastUpdated: Date.now()
  };
  saveCourseProgress(progress);
  updateProgressBar(course);
  renderModuleList(course);
  document.getElementById('currentLessonStatus').textContent = 'Completed';
  const currentIndex = course.lessons.findIndex(item => item.id === lesson.id);
  if (currentIndex < course.lessons.length - 1) {
    selectedLessonId = course.lessons[currentIndex + 1].id;
    pushCourseRoute(course.id, selectedLessonId);
    renderCourseDetail(course);
  } else {
    document.getElementById('currentLessonStatus').textContent = 'Course Completed';
  }
}

function switchLesson(course, direction) {
  const lessons = Array.isArray(course.lessons) ? course.lessons : [];
  if (!lessons.length) return;
  const currentIndex = lessons.findIndex(lesson => lesson.id === selectedLessonId);
  const nextIndex = direction === 'next' ? Math.min(lessons.length - 1, currentIndex + 1) : Math.max(0, currentIndex - 1);
  selectedLessonId = lessons[nextIndex].id;
  pushCourseRoute(course.id, selectedLessonId);
  renderCourseDetail(course);
}

function handleVideoEnded(course) {
  const lessons = Array.isArray(course.lessons) ? course.lessons : [];
  if (!lessons.length) return;
  const currentIndex = lessons.findIndex(lesson => lesson.id === selectedLessonId);
  if (currentIndex < lessons.length - 1) {
    selectedLessonId = lessons[currentIndex + 1].id;
    pushCourseRoute(course.id, selectedLessonId);
    renderCourseDetail(course);
    const video = document.getElementById('courseVideo');
    if (video) video.play().catch(() => { });
  }
}

function attachCourseEvents(course) {
  const getActiveCourse = () => activeCourse || course;
  const searchInput = document.getElementById('lessonSearch');
  const prevBtn = document.getElementById('prevLessonBtn');
  const nextBtn = document.getElementById('nextLessonBtn');
  const completeBtn = document.getElementById('markCompleteBtn');
  const restartBtn = document.getElementById('restartLessonBtn');
  const speedSelect = document.getElementById('speedSelect');
  const pipBtn = document.getElementById('pipBtn');
  const video = document.getElementById('courseVideo');
  const playPauseBtn = document.getElementById('videoPlayPauseBtn');
  const timeLabel = document.getElementById('videoTimeLabel');
  const muteBtn = document.getElementById('videoMuteBtn');
  const volumeSlider = document.getElementById('videoVolumeSlider');
  const volumeValue = document.getElementById('videoVolumeValue');
  const fullscreenBtn = document.getElementById('videoFullscreenBtn');
  const notesInput = document.getElementById('lessonNotesInput');
  const overviewStartBtn = document.getElementById('courseOverviewStartBtn');

  searchInput?.addEventListener('input', event => {
    currentSearchValue = event.target.value;
    renderModuleList(getActiveCourse());
  });

  prevBtn?.addEventListener('click', () => switchLesson(getActiveCourse(), 'prev'));
  nextBtn?.addEventListener('click', () => switchLesson(getActiveCourse(), 'next'));
  completeBtn?.addEventListener('click', () => toggleLessonComplete(getActiveCourse(), getCurrentLesson(getActiveCourse())));
  overviewStartBtn?.addEventListener('click', () => {
    if (!currentSignedInUid) {
      window.openAuthModal?.('Sign in with Google to watch this lesson.');
      return;
    }
    if (getActiveCourse()?.accessDenied) {
      document.getElementById('videoPlaceholder')?.classList.remove('hidden');
      document.getElementById('videoPlaceholder')?.replaceChildren(document.createTextNode('Your account is signed in, but you do not have access to this course yet.'));
      return;
    }
    const active = getActiveCourse();
    const lesson = active && getCurrentLesson(active);
    if (!active || !lesson) return;
    window.location.href = `/course?course=${encodeURIComponent(active.id)}&lesson=${encodeURIComponent(lesson.id)}`;
  });
  restartBtn?.addEventListener('click', () => {
    if (video) {
      video.currentTime = 0;
      video.play().catch(() => { });
    }
  });
  speedSelect?.addEventListener('change', event => {
    if (video) {
      const r = Number(event.target.value);
      video.playbackRate = r;
      try { localStorage.setItem(getLessonPlaybackKey(course.id, getCurrentLesson(course).id), String(r)); } catch (e) { }
    }
  });
  pipBtn?.addEventListener('click', async () => {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture().catch(() => { });
    } else if (video && typeof video.requestPictureInPicture === 'function') {
      await video.requestPictureInPicture().catch(() => { });
    }
  });
  notesInput?.addEventListener('input', event => {
    const lesson = getCurrentLesson(getActiveCourse());
    saveLessonNotes(course, lesson, event.target.value);
  });

  function updateVideoUI() {
    if (!video) return;
    const ratio = video.duration ? video.currentTime / video.duration : 0;
    if (timeLabel) timeLabel.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
    if (playPauseBtn) {
      const icon = playPauseBtn.querySelector('i');
      if (icon) {
        icon.className = video.paused ? 'fa-solid fa-play' : 'fa-solid fa-pause';
      }
    }
  }

  function updateVolumeUI() {
    if (!video) return;
    const volume = video.volume;
    if (volumeSlider) {
      volumeSlider.value = String(volume);
      volumeSlider.style.setProperty('--volume-level', `${volume * 100}%`);
    }
    if (volumeValue) volumeValue.textContent = `${Math.round(volume * 100)}%`;
  }

  function formatTime(value) {
    if (!Number.isFinite(value) || value < 0) return '0:00';
    const minutes = Math.floor(value / 60);
    const seconds = Math.floor(value % 60).toString().padStart(2, '0');
    return `${minutes}:${seconds}`;
  }

  video?.addEventListener('loadedmetadata', updateVideoUI);
  video?.addEventListener('timeupdate', () => {
    updateVideoUI();
    const lesson = getCurrentLesson(getActiveCourse());
    if (lesson && video.currentTime > 1) {
      // throttle saves to reduce DOM/storage churn
      const progressKey = `__lastSave_${course.id}_${lesson.id}`;
      const last = Number(sessionStorage.getItem(progressKey) || '0');
      const now = Date.now();
      if (!last || (now - last) > 2000) {
        saveLessonProgress(getActiveCourse(), lesson, video.currentTime);
        sessionStorage.setItem(progressKey, String(now));
      }
    }
  });
  video?.addEventListener('play', updateVideoUI);
  video?.addEventListener('pause', updateVideoUI);
  video?.addEventListener('ended', () => handleVideoEnded(course));
  video?.addEventListener('volumechange', () => {
    if (muteBtn) {
      const icon = muteBtn.querySelector('i');
      if (icon) icon.className = video.muted || video.volume === 0 ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high';
    }
    updateVolumeUI();
  });
  volumeSlider?.addEventListener('input', () => {
    if (!video) return;
    video.volume = Number(volumeSlider.value);
    video.muted = video.volume === 0;
  });
  updateVolumeUI();

  playPauseBtn?.addEventListener('click', () => {
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => { });
    } else {
      video.pause();
    }
  });
  video?.addEventListener('dblclick', async () => {
    if (!video) return;
    await toggleCourseVideoFullscreen(video);
  });
  muteBtn?.addEventListener('click', () => {
    if (!video) return;
    if (video.muted || video.volume === 0) {
      video.muted = false;
      video.volume = 1;
    } else {
      video.muted = true;
    }
  });
  fullscreenBtn?.addEventListener('click', async () => {
    if (!video) return;
    await toggleCourseVideoFullscreen(video);
  });

  document.addEventListener('keydown', event => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    const key = event.key;
    // Global player shortcuts when video is present
    if (!video) return;
    switch (key) {
      case ' ':
      case 'Spacebar': // legacy
        event.preventDefault();
        video.paused ? video.play().catch(() => { }) : video.pause();
        break;
      case 'k':
      case 'K':
        event.preventDefault();
        video.paused ? video.play().catch(() => { }) : video.pause();
        break;
      case 'ArrowRight':
        event.preventDefault();
        video.currentTime = Math.min(video.duration || 0, video.currentTime + 5);
        break;
      case 'ArrowLeft':
        event.preventDefault();
        video.currentTime = Math.max(0, video.currentTime - 5);
        break;
      case '.': // increase speed
        event.preventDefault();
        video.playbackRate = Math.min(2, +(video.playbackRate + 0.25).toFixed(2));
        speedSelect && (speedSelect.value = String(video.playbackRate));
        try { localStorage.setItem(getLessonPlaybackKey(course.id, getCurrentLesson(course).id), String(video.playbackRate)); } catch (e) { }
        break;
      case ',': // decrease speed
        event.preventDefault();
        video.playbackRate = Math.max(0.5, +(video.playbackRate - 0.25).toFixed(2));
        speedSelect && (speedSelect.value = String(video.playbackRate));
        try { localStorage.setItem(getLessonPlaybackKey(course.id, getCurrentLesson(course).id), String(video.playbackRate)); } catch (e) { }
        break;
      case 'f':
      case 'F':
        event.preventDefault();
        void toggleCourseVideoFullscreen(video);
        break;
      case 'p':
      case 'P':
        event.preventDefault();
        if (document.pictureInPictureElement) { document.exitPictureInPicture().catch(() => { }); }
        else if (video && typeof video.requestPictureInPicture === 'function') { video.requestPictureInPicture().catch(() => { }); }
        break;
      case 'n':
      case 'N':
        event.preventDefault();
        switchLesson(getActiveCourse(), 'next');
        break;
      case 'b':
      case 'B':
        event.preventDefault();
        switchLesson(getActiveCourse(), 'prev');
        break;
      default:
        break;
    }
  });

  document.getElementById('moduleList')?.addEventListener('click', event => {
    const moduleToggle = event.target.closest('.module-toggle');
    if (moduleToggle) {
      const moduleId = moduleToggle.dataset.moduleId;
      if (collapsedModules.has(moduleId)) {
        collapsedModules.delete(moduleId);
      } else {
        collapsedModules.add(moduleId);
      }
      renderModuleList(getActiveCourse());
      return;
    }

    const button = event.target.closest('.lesson-button');
    if (!button) return;
    selectedLessonId = button.dataset.lessonId;
    lessonPlayerVisible = true;
    pushCourseRoute(getActiveCourse().id, selectedLessonId);
    renderCourseDetail(getActiveCourse());
    document.querySelector('.course-lesson-player')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

// syncCourseRoute is now imported from page-renderers.js (see line 17)
window.addEventListener('popstate', syncCourseRoute);

async function initCoursePlatform() {
  const platform = document.getElementById('coursePlatform');
  const loading = document.getElementById('courseLoadingState');
  const empty = document.getElementById('courseEmptyState');
  const gate = document.getElementById('courseSignInGate');
  const continueBtn = document.getElementById('continueLearningCourseBtn');
  const continueBtn2 = document.getElementById('continueLearningBtn');
  if (!platform) return;

  loading?.classList.remove('hidden');
  platform.classList.add('hidden');
  empty?.classList.add('hidden');
  gate?.classList.add('hidden');

  try {
    await loadCourses();
  } catch (error) {
    loading?.classList.add('hidden');
    if (empty) {
      empty.classList.remove('hidden');
      empty.innerHTML = '<h3>Courses unavailable right now</h3><p>We could not reach the course database. Please refresh, or check back shortly.</p>';
    }
    return;
  }

  updateHeroMetrics();
  renderPublishedCourseCatalog();
  renderUpcomingCourses();

  if (window.location.pathname.split('/').filter(Boolean)[0] === 'courses') {
    syncCourseRoute();
  }

  const course = getCurrentCourse();
  if (!course) {
    loading?.classList.add('hidden');
    if (empty) {
      empty.innerHTML = '<h3>No published courses yet</h3><p>Upload your first course from the admin page to launch a premium learning experience.</p>';
      empty.classList.remove('hidden');
    }
    return;
  }

  if (!currentSignedInUid) {
    loading?.classList.add('hidden');
    platform?.classList.add('hidden');
    return;
  }

  if (!coursePlatformInitialized) {
    attachCourseEvents(course);
    coursePlatformInitialized = true;
  }

  if (!activeCourse) {
    loading?.classList.add('hidden');
    platform.classList.add('hidden');
    return;
  }

  const progress = getCourseProgress();
  if (progress?.[course.id]?.lastLessonId) {
    selectedLessonId = progress[course.id].lastLessonId;
  }

  renderCourseDetail(course);
  updateProgressBar(course);
  loading?.classList.add('hidden');
  platform.classList.remove('hidden');

  if (continueBtn) {
    continueBtn.textContent = progress?.[course.id]?.lastLessonId ? 'Continue Learning' : 'Start Learning';
  }
  if (continueBtn2) {
    continueBtn2.textContent = progress?.[course.id]?.lastLessonId ? 'Continue Learning' : 'Start Learning';
  }
}

// initCourseDeck is now imported from page-renderers.js

/**
 * Called by auth-app.js whenever Firebase's auth state changes
 * (sign-in, sign-out, or on initial page load). Keeps script.js's
 * course/progress state in sync with the signed-in user without
 * script.js needing to import Firebase itself.
 */
window.handleAuthStateChange = async function handleAuthStateChange(user) {
  currentSignedInUid = user ? user.uid : null;
  setCurrentSignedInUid(currentSignedInUid); // Update page-renderers state

  const gate = document.getElementById('courseSignInGate');
  gate?.classList.toggle('hidden', !!currentSignedInUid);

  if (currentSignedInUid) {
    try {
      await loadCourses();
      updateHeroMetrics();
      renderPublishedCourseCatalog();
      renderLanguageExplorer();
      renderUpcomingCourses();
      syncCourseRoute();
      const course = getCurrentCourse();
      if (course && activeCourse) {
        document.getElementById('coursePlatform')?.classList.remove('hidden');
        document.getElementById('courseSignInGate')?.classList.add('hidden');
        renderCourseDetail(course);
      }
    } catch (error) {
      showCourseCatalogError(error);
    }

    try {
      const { fetchUserProgress } = await import('./courses-db.js?v=20261213-smart-content-loading-1');
      const cloudProgress = await fetchUserProgress(currentSignedInUid);
      // Cloud is the source of truth once signed in; merge over local cache.
      const merged = { ...getCourseProgress(), ...cloudProgress };
      localStorage.setItem(COURSE_PROGRESS_KEY, JSON.stringify(merged));
      currentCourseProgress = merged;
      renderPublishedCourseCatalog();
      const course = getCurrentCourse();
      if (course && activeCourse) {
        document.getElementById('coursePlatform')?.classList.remove('hidden');
        document.getElementById('courseSignInGate')?.classList.add('hidden');
        renderCourseDetail(course);
      }
    } catch (error) {
      console.error('Failed to sync progress from cloud:', error);
    }
  }

  if (!currentSignedInUid) {
    try {
      await loadCourses();
      updateHeroMetrics();
      renderPublishedCourseCatalog();
      renderLanguageExplorer();
      renderUpcomingCourses();
    } catch (error) {
      showCourseCatalogError(error);
    }
    if (activeCourse) {
      renderPublicCoursePreview(activeCourse);
    } else {
      document.getElementById('coursePlatform')?.classList.remove('hidden');
    }
    document.getElementById('courseSignInGate')?.classList.add('hidden');
    document.getElementById('courseYoutubeFrame')?.setAttribute('src', '');
    document.getElementById('courseVideo')?.removeAttribute('src');
  }

  // Re-render whatever is currently visible so progress bars / lesson
  // checkmarks reflect the freshly synced (or now-anonymous) state.
  if (activeCourse) {
    renderCourseDetail(activeCourse);
    updateProgressBar(activeCourse);
  }
};

function initializePortfolio() {
  // Portfolio is public — always initialize the site immediately.
  // Course data loads from Firestore inside initCourseDeck(); auth state
  // (and therefore progress syncing / the admin link) is driven separately
  // by auth-app.js via window.handleAuthStateChange().
  initSiteEffects();
  initGitHubProjects();
  const hasCourseRoute = new URLSearchParams(window.location.search).has('course') ||
    window.location.pathname.split('/').filter(Boolean)[0] === 'courses';
  activateSection(hasCourseRoute ? 'learn' : window.location.hash.slice(1) || 'home');
  initChatToggle();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializePortfolio, { once: true });
} else {
  initializePortfolio();
}

/* Particles and UI effects moved to ui-effects.js */

/* Header, navigation, and other UI effects moved to ui-effects.js */

/* Animation effects moved to ui-effects.js and animations.js */

/* =========================================================
   AI CHATBOT — Gemini API + browser voice input/output
   ========================================================= */
const CHAT_API_ENDPOINT = '/api/chat';
const CHAT_ERROR_MESSAGE = "I'm a bit busy right now, please try again in a minute or use the Contact section.";

let chatHistory = [];
let voiceOutputOn = true;
let recognizing = false;
let speechRecognizer = null;
let chatBotInitialized = false;
let chatRequestInFlight = false;

function initChatbot() {
  if (chatBotInitialized) return;
  chatBotInitialized = true;
  document.getElementById('cws-chat-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    sendMessage();
  });
  document.querySelectorAll('#cws-chat-panel [data-question]').forEach((button) => {
    button.addEventListener('click', () => quickAsk(button.dataset.question || ''));
  });

  initVoiceToggle();
  initMic();
}

function initChatToggle() {
  if (chatToggleInitialized) return;
  const toggle = document.getElementById('cws-chat-toggle');
  const chat = document.getElementById('cws-chat-panel');
  if (!toggle || !chat) return;
  if (toggle.dataset.chatBound === 'true') {
    chatToggleInitialized = true;
    return;
  }
  toggle.dataset.chatBound = 'true';

  function positionChatPanel(open) {
    chat.style.removeProperty('left');
    chat.style.removeProperty('right');
    chat.style.removeProperty('top');
    chat.style.removeProperty('bottom');
    chat.style.removeProperty('height');
    chat.style.removeProperty('max-height');
    chat.style.removeProperty('min-height');

    if (!open || window.innerWidth <= 600) return;
    const navbarBottom = document.getElementById('header')?.getBoundingClientRect().bottom || 0;
    const panelHeight = chat.getBoundingClientRect().height;
    const top = Math.max(navbarBottom + 16, (window.innerHeight - panelHeight) / 2);
    chat.style.top = `${Math.round(top)}px`;
    chat.style.bottom = 'auto';
  }

  function setOpen(open) {
    chat.classList.toggle('cws-open', open);
    toggle.classList.toggle('cws-hidden', open);
    toggle.setAttribute('aria-expanded', String(open));
    chat.setAttribute('aria-hidden', String(!open));
    if (open) {
      positionChatPanel(true);
      initChatbot();
      setTimeout(() => document.getElementById('cws-chat-message')?.focus(), 180);
    } else {
      positionChatPanel(false);
      toggle.focus();
    }
  }

  window.addEventListener('resize', () => {
    if (chat.classList.contains('cws-open')) positionChatPanel(true);
  });
  document.getElementById('cws-close-btn')?.addEventListener('click', () => setOpen(false));
  toggle.onclick = () => {
    const isOpen = chat.classList.contains('cws-open');
    setOpen(!isOpen);
  };

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && chat.classList.contains('cws-open')) {
      setOpen(false);
    }
  });

  chatToggleInitialized = true;
}

function appendMessage(text, isUser) {
  const chat = document.getElementById('cws-chat-messages');
  if (!chat) return null;
  const wrap = document.createElement('div');
  wrap.className = `cws-message ${isUser ? 'cws-message-user' : 'cws-message-assistant'}`;
  const bubble = document.createElement('p');
  bubble.className = 'cws-bubble';
  bubble.textContent = text;
  wrap.appendChild(bubble);
  chat.appendChild(wrap);
  chat.scrollTop = chat.scrollHeight;
  return wrap;
}

function appendTypingIndicator() {
  const chat = document.getElementById('cws-chat-messages');
  if (!chat) return null;
  const wrap = document.createElement('div');
  wrap.className = 'cws-message cws-message-assistant';
  const dots = document.createElement('div');
  dots.className = 'cws-bubble cws-typing-dots';
  dots.setAttribute('aria-label', 'Assistant is typing');
  dots.innerHTML = '<span></span><span></span><span></span>';
  wrap.appendChild(dots);
  chat.appendChild(wrap);
  chat.scrollTop = chat.scrollHeight;
  return wrap;
}

async function getBotReply(userMsg) {
  chatHistory.push({ role: 'user', content: userMsg });
  chatHistory = chatHistory.slice(-8);

  try {
    const res = await fetch(CHAT_API_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: chatHistory }),
      cache: 'no-store',
    });
    if (!res.ok) throw new Error('Chat request failed.');
    const data = await res.json();
    if (typeof data.reply !== 'string' || !data.reply.trim()) throw new Error('Chat reply is empty.');
    const reply = data.reply.trim();
    chatHistory.push({ role: 'assistant', content: reply });
    chatHistory = chatHistory.slice(-8);
    return reply;
  } catch {
    chatHistory.pop();
    throw new Error('Chat service unavailable.');
  }
}

async function submitChatMessage(message) {
  const msg = String(message || '').trim();
  if (!msg || chatRequestInFlight) return;
  const sendBtn = document.getElementById('cws-send-btn');
  chatRequestInFlight = true;
  if (sendBtn) sendBtn.disabled = true;
  appendMessage(msg, true);
  const typingEl = appendTypingIndicator();
  try {
    const reply = await getBotReply(msg);
    typingEl?.remove();
    appendMessage(reply, false);
    speak(reply);
  } catch {
    typingEl?.remove();
    appendMessage(CHAT_ERROR_MESSAGE, false);
  } finally {
    chatRequestInFlight = false;
    if (sendBtn) sendBtn.disabled = false;
  }
}

function sendMessage() {
  const input = document.getElementById('cws-chat-message');
  const msg = input?.value.trim();
  if (!msg || chatRequestInFlight) return;
  input.value = '';
  submitChatMessage(msg);
}

async function quickAsk(text) {
  await submitChatMessage(text);
}

/* =========================================================
   VOICE OUTPUT (text-to-speech) — browser built-in, free
   ========================================================= */
function initVoiceToggle() {
  const btn = document.getElementById('cws-voice-toggle');
  if (!btn) return;
  btn.addEventListener('click', () => {
    voiceOutputOn = !voiceOutputOn;
    btn.classList.toggle('cws-voice-muted', !voiceOutputOn);
    btn.setAttribute('aria-pressed', String(voiceOutputOn));
    btn.setAttribute('aria-label', voiceOutputOn ? 'Mute voice replies' : 'Enable voice replies');
    if (!voiceOutputOn) window.speechSynthesis?.cancel();
  });
}

function speak(text) {
  if (!voiceOutputOn) return;
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel(); // stop any prior utterance
  const utter = new SpeechSynthesisUtterance(text);
  utter.rate = 1.0;
  utter.pitch = 1.0;
  utter.lang = /[\u0980-\u09FF]/.test(text) ? 'bn-BD' : 'en-US';
  window.speechSynthesis.speak(utter);
}

/* =========================================================
   VOICE INPUT (speech-to-text) — browser built-in, free
   ========================================================= */
function initMic() {
  const micBtn = document.getElementById('cws-mic-btn');
  const status = document.getElementById('cws-mic-status');
  if (!micBtn || !status) return;

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    micBtn.classList.add('cws-unsupported');
    micBtn.title = 'Voice input is not supported in this browser';
    return;
  }

  speechRecognizer = new SpeechRecognition();
  speechRecognizer.lang = 'en-US';
  speechRecognizer.interimResults = false;
  speechRecognizer.maxAlternatives = 1;

  speechRecognizer.addEventListener('start', () => {
    recognizing = true;
    micBtn.classList.add('cws-listening');
    status.textContent = 'Listening...';
    status.classList.add('cws-visible');
  });

  speechRecognizer.addEventListener('end', () => {
    recognizing = false;
    micBtn.classList.remove('cws-listening');
    status.classList.remove('cws-visible');
  });

  speechRecognizer.addEventListener('error', () => {
    recognizing = false;
    micBtn.classList.remove('cws-listening');
    status.textContent = "Didn't catch that — try again.";
    status.classList.add('cws-visible');
    setTimeout(() => status.classList.remove('cws-visible'), 1800);
  });

  speechRecognizer.addEventListener('result', (e) => {
    const transcript = e.results[0][0].transcript;
    const input = document.getElementById('cws-chat-message');
    input.value = transcript;
    sendMessage();
  });

  micBtn.addEventListener('click', () => {
    if (recognizing) {
      speechRecognizer.stop();
    } else {
      window.speechSynthesis?.cancel();
      try {
        speechRecognizer.start();
      } catch (error) {
        if (error?.name !== 'InvalidStateError') throw error;
      }
    }
  });
}