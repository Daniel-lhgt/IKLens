import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js";
import { ref, get, onValue, query, orderByChild, limitToLast } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { auth, database } from "../firebase-config.js";

/* ============================================================
   CONSTANTS
   ============================================================ */
const USER_CACHE_KEY      = "iklens_user_cache_v1";
const FEATURED_CACHE_KEY  = "iklens_home_featured_v2";
const TRENDING_CACHE_KEY  = "iklens_home_trending_v2";
const FEATURED_CACHE_TTL  = 2 * 60 * 1000; // 2 min
const CAROUSEL_INTERVAL   = 4000;
const SKELETON_DELAY_MS   = 140;

const SEASONAL_BANNERS = {
  ramadan: {
    id: "ramadan",
    title: "Blessed Ramadan Nightscape",
    image: "images/Blessed Ramadan Nightscape.png"
  },
  christmas: {
    id: "christmas",
    title: "Elegant Emerald Christmas",
    image: "images/Elegant Emerald Christmas Celebration.png"
  }
};

/* ============================================================
   MODULE STATE
   ============================================================ */
let unsubscribeAuth = null;
let unsubscribeFeatures = null;
let controller = null;
let requestNumber = 0;

/* ============================================================
   HELPERS
   ============================================================ */
function getGreetingPhrase() {
  const h = new Date().getHours();
  if (h < 12) return "Good Morning";
  if (h < 17) return "Good Afternoon";
  return "Good Evening";
}

function getFirstName(v) {
  if (typeof v !== "string") return "";
  const n = v.trim();
  if (!n || n.includes("@")) return "";
  return n.split(/\s+/)[0];
}

function safeImageUrl(url) {
  if (typeof url !== "string") return "";
  const t = url.trim();
  return /^(https?:\/\/|images\/|\.?\/?images\/)/i.test(t) ? t : "";
}

function formatCount(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return n.toLocaleString();
}

function readCachedUser() {
  try {
    const raw = localStorage.getItem(USER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch { return null; }
}

function readFeaturedCache(key = FEATURED_CACHE_KEY) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items)) return null;
    if (Date.now() - (parsed.ts || 0) > FEATURED_CACHE_TTL) return null;
    return parsed.items;
  } catch { return null; }
}

function writeFeaturedCache(items, key = FEATURED_CACHE_KEY) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ts: Date.now(), items }));
  } catch {}
}

function svgIcon(name, cls = "") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  if (cls) svg.setAttribute("class", cls);

  const paths = {
    flame: [
      "M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
    ],
    sparkles: [
      "M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z",
      "M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z"
    ],
    copy: [
      "M9 9h11v11H9z",
      "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"
    ],
    image: [
      "M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
    ],
    chevron: ["M9 18l6-6-6-6"]
  };

  (paths[name] || []).forEach((d) => {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  });
  return svg;
}

/* ============================================================
   SEASONAL BANNER (HOME ONLY, BEFORE TRENDING, IMAGE ONLY)
   ============================================================ */
function resolveSeasonFromFeatures(features = {}) {
  if (features?.ramadanTheme) return "ramadan";
  if (features?.christmasTheme) return "christmas";
  return null;
}

function renderSeasonalBanner(features = {}) {
  const slot = document.getElementById("home-seasonal-banner");
  if (!slot) return;

  const season = resolveSeasonFromFeatures(features);
  if (!season) {
    slot.hidden = true;
    slot.replaceChildren();
    return;
  }

  const cfg = window.IKLensSeasonal?.getActiveCollection?.()
    || SEASONAL_BANNERS[season];
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `home-season-banner is-${season}`;
  btn.setAttribute("aria-label", `Open ${cfg.title} collection`);

  const img = document.createElement("img");
  img.src = safeImageUrl(cfg.image);
  img.alt = cfg.title;
  img.loading = "eager";
  img.decoding = "async";

  btn.append(img);

  btn.addEventListener("click", () => {
    const active = window.IKLensSeasonal?.getActiveCollection?.();
    if (!active) {
      renderSeasonalBanner({});
      return;
    }
    if (window.IKLensSeasonal?.openCollection) {
      window.IKLensSeasonal.openCollection();
      return;
    }
    sessionStorage.setItem("iklens_seasonal_collection_selection", JSON.stringify(active));
    window.dispatchEvent(new CustomEvent("navigate", {
      detail: {
        route: "load-collection",
        params: {
          season: active.season,
          collectionKey: active.collectionKey || "starter"
        }
      }
    }));
  });

  slot.replaceChildren(btn);
  slot.hidden = false;
}

