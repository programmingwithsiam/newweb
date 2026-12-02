import{_ as y}from"./preload-helper-h8mORISn.js";const g="codewithsiam-motion-preference",b=["full","balanced","reduced","off"];function E(){try{return localStorage.getItem(g)}catch{return null}}function r(){const o=E();return b.includes(o)?o:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"reduced":"balanced"}function f(o,{persist:t=!0}={}){const e=b.includes(o)?o:"balanced";if(document.documentElement.dataset.motion=e,document.documentElement.classList.remove("motion-full","motion-balanced","motion-reduced","motion-off"),document.documentElement.classList.add(`motion-${e}`),t)try{localStorage.setItem(g,e)}catch{}return document.querySelectorAll(".reveal, .cinematic-item").forEach(i=>{(e==="off"||e==="reduced")&&i.classList.add("in")}),window.dispatchEvent(new CustomEvent("motion-mode-change",{detail:{mode:e}})),e}function M(){if(f(r(),{persist:!1}),document.querySelector(".motion-preference"))return;const t=document.createElement("div");t.className="motion-preference",t.innerHTML=`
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
  `,document.body.appendChild(t);const e=t.querySelector(".motion-preference-toggle"),i=t.querySelector(".motion-preference-panel"),v=t.querySelector(".motion-preference-close"),s=[...t.querySelectorAll("[data-motion-mode]")];function m(){const n=r();s.forEach(c=>{const u=c.dataset.motionMode===n;c.setAttribute("aria-checked",String(u)),c.classList.toggle("is-selected",u)})}function a(n){i.hidden=!n,e.setAttribute("aria-expanded",String(n))}e.addEventListener("click",()=>a(i.hidden)),v.addEventListener("click",()=>a(!1)),document.addEventListener("keydown",n=>{n.key==="Escape"&&a(!1)}),document.addEventListener("pointerdown",n=>{t.contains(n.target)||a(!1)}),s.forEach(n=>{n.addEventListener("click",()=>{f(n.dataset.motionMode),m(),a(!1),e.focus()})}),m()}let d=null,l=null,p=0;function h(o){const t=++p;d?.(),d=null,o!=="off"&&(l||(l=y(()=>import("./cinematic-scene.bundle-ORZTsUMc.js"),[]).catch(e=>(l=null,console.error("Could not load the cinematic background module.",e),null))),l.then(e=>{e&&t===p&&(d=e.initCinematicBackground(o))}))}M();h(r());window.addEventListener("motion-mode-change",o=>{h(o.detail?.mode??r())});