/* ============================================================
   GREETING
   ============================================================ */
function showGreeting(firstName = "") {
  const greeting = document.getElementById("greeting-line");
  if (!greeting) return;

  greeting.replaceChildren();
  greeting.appendChild(document.createTextNode(getGreetingPhrase()));

  if (firstName) {
    greeting.appendChild(document.createTextNode(", "));
    const name = document.createElement("span");
    name.className = "greeting-name";
    name.textContent = firstName;
    greeting.appendChild(name);
  }
}

async function updateGreeting(user) {
  const thisReq = ++requestNumber;

  const cached = readCachedUser();
  showGreeting(cached?.name ? getFirstName(cached.name) : "");

  if (!user) return;

  try {
    let snap = await get(ref(database, `users/${user.uid}/profile`));
    if (thisReq !== requestNumber) return;

    let profile = snap.exists() ? snap.val() || {} : null;

    if (!profile) {
      snap = await get(ref(database, `users/${user.uid}`));
      if (thisReq !== requestNumber) return;
      if (snap.exists()) {
        profile = snap.val() || {};
        if (profile.profile && typeof profile.profile === "object") {
          profile = { ...profile, ...profile.profile };
        }
      }
    }

    const firstName =
      getFirstName(profile?.firstName) ||
      getFirstName(profile?.name) ||
      getFirstName(profile?.displayName) ||
      getFirstName(user.displayName);

    if (thisReq === requestNumber) showGreeting(firstName);
  } catch (err) {
    console.error("[Home] greeting load failed:", err);
    if (thisReq === requestNumber) showGreeting(getFirstName(user.displayName));
  }
}

/* ============================================================
   DATA — server-side queries
   ============================================================ */
function toCard(id, v) {
  if (!v || typeof v !== "object") return null;
  const image = safeImageUrl(v.image);
  if (!image) return null;
  return {
    id,
    name: v.name || "Template",
    image,
    copyCount: typeof v.copyCount === "number" ? v.copyCount : 0,
    createdAt: typeof v.createdAt === "number" ? v.createdAt : 0
  };
}

async function fetchTop(field, n) {
  const snap = await get(query(ref(database, "templates"), orderByChild(field), limitToLast(n)));
  const out = [];
  if (!snap.exists()) return out;
  snap.forEach((child) => {
    const card = toCard(child.key, child.val());
    if (card) out.push(card);
  });
  return out.reverse();
}

async function loadFresh() {
  const cached = readFeaturedCache(FEATURED_CACHE_KEY);
  if (cached && cached.length) return cached;
  try {
    const items = await fetchTop("createdAt", 8);
    if (items.length) writeFeaturedCache(items, FEATURED_CACHE_KEY);
    return items;
  } catch (err) {
    console.error("[Home] new arrivals failed:", err);
    window.IKLensApp?.toastError("Couldn't load templates. Check your connection and reload.");
    return [];
  }
}

async function loadTrending(fresh) {
  const cached = readFeaturedCache(TRENDING_CACHE_KEY);
  if (cached && cached.length) return cached;
  try {
    const top = (await fetchTop("copyCount", 8)).filter((t) => t.copyCount > 0);
    const ids = new Set(top.map((t) => t.id));
    const filler = (fresh || []).filter((t) => !ids.has(t.id));
    const items = [...top, ...filler].slice(0, 8);
    if (items.length) writeFeaturedCache(items, TRENDING_CACHE_KEY);
    return items;
  } catch (err) {
    console.error("[Home] trending failed:", err);
    return [];
  }
}

/* ============================================================
   RENDER
   ============================================================ */
function el(tag, cls) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  return n;
}

function goToTemplate(id) {
  window.dispatchEvent(new CustomEvent("navigate", {
    detail: { route: "generate", params: { template: id } }
  }));
}

function scheduleSkeleton(track, cls, count, signal) {
  if (!track) return () => {};
  let shown = false;
  const timer = setTimeout(() => {
    if (signal.aborted || track.childElementCount > 0) return;
    shown = true;
    track.replaceChildren();
    for (let i = 0; i < count; i++) {
      const s = el("div", `${cls} shimmer-card`);
      s.setAttribute("aria-hidden", "true");
      track.appendChild(s);
    }
  }, SKELETON_DELAY_MS);

  const cancel = () => {
    clearTimeout(timer);
    if (!shown) track.replaceChildren();
  };
  signal.addEventListener("abort", cancel, { once: true });
  return cancel;
}

function makeImage(src, fallbackCls) {
  const wrap = document.createDocumentFragment();
  const img = document.createElement("img");
  img.src = src;
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";

  const fb = el("div", fallbackCls);
  fb.style.display = "none";
  fb.appendChild(svgIcon("image"));

  img.addEventListener("error", () => {
    img.style.display = "none";
    fb.style.display = "flex";
  });

  wrap.append(img, fb);
  return wrap;
}

function makeCountBadge(count, isTop = false) {
  const badge = el("span", `tpl-count-badge${isTop ? " top" : ""}`);
  badge.appendChild(svgIcon("copy"));
  const num = document.createElement("span");
  num.textContent = formatCount(count);
  badge.appendChild(num);
  return badge;
}

function renderTrending(grid, items, signal) {
  if (!grid) return;
  grid.replaceChildren();

  if (!items.length) {
    const empty = el("div", "home-empty");
    empty.textContent = "Trending templates will appear soon.";
    grid.appendChild(empty);
    return;
  }

  items.forEach((t, i) => {
    const card = el("button", "trend-card");
    card.type = "button";
    card.setAttribute("aria-label", `Open template ${t.name}`);

    const media = el("div", "trend-media");
    media.appendChild(makeImage(t.image, "trend-fallback"));

    if (t.copyCount > 0) {
      media.appendChild(makeCountBadge(t.copyCount, i < 3));
    }

    card.appendChild(media);
    card.addEventListener("click", () => goToTemplate(t.id), { signal });
    grid.appendChild(card);
  });
}

function renderFeatured(track, items, signal) {
  if (!track) return;
  track.replaceChildren();

  if (!items.length) {
    const empty = el("div", "home-empty");
    empty.textContent = "New templates are on the way.";
    track.appendChild(empty);
    return;
  }

  items.forEach((t) => {
    const card = el("button", "featured-card");
    card.type = "button";
    card.setAttribute("aria-label", `Open template ${t.name}`);
    card.appendChild(makeImage(t.image, "featured-fallback"));

    if (t.copyCount > 0) {
      card.appendChild(makeCountBadge(t.copyCount, false));
    }

    card.addEventListener("click", () => goToTemplate(t.id), { signal });
    track.appendChild(card);
  });
}

/* ============================================================
   FEATURED — AUTO-SCROLL CAROUSEL
   ============================================================ */
function setupFeaturedCarousel(track, signal) {
  if (!track || track.children.length < 2) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  let paused = false;
  let timer = null;

  const advance = () => {
    if (paused || !track.isConnected) return;
    const card = track.querySelector(".featured-card");
    if (!card) return;

    const styles = getComputedStyle(track);
    const gap = parseFloat(styles.columnGap || styles.gap || "12") || 12;
    const step = card.offsetWidth + gap;
    const maxScroll = track.scrollWidth - track.clientWidth;

    if (maxScroll <= 0) return;

    if (track.scrollLeft >= maxScroll - 8) {
      track.scrollTo({ left: 0, behavior: "smooth" });
    } else {
      track.scrollBy({ left: step, behavior: "smooth" });
    }
  };

  const start = () => {
    if (timer) return;
    timer = setInterval(advance, CAROUSEL_INTERVAL);
  };
  const stop = () => {
    if (timer) { clearInterval(timer); timer = null; }
  };
  const pause = () => { paused = true; };
  const resume = () => { paused = false; };

  track.addEventListener("mouseenter", pause, { signal });
  track.addEventListener("mouseleave", resume, { signal });
  track.addEventListener("touchstart", pause, { signal, passive: true });
  track.addEventListener("touchend", resume, { signal, passive: true });
  track.addEventListener("focusin", pause, { signal });
  track.addEventListener("focusout", resume, { signal });

  signal.addEventListener("abort", stop);
  start();
}

/* ============================================================
   VIEW DEFINITION
   ============================================================ */
export default {
  title: "Home — IKLens",

  template: () => `
    <section class="home-view" id="home-view" data-view="home">

      <div class="greeting-section">
        <h1 class="greeting-text" id="greeting-line">Good Morning</h1>
        <p class="greeting-subtitle">What will you create today?</p>
      </div>

      <form class="home-search" id="home-search" role="search">
        <svg class="home-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <circle cx="11" cy="11" r="7"></circle>
          <path d="M21 21l-4.3-4.3" stroke-linecap="round"></path>
        </svg>
        <input type="search" id="home-search-input" placeholder="Search templates…" autocomplete="off" aria-label="Search templates" />
        <button type="submit" class="home-search-btn">Search</button>
      </form>

      <div class="home-seasonal-slot" id="home-seasonal-banner" hidden></div>

      <section class="home-section" aria-labelledby="trend-title">
        <div class="home-section-head">
          <h2 id="trend-title" class="home-section-heading">
            <span class="home-section-icon flame" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"></path>
              </svg>
            </span>
            <span>Trending</span>
          </h2>
          <a href="#/explore?sort=trending" class="home-see-all" data-route="explore?sort=trending">
            <span>See all</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M9 18l6-6-6-6"></path>
            </svg>
          </a>
        </div>
        <div class="trend-grid" id="trend-grid" aria-live="polite"></div>
      </section>

      <section class="home-section" aria-labelledby="fresh-title">
        <div class="home-section-head">
          <h2 id="fresh-title" class="home-section-heading">
            <span class="home-section-icon sparkles" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z"></path>
                <path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z"></path>
              </svg>
            </span>
            <span>New arrivals</span>
          </h2>
          <a href="#/gallery" class="home-see-all" data-route="gallery">
            <span>Gallery</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M9 18l6-6-6-6"></path>
            </svg>
          </a>
        </div>
        <div class="featured-scroll" id="featured-track" role="region" aria-label="New templates"></div>
      </section>

      <section class="home-cta">
        <div>
          <h3>Got a great prompt?</h3>
          <p>Submit it for review and share it with the community.</p>
        </div>
        <button type="button" class="home-cta-btn" id="home-submit-btn">Submit a prompt</button>
      </section>

    </section>
  `,

  styles: `
    .home-view { width: 100%; padding-bottom: 10px; }

    /* Greeting */
    .greeting-section { margin: 4px 0 20px; }
    .greeting-text {
      font-size: clamp(1.45rem, 4.5vw, 2.35rem);
      font-weight: 800; line-height: 1.18; letter-spacing: -0.025em;
      color: var(--dash-text-primary);
    }
    .greeting-name {
      background: var(--dash-gradient);
      -webkit-background-clip: text; background-clip: text;
      -webkit-text-fill-color: transparent; color: transparent;
    }
    .greeting-subtitle { color: var(--dash-text-secondary); margin-top: 6px; font-size: 0.96rem; }

    /* Search */
    .home-search {
      display: flex; align-items: center; gap: 8px;
      background: var(--dash-surface);
      border: 1px solid var(--dash-border);
      border-radius: 16px; padding: 6px 6px 6px 14px; margin-bottom: 24px;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
      transition: border-color .2s, box-shadow .2s;
    }
    .home-search:focus-within {
      border-color: var(--dash-border-strong);
      box-shadow: 0 0 0 3px var(--dash-accent-glow);
    }
    .home-search-icon { width: 18px; height: 18px; flex: none; color: var(--dash-text-muted); }
    .home-search input {
      flex: 1; min-width: 0; background: transparent; border: 0; outline: 0;
      color: var(--dash-text-primary); font: inherit; font-size: 1rem; padding: 10px 0;
    }
    .home-search input::placeholder { color: var(--dash-text-muted); }
    .home-search-btn {
      flex: none; border: 0; cursor: pointer; font: inherit; font-weight: 700; font-size: .85rem;
      color: #fff; background: var(--dash-gradient); border-radius: 12px; padding: 10px 16px;
      transition: transform .18s ease, box-shadow .18s ease;
    }
    .home-search-btn:hover { box-shadow: var(--dash-shadow-glow); }
    @media (max-width: 380px) { .home-search-btn { display: none; } }

    /* Seasonal Banner (Home only, before Trending, image only) */
    .home-seasonal-slot { margin-bottom: 28px; }
    .home-season-banner {
      position: relative;
      display: block;
      width: 100%;
      padding: 0;
      border-radius: 20px;
      overflow: hidden;
      cursor: pointer;
      text-align: left;
      border: 1px solid var(--dash-border-strong);
      background: var(--dash-surface-elevated);
      box-shadow: var(--dash-shadow-glow);
      transition: transform .24s cubic-bezier(0.16, 1, 0.3, 1), box-shadow .24s ease;
    }
    .home-season-banner:hover { transform: translateY(-2px); }
    .home-season-banner.is-ramadan {
      border-color: rgba(229, 180, 89, 0.58);
      box-shadow: 0 14px 36px rgba(5, 56, 68, 0.72), 0 0 26px rgba(229, 180, 89, 0.24);
    }
    .home-season-banner.is-christmas {
      border-color: rgba(217, 177, 92, 0.58);
      box-shadow: 0 14px 36px rgba(5, 74, 43, 0.72), 0 0 26px rgba(198, 40, 40, 0.22);
    }
    .home-season-banner img {
      width: 100%;
      aspect-ratio: 16 / 7;
      max-height: 250px;
      object-fit: cover;
      display: block;
    }

    /* Sections */
    .home-section { margin-bottom: 32px; min-width: 0; }
    .home-section-head {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      margin-bottom: 14px;
    }
    .home-section-heading {
      display: inline-flex; align-items: center; gap: 9px;
      font-size: 1.15rem; font-weight: 700; margin: 0; color: var(--dash-text-primary);
    }
    .home-section-icon {
      width: 28px; height: 28px; border-radius: 9px;
      display: inline-flex; align-items: center; justify-content: center;
      border: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.04);
    }
    .home-section-icon svg { width: 15px; height: 15px; }
    .home-section-icon.flame { color: var(--dash-cyan); border-color: var(--dash-border-strong); background: var(--dash-gradient-soft); }
    .home-section-icon.sparkles { color: var(--dash-purple-light); border-color: var(--dash-border-strong); background: var(--dash-gradient-soft); }

    .home-see-all {
      display: inline-flex; align-items: center; gap: 4px;
      color: var(--dash-text-secondary); text-decoration: none; font-size: .82rem; font-weight: 600;
      padding: 6px 12px; border: 1px solid var(--dash-border); border-radius: 999px; white-space: nowrap;
      background: rgba(255, 255, 255, 0.02);
      transition: background .2s, color .2s, border-color .2s;
    }
    .home-see-all svg { width: 14px; height: 14px; }
    .home-see-all:hover {
      background: var(--dash-surface-elevated);
      border-color: var(--dash-border-strong);
      color: var(--dash-text-primary);
    }

    .home-empty {
      width: 100%; padding: 24px; text-align: center; color: var(--dash-text-muted); font-size: .9rem;
      border: 1px dashed var(--dash-border); border-radius: 16px; grid-column: 1 / -1;
    }

    .tpl-count-badge {
      position: absolute; top: 10px; right: 10px; z-index: 2;
      display: inline-flex; align-items: center; gap: 5px;
      padding: 5px 10px; border-radius: 999px;
      font-size: 0.74rem; font-weight: 700; letter-spacing: 0.01em;
      color: #f8fafc; background: rgba(7, 10, 18, 0.74);
      backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.38); pointer-events: none;
    }
    .tpl-count-badge svg { width: 12px; height: 12px; color: var(--dash-cyan); }
    .tpl-count-badge.top { background: var(--dash-gradient); border-color: rgba(255, 255, 255, 0.22); color: #fff; }
    .tpl-count-badge.top svg { color: #fff; }

    .trend-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    @media (min-width: 700px)  { .trend-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; } }
    @media (min-width: 1000px) { .trend-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 18px; } }

    .trend-card {
      position: relative; display: block; padding: 0; cursor: pointer;
      background: var(--dash-surface); border: 1px solid var(--dash-border); border-radius: 18px;
      overflow: hidden; font: inherit; color: inherit; min-width: 0;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.32);
      transition: transform .24s cubic-bezier(0.16, 1, 0.3, 1), box-shadow .24s ease, border-color .24s ease;
    }
    .trend-card:hover {
      transform: translateY(-4px);
      box-shadow: 0 18px 36px rgba(0, 0, 0, 0.48), 0 0 24px var(--dash-accent-glow);
      border-color: var(--dash-border-strong);
    }
    .trend-card:focus-visible, .featured-card:focus-visible { outline: 2px solid var(--dash-cyan); outline-offset: 2px; }

    .trend-media { position: relative; aspect-ratio: 4 / 5; background: var(--dash-surface-elevated); overflow: hidden; }
    .trend-media::after {
      content: ""; position: absolute; inset: 0; pointer-events: none;
      background: linear-gradient(180deg, rgba(5, 7, 12, 0.28) 0%, transparent 42%, rgba(5, 7, 12, 0.24) 100%);
    }
    .trend-media img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform .45s cubic-bezier(0.16, 1, 0.3, 1); }
    .trend-card:hover .trend-media img { transform: scale(1.05); }

    .trend-fallback, .featured-fallback {
      position: absolute; inset: 0; align-items: center; justify-content: center;
      color: var(--dash-text-muted); background: var(--dash-surface-elevated);
    }
    .trend-fallback svg, .featured-fallback svg { width: 28px; height: 28px; }

    :root { --banner-gap: 12px; --banner-width: 84%; }
    @media (min-width: 700px)  { :root { --banner-width: calc((100% - var(--banner-gap)) / 2); } }
    @media (min-width: 1100px) { :root { --banner-width: calc((100% - 2 * var(--banner-gap)) / 3); } }

    .featured-scroll {
      display: flex; gap: var(--banner-gap); overflow-x: auto; overflow-y: hidden;
      scroll-snap-type: x mandatory; scroll-behavior: smooth; scrollbar-width: none;
      -webkit-overflow-scrolling: touch; overscroll-behavior-x: contain; padding-bottom: 4px;
    }
    .featured-scroll::-webkit-scrollbar { display: none; }

    .featured-card, .featured-skeleton {
      flex: 0 0 var(--banner-width); aspect-ratio: 16 / 10; max-height: 310px;
      scroll-snap-align: start; position: relative; border-radius: 18px; overflow: hidden;
    }
    .featured-card {
      padding: 0; cursor: pointer; background: var(--dash-surface-elevated);
      border: 1px solid var(--dash-border);
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.32);
      transition: transform .24s ease, box-shadow .24s ease, border-color .24s ease;
    }
    .featured-card:hover {
      transform: translateY(-3px);
      border-color: var(--dash-border-strong);
      box-shadow: 0 16px 32px rgba(0, 0, 0, 0.45);
    }
    .featured-card img { width: 100%; height: 100%; object-fit: cover; display: block; }

    .shimmer-card {
      position: relative; overflow: hidden; border-radius: 18px;
      border: 1px solid rgba(255, 255, 255, 0.06); background: rgba(16, 21, 33, 0.85);
    }
    .shimmer-card::after {
      content: ""; position: absolute; inset: 0; transform: translateX(-100%);
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.07), var(--dash-accent-glow), transparent);
      animation: homeShimmer 1.5s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    }
    .trend-skeleton { aspect-ratio: 4 / 5; }
    @keyframes homeShimmer { 100% { transform: translateX(100%); } }

    .home-cta {
      display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
      padding: 22px; border-radius: 20px;
      border: 1px solid var(--dash-border-strong);
      background:
        radial-gradient(circle at 0% 0%, var(--dash-accent-glow), transparent 55%),
        var(--dash-surface);
      box-shadow: 0 14px 34px rgba(0, 0, 0, 0.35);
    }
    .home-cta h3 { font-size: 1.08rem; margin: 0 0 4px; }
    .home-cta p { margin: 0; color: var(--dash-text-secondary); font-size: .88rem; }
    .home-cta-btn {
      border: 0; cursor: pointer; font: inherit; font-weight: 700; color: #fff; padding: 12px 22px;
      border-radius: 12px; background: var(--dash-gradient);
      box-shadow: var(--dash-shadow-glow);
      transition: transform .18s ease, box-shadow .18s ease;
    }
    .home-cta-btn:hover { transform: translateY(-1px); }
    @media (max-width: 520px) { .home-cta-btn { width: 100%; } }

    @media (prefers-reduced-motion: reduce) {
      .trend-card:hover .trend-media img { transform: none; }
      .shimmer-card::after { animation: none; }
    }
  `,

  async init() {
    if (controller) controller.abort();
    controller = new AbortController();
    const { signal } = controller;

    if (unsubscribeAuth) { try { unsubscribeAuth(); } catch {} unsubscribeAuth = null; }
    if (unsubscribeFeatures) { try { unsubscribeFeatures(); } catch {} unsubscribeFeatures = null; }
    requestNumber = 0;

    if (window.IKLensSeasonal?.getFeatures) {
      renderSeasonalBanner(window.IKLensSeasonal.getFeatures());
    }
    const onFeaturesEvent = (e) => renderSeasonalBanner(e?.detail?.features || {});
    window.addEventListener("iklens:features-changed", onFeaturesEvent, { signal });
    unsubscribeFeatures = onValue(
      ref(database, "app_config/features"),
      (snap) => renderSeasonalBanner(snap.exists() ? (snap.val() || {}) : {}),
      () => {}
    );

    const cached = readCachedUser();
    showGreeting(cached?.name ? getFirstName(cached.name) : "");
    unsubscribeAuth = onAuthStateChanged(auth, (user) => updateGreeting(user), () => showGreeting());

    const form = document.getElementById("home-search");
    if (form) {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const q = (document.getElementById("home-search-input")?.value || "").trim();
        window.dispatchEvent(new CustomEvent("navigate", {
          detail: { route: "explore", params: q ? { q } : {} }
        }));
      }, { signal });
    }

    const cta = document.getElementById("home-submit-btn");
    if (cta) {
      cta.addEventListener("click", () => {
        window.dispatchEvent(new CustomEvent("navigate", { detail: { route: "submit", params: {} } }));
      }, { signal });
    }

    const grid = document.getElementById("trend-grid");
    const track = document.getElementById("featured-track");
    const cancelTrendSkeleton = scheduleSkeleton(grid, "trend-skeleton", 4, signal);
    const cancelFreshSkeleton = scheduleSkeleton(track, "featured-skeleton", 2, signal);

    const fresh = await loadFresh();
    if (signal.aborted) return;
    cancelFreshSkeleton();
    renderFeatured(track, fresh, signal);
    setupFeaturedCarousel(track, signal);

    const trending = await loadTrending(fresh);
    if (signal.aborted) return;
    cancelTrendSkeleton();
    renderTrending(grid, trending, signal);
  },

  dispose() {
    if (unsubscribeAuth) { try { unsubscribeAuth(); } catch {} unsubscribeAuth = null; }
    if (unsubscribeFeatures) { try { unsubscribeFeatures(); } catch {} unsubscribeFeatures = null; }
    if (controller) { controller.abort(); controller = null; }
    requestNumber = 0;
  }
};