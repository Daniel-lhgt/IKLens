import { getCatalog } from "../catalog.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { setFavorite } from "../favorites.js";
import { auth, database } from "../firebase-config.js";

const safeImageUrl = (u) => (typeof u === "string" && u.trim()) ? u.trim() : "";

const CHUNK = 24;
const SKELETON_DELAY_MS = 140;
const MOSAIC_PATTERN = ["tall", "normal", "normal", "tall", "wide", "normal", "normal", "tall", "normal", "featured"];

/* ============================================================
   MODULE STATE
   ============================================================ */
let isLoaded = false;
let cachedAll = [];
let userFavorites = {};
let controller = null;
let currentQuery = "";
let loadStatus = "idle"; // idle | loading | loaded | error
let searchDebounce = null;
let sortBy = "foryou";   // foryou | trending | favorites | new
let feedObserver = null;

// Mode: "feed" | "deck"
let mode = "feed";

// Deck state
let deckIndex = 0;
let deckKeyHandler = null;
let swipeTouchStartX = 0;

// Preview
let previewNode = null;
let previewKeyHandler = null;

/* ============================================================
   HELPERS
   ============================================================ */
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function matchesQuery(t, q) {
  if (!q) return true;
  const hay = `${t.name || ""} ${t.prompt || ""}`.toLowerCase();
  return hay.includes(q);
}

function sortItems(arr) {
  const a = arr.slice();
  const n = (v) => (typeof v === "number" ? v : 0);
  if (sortBy === "trending") a.sort((x, y) => n(y.copyCount) - n(x.copyCount) || n(y.createdAt) - n(x.createdAt));
  else if (sortBy === "favorites") a.sort((x, y) => n(y.favCount) - n(x.favCount) || n(y.copyCount) - n(x.copyCount));
  else if (sortBy === "new") a.sort((x, y) => n(y.createdAt) - n(x.createdAt));
  return a;
}

function getFiltered() {
  return sortItems(cachedAll.filter((t) => matchesQuery(t, currentQuery)));
}

function goToGenerate(templateId) {
  closePreview();
  setDeckFullscreenLock(false);
  if (window.IKLensRouter && typeof window.IKLensRouter.navigate === "function") {
    window.IKLensRouter.navigate("generate", { template: templateId });
  } else {
    window.dispatchEvent(new CustomEvent("navigate", {
      detail: { route: "generate", params: { template: templateId } }
    }));
  }
}

function setDeckFullscreenLock(active) {
  document.documentElement.classList.toggle("exp-deck-locked", active);
  document.body.classList.toggle("exp-deck-locked", active);
}

function createSvg(type) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const paths = {
    heart: ["M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"],
    image: ["M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"],
    close: ["M18 6L6 18", "M6 6l12 12"],
    arrowRight: ["M5 12h14", "M12 5l7 7-7 7"],
    chevronLeft: ["M15 18l-6-6 6-6"],
    chevronRight: ["M9 6l6 6-6 6"],
    expand: ["M15 3h6v6", "M9 21H3v-6", "M21 3l-7 7", "M3 21l7-7"],
    compress: ["M4 14h6v6", "M20 10h-6V4", "M14 10l7-7", "M10 14l-7 7"]
  };

  (paths[type] || []).forEach((d) => {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  });
  return svg;
}

function renderSorts() {
  const sorts = document.getElementById("exp-sorts");
  if (!sorts) return;
  sorts.querySelectorAll("[data-sort]").forEach((b) => {
    const on = b.dataset.sort === sortBy;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  });
}

function getMosaicSize(item, index) {
  if (item && typeof item._tileSize === "string") return item._tileSize;
  const size = MOSAIC_PATTERN[index % MOSAIC_PATTERN.length];
  if (item) item._tileSize = size;
  return size;
}

/* ============================================================
   FAVORITES
   ============================================================ */
async function toggleFavorite(templateId, btnEl) {
  if (!auth.currentUser) {
    console.warn("[Explore] Must be signed in to favorite.");
    return;
  }

  const isFav = !!userFavorites[templateId];
  const nextFav = !isFav;

  if (nextFav) userFavorites[templateId] = true;
  else delete userFavorites[templateId];

  document.querySelectorAll(`.exp-fav-btn[data-id="${templateId}"]`).forEach((btn) => {
    btn.classList.toggle("active", nextFav);
    btn.setAttribute("aria-pressed", String(nextFav));
    btn.setAttribute("aria-label", nextFav ? "Remove from saved" : "Save template");
  });

  try {
    await setFavorite(templateId, nextFav);
    const item = cachedAll.find((x) => x.id === templateId);
    if (item) item.favCount = Math.max(0, (item.favCount || 0) + (nextFav ? 1 : -1));
  } catch (err) {
    if (isFav) userFavorites[templateId] = true;
    else delete userFavorites[templateId];

    document.querySelectorAll(`.exp-fav-btn[data-id="${templateId}"]`).forEach((btn) => {
      btn.classList.toggle("active", isFav);
      btn.setAttribute("aria-pressed", String(isFav));
      btn.setAttribute("aria-label", isFav ? "Remove from saved" : "Save template");
    });
    if (btnEl) btnEl.classList.toggle("active", isFav);
    console.error("[Explore] Favorite toggle failed:", err);
  }
}

function createFavBtn(templateId, extraClass = "") {
  const isFav = !!userFavorites[templateId];
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `exp-fav-btn ${isFav ? "active" : ""} ${extraClass}`.trim();
  btn.dataset.id = templateId;
  btn.setAttribute("aria-pressed", String(isFav));
  btn.setAttribute("aria-label", isFav ? "Remove from saved" : "Save template");
  btn.appendChild(createSvg("heart"));

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleFavorite(templateId, btn);
  });
  return btn;
}

/* ============================================================
   LOAD DATA
   ============================================================ */
async function loadData(signal) {
  loadStatus = "loading";
  try {
    const [tplSnap, favSnap] = await Promise.all([
      getCatalog(),
      auth.currentUser ? get(ref(database, `favorites/${auth.currentUser.uid}`)) : Promise.resolve(null)
    ]);

    if (signal.aborted) return;

    userFavorites = (favSnap && favSnap.exists()) ? favSnap.val() || {} : {};

    if (!tplSnap.exists()) {
      cachedAll = [];
    } else {
      const templates = Object.entries(tplSnap.val()).map(([id, val], idx) => ({
        id,
        ...(val || {}),
        _tileSize: MOSAIC_PATTERN[(idx * 7 + (id.charCodeAt(0) || 0)) % MOSAIC_PATTERN.length]
      }));
      cachedAll = shuffle(templates);
    }

    isLoaded = true;
    loadStatus = "loaded";
  } catch (err) {
    console.error("[Explore] load failed:", err);
    loadStatus = "error";
  }
}

/* ============================================================
   MOSAIC FEED (RANDOM SIZES, ZERO TEXT ON TEMPLATES)
   ============================================================ */
function createFeedCard(t, index) {
  const size = getMosaicSize(t, index);
  const card = document.createElement("button");
  card.type = "button";
  card.className = `exp-feed-card exp-size-${size}`;
  card.setAttribute("aria-label", "Preview template");
  card.addEventListener("click", () => openPreview(t));

  const imgWrap = document.createElement("div");
  imgWrap.className = "exp-feed-img-wrap";

  const url = safeImageUrl(t.image);
  if (url) {
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("error", () => {
      img.remove();
      const fb = document.createElement("div");
      fb.className = "exp-feed-fallback";
      fb.appendChild(createSvg("image"));
      imgWrap.appendChild(fb);
    }, { once: true });
    imgWrap.appendChild(img);
  } else {
    const fb = document.createElement("div");
    fb.className = "exp-feed-fallback";
    fb.appendChild(createSvg("image"));
    imgWrap.appendChild(fb);
  }

  imgWrap.appendChild(createFavBtn(t.id, "exp-fav-feed"));
  card.appendChild(imgWrap);
  return card;
}

function renderFeed() {
  const wrap = document.getElementById("exp-feed");
  const errorEl = document.getElementById("exp-error");
  const emptyEl = document.getElementById("exp-no-results");
  if (!wrap) return;

  if (feedObserver) { feedObserver.disconnect(); feedObserver = null; }
  if (errorEl) errorEl.style.display = "none";
  wrap.replaceChildren();
  renderSorts();

  if (cachedAll.length === 0) {
    if (emptyEl) emptyEl.style.display = "none";
    const empty = document.createElement("div");
    empty.className = "exp-empty";
    empty.textContent = "No templates available yet.";
    wrap.appendChild(empty);
    return;
  }

  const filtered = getFiltered();
  if (currentQuery && filtered.length === 0) {
    if (emptyEl) {
      emptyEl.style.display = "";
      const qEl = emptyEl.querySelector(".exp-no-results-q");
      if (qEl) qEl.textContent = currentQuery;
    }
    return;
  }
  if (emptyEl) emptyEl.style.display = "none";

  let rendered = 0;
  const sentinel = document.createElement("div");
  sentinel.className = "exp-sentinel";
  sentinel.setAttribute("aria-hidden", "true");

  const appendChunk = () => {
    const end = Math.min(rendered + CHUNK, filtered.length);
    for (; rendered < end; rendered++) {
      const card = createFeedCard(filtered[rendered], rendered);
      wrap.insertBefore(card, sentinel.parentNode ? sentinel : null);
    }
    if (rendered >= filtered.length) {
      if (feedObserver) { feedObserver.disconnect(); feedObserver = null; }
      sentinel.remove();
    }
  };

  wrap.appendChild(sentinel);
  appendChunk();

  if (rendered < filtered.length && "IntersectionObserver" in window) {
    feedObserver = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) appendChunk();
    }, { rootMargin: "600px 0px" });
    feedObserver.observe(sentinel);
  } else {
    while (rendered < filtered.length) appendChunk();
  }
}

/* ============================================================
   FULL-SCREEN DECK
   ============================================================ */
function renderDeck() {
  const wrap = document.getElementById("exp-deck");
  const errorEl = document.getElementById("exp-error");
  const emptyEl = document.getElementById("exp-no-results");
  if (!wrap) return;

  if (errorEl) errorEl.style.display = "none";

  const filtered = getFiltered();
  if (filtered.length === 0) {
    wrap.replaceChildren();
    if (currentQuery && emptyEl) {
      emptyEl.style.display = "";
      const qEl = emptyEl.querySelector(".exp-no-results-q");
      if (qEl) qEl.textContent = currentQuery;
    } else {
      if (emptyEl) emptyEl.style.display = "none";
      const empty = document.createElement("div");
      empty.className = "exp-empty";
      empty.textContent = "No templates available yet.";
      wrap.appendChild(empty);
    }
    return;
  }
  if (emptyEl) emptyEl.style.display = "none";

  if (deckIndex >= filtered.length) deckIndex = 0;
  if (deckIndex < 0) deckIndex = filtered.length - 1;

  const t = filtered[deckIndex];
  wrap.replaceChildren();

  const topbar = document.createElement("div");
  topbar.className = "exp-deck-topbar";

  const counter = document.createElement("div");
  counter.className = "exp-deck-progress";
  counter.setAttribute("aria-live", "polite");
  counter.textContent = `${deckIndex + 1} / ${filtered.length}`;

  const topActions = document.createElement("div");
  topActions.className = "exp-deck-top-actions";

  const favBtn = createFavBtn(t.id, "exp-deck-hud-btn");
  const zoomBtn = document.createElement("button");
  zoomBtn.type = "button";
  zoomBtn.className = "exp-deck-hud-btn";
  zoomBtn.setAttribute("aria-label", "Toggle fit or full cover");
  zoomBtn.appendChild(createSvg("expand"));

  const exitBtn = document.createElement("button");
  exitBtn.type = "button";
  exitBtn.className = "exp-deck-hud-btn";
  exitBtn.setAttribute("aria-label", "Exit full-screen deck");
  exitBtn.appendChild(createSvg("close"));

  topActions.append(favBtn, zoomBtn, exitBtn);
  topbar.append(counter, topActions);

  const stage = document.createElement("div");
  stage.className = "exp-deck-stage";
  stage.id = "exp-deck-stage";

  const url = safeImageUrl(t.image);
  if (url) {
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    img.className = "exp-deck-img";
    img.decoding = "async";
    img.addEventListener("click", () => openPreview(t));
    stage.appendChild(img);
  } else {
    const fb = document.createElement("div");
    fb.className = "exp-feed-fallback";
    fb.appendChild(createSvg("image"));
    stage.appendChild(fb);
  }

  const dock = document.createElement("div");
  dock.className = "exp-deck-dock";

  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "exp-deck-nav-btn";
  prevBtn.setAttribute("aria-label", "Previous template");
  prevBtn.appendChild(createSvg("chevronLeft"));

  const useBtn = document.createElement("button");
  useBtn.type = "button";
  useBtn.className = "exp-deck-use-btn";
  useBtn.append("Use this prompt", createSvg("arrowRight"));
  useBtn.addEventListener("click", () => goToGenerate(t.id));

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "exp-deck-nav-btn";
  nextBtn.setAttribute("aria-label", "Next template");
  nextBtn.appendChild(createSvg("chevronRight"));

  dock.append(prevBtn, useBtn, nextBtn);
  wrap.append(topbar, stage, dock);

  zoomBtn.addEventListener("click", () => {
    stage.classList.toggle("cover");
    zoomBtn.replaceChildren(createSvg(stage.classList.contains("cover") ? "compress" : "expand"));
  });
  exitBtn.addEventListener("click", () => setMode("feed"));
  prevBtn.addEventListener("click", deckPrev);
  nextBtn.addEventListener("click", deckNext);

  stage.addEventListener("touchstart", (e) => {
    swipeTouchStartX = e.touches[0].clientX;
  }, { passive: true });
  stage.addEventListener("touchend", (e) => {
    const delta = e.changedTouches[0].clientX - swipeTouchStartX;
    if (Math.abs(delta) > 60) {
      if (delta > 0) deckPrev();
      else deckNext();
    }
  }, { passive: true });

  if (deckKeyHandler) document.removeEventListener("keydown", deckKeyHandler);
  deckKeyHandler = (e) => {
    if (mode !== "deck" || previewNode) return;
    const tag = (document.activeElement?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || document.activeElement?.isContentEditable) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); deckPrev(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); deckNext(); }
    else if (e.key === "Escape") { e.preventDefault(); setMode("feed"); }
  };
  document.addEventListener("keydown", deckKeyHandler);
}

function deckNext() {
  const filtered = getFiltered();
  if (filtered.length === 0) return;
  deckIndex = (deckIndex + 1) % filtered.length;
  renderDeck();
}

function deckPrev() {
  const filtered = getFiltered();
  if (filtered.length === 0) return;
  deckIndex = (deckIndex - 1 + filtered.length) % filtered.length;
  renderDeck();
}

/* ============================================================
   MODE SWITCHING
   ============================================================ */
function setMode(next) {
  mode = next;
  setDeckFullscreenLock(mode === "deck");

  const feed = document.getElementById("exp-feed");
  const deck = document.getElementById("exp-deck");
  const feedBtn = document.getElementById("exp-mode-feed");
  const deckBtn = document.getElementById("exp-mode-deck");

  if (feed) feed.style.display = mode === "feed" ? "" : "none";
  if (deck) deck.style.display = mode === "deck" ? "" : "none";

  if (feedBtn) {
    feedBtn.classList.toggle("active", mode === "feed");
    feedBtn.setAttribute("aria-selected", String(mode === "feed"));
  }
  if (deckBtn) {
    deckBtn.classList.toggle("active", mode === "deck");
    deckBtn.setAttribute("aria-selected", String(mode === "deck"));
  }

  const parts = [];
  if (currentQuery) parts.push(`q=${encodeURIComponent(currentQuery)}`);
  if (mode === "deck") parts.push("mode=deck");
  const nextHash = parts.length ? `explore?${parts.join("&")}` : "explore";
  if (window.location.hash.slice(1) !== nextHash) {
    history.replaceState(null, "", `#/${nextHash}`);
  }

  if (mode === "feed") {
    if (deckKeyHandler) { document.removeEventListener("keydown", deckKeyHandler); deckKeyHandler = null; }
    renderFeed();
  } else {
    renderDeck();
  }
}

/* ============================================================
   FULL-SCREEN PREVIEW
   ============================================================ */
function openPreview(t) {
  closePreview();

  const overlay = document.createElement("div");
  overlay.className = "exp-fullscreen-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Full-screen template preview");

  const topBar = document.createElement("div");
  topBar.className = "exp-fs-topbar";

  const favBtn = createFavBtn(t.id, "exp-fav-fs");
  const zoomBtn = document.createElement("button");
  zoomBtn.type = "button";
  zoomBtn.className = "exp-fs-icon-btn";
  zoomBtn.setAttribute("aria-label", "Toggle fit or full cover");
  zoomBtn.appendChild(createSvg("expand"));

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "exp-fs-icon-btn";
  closeBtn.setAttribute("aria-label", "Close preview");
  closeBtn.appendChild(createSvg("close"));

  topBar.append(favBtn, zoomBtn, closeBtn);

  const stage = document.createElement("div");
  stage.className = "exp-fs-stage";

  const url = safeImageUrl(t.image);
  if (url) {
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    img.className = "exp-fs-img";
    img.addEventListener("click", () => {
      stage.classList.toggle("cover");
      zoomBtn.replaceChildren(createSvg(stage.classList.contains("cover") ? "compress" : "expand"));
    });
    stage.appendChild(img);
  } else {
    const fb = document.createElement("div");
    fb.className = "exp-feed-fallback";
    fb.appendChild(createSvg("image"));
    stage.appendChild(fb);
  }

  const bottomBar = document.createElement("div");
  bottomBar.className = "exp-fs-bottombar";

  const useBtn = document.createElement("button");
  useBtn.type = "button";
  useBtn.className = "exp-fs-use-btn";
  useBtn.append("Use this prompt", createSvg("arrowRight"));
  useBtn.addEventListener("click", () => goToGenerate(t.id));
  bottomBar.appendChild(useBtn);

  overlay.append(topBar, stage, bottomBar);

  zoomBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    stage.classList.toggle("cover");
    zoomBtn.replaceChildren(createSvg(stage.classList.contains("cover") ? "compress" : "expand"));
  });

  closeBtn.addEventListener("click", closePreview);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closePreview();
  });

  previewKeyHandler = (e) => {
    if (e.key === "Escape") closePreview();
  };
  document.addEventListener("keydown", previewKeyHandler);

  document.body.appendChild(overlay);
  previewNode = overlay;
  document.body.style.overflow = "hidden";

  requestAnimationFrame(() => closeBtn.focus());
}

function closePreview() {
  if (previewKeyHandler) {
    document.removeEventListener("keydown", previewKeyHandler);
    previewKeyHandler = null;
  }
  if (previewNode && previewNode.parentNode) {
    previewNode.parentNode.removeChild(previewNode);
  }
  previewNode = null;
  if (mode !== "deck") document.body.style.overflow = "";
}

/* ============================================================
   SEARCH — debounced, URL-synced
   ============================================================ */
function syncQueryToUrl(q) {
  const parts = [];
  if (q) parts.push(`q=${encodeURIComponent(q)}`);
  if (mode === "deck") parts.push("mode=deck");
  const nextHash = parts.length ? `explore?${parts.join("&")}` : "explore";
  if (window.location.hash.slice(1) !== nextHash) {
    history.replaceState(null, "", `#/${nextHash}`);
  }
}

function handleSearchInput(value) {
  currentQuery = value.trim().toLowerCase();
  syncQueryToUrl(currentQuery);

  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => {
    if (loadStatus === "loaded") {
      if (mode === "feed") renderFeed();
      else { deckIndex = 0; renderDeck(); }
    } else if (loadStatus === "error") {
      renderError();
    }
  }, 180);
}

/* ============================================================
   DELAYED SHIMMER / ERROR
   ============================================================ */
function renderSkeletonsNow() {
  const feed = document.getElementById("exp-feed");
  const deck = document.getElementById("exp-deck");
  const errorEl = document.getElementById("exp-error");
  const emptyEl = document.getElementById("exp-no-results");
  if (errorEl) errorEl.style.display = "none";
  if (emptyEl) emptyEl.style.display = "none";

  if (feed && mode === "feed") {
    feed.replaceChildren();
    for (let i = 0; i < 10; i++) {
      const size = MOSAIC_PATTERN[i % MOSAIC_PATTERN.length];
      const s = document.createElement("div");
      s.className = `exp-skeleton shimmer-card exp-size-${size}`;
      s.setAttribute("aria-hidden", "true");
      feed.appendChild(s);
    }
  }
  if (deck && mode === "deck") {
    deck.replaceChildren();
    const s = document.createElement("div");
    s.className = "exp-deck-skeleton shimmer-card";
    s.setAttribute("aria-hidden", "true");
    deck.appendChild(s);
  }
}

function scheduleSkeletons(signal) {
  let shown = false;
  const timer = setTimeout(() => {
    if (signal?.aborted) return;
    const target = mode === "deck" ? document.getElementById("exp-deck") : document.getElementById("exp-feed");
    if (!target || target.childElementCount > 0) return;
    shown = true;
    renderSkeletonsNow();
  }, SKELETON_DELAY_MS);

  const cancel = () => {
    clearTimeout(timer);
    if (!shown) {
      const target = mode === "deck" ? document.getElementById("exp-deck") : document.getElementById("exp-feed");
      if (target) target.replaceChildren();
    }
  };
  signal?.addEventListener("abort", cancel, { once: true });
  return cancel;
}

function renderError() {
  const feed = document.getElementById("exp-feed");
  const deck = document.getElementById("exp-deck");
  const errorEl = document.getElementById("exp-error");
  const emptyEl = document.getElementById("exp-no-results");
  if (feed) feed.replaceChildren();
  if (deck) deck.replaceChildren();
  if (emptyEl) emptyEl.style.display = "none";
  if (errorEl) errorEl.style.display = "";
}

/* ============================================================
   VIEW DEFINITION
   ============================================================ */
export default {
  title: "Explore — IKLens",

  template: () => `
    <section class="explore-container" id="explore-view" data-view="explore">
      <div class="exp-header">
        <div>
          <h1>Explore</h1>
          <p>Visual discovery for your next prompt.</p>
        </div>
        <div class="exp-header-actions">
          <button type="button" id="exp-shuffle" class="exp-shuffle-btn" aria-label="Shuffle templates">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <span>Shuffle</span>
          </button>
          <div class="exp-mode-toggle" role="tablist" aria-label="View mode">
            <button type="button" id="exp-mode-feed" class="exp-mode-btn active" role="tab" aria-selected="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
                <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
              </svg>
              <span>Feed</span>
            </button>
            <button type="button" id="exp-mode-deck" class="exp-mode-btn" role="tab" aria-selected="false">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 12h6M12 9v6"/>
              </svg>
              <span>Deck</span>
            </button>
          </div>
        </div>
      </div>

      <div class="exp-search-wrap">
        <svg class="exp-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <circle cx="11" cy="11" r="7"></circle>
          <path d="M21 21l-4.3-4.3" stroke-linecap="round"></path>
        </svg>
        <input
          type="search"
          id="exp-search"
          class="exp-search-input"
          placeholder="Search prompts…"
          autocomplete="off"
          spellcheck="false"
          aria-label="Search templates"
        />
        <button type="button" id="exp-search-clear" class="exp-search-clear" aria-label="Clear search" hidden>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M18 6L6 18M6 6l12 12" stroke-linecap="round"/>
          </svg>
        </button>
      </div>

      <div class="exp-chips" id="exp-sorts" role="tablist" aria-label="Sort templates">
        <button type="button" class="exp-chip active" data-sort="foryou" role="tab" aria-selected="true">For you</button>
        <button type="button" class="exp-chip" data-sort="trending" role="tab" aria-selected="false">Trending</button>
        <button type="button" class="exp-chip" data-sort="favorites" role="tab" aria-selected="false">Most saved</button>
        <button type="button" class="exp-chip" data-sort="new" role="tab" aria-selected="false">New</button>
      </div>

      <div class="exp-error" id="exp-error" style="display:none;" role="alert">
        <div class="exp-error-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
            <line x1="12" y1="9" x2="12" y2="13"/>
            <line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
        </div>
        <div class="exp-error-body">
          <h3>Couldn't load templates</h3>
          <p>Check your connection and try again.</p>
          <button type="button" class="btn btn-primary exp-retry-btn" id="exp-retry">Retry</button>
        </div>
      </div>

      <div class="exp-no-results" id="exp-no-results" style="display:none;">
        <div class="exp-no-results-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="7"/>
            <path d="M21 21l-4.3-4.3"/>
          </svg>
        </div>
        <h3>No results for "<span class="exp-no-results-q"></span>"</h3>
        <p>Try a different word or clear your search.</p>
        <button type="button" class="btn btn-ghost" id="exp-clear-search-empty">Clear search</button>
      </div>

      <div class="exp-feed" id="exp-feed" aria-live="polite"></div>
      <div class="exp-deck" id="exp-deck" style="display:none;" aria-live="polite"></div>
    </section>
  `,

  styles: `
    html.exp-deck-locked .dash-header,
    html.exp-deck-locked .dash-bottom-nav,
    body.exp-deck-locked .dash-header,
    body.exp-deck-locked .dash-bottom-nav {
      display: none !important;
    }
    html.exp-deck-locked .dash-wrapper,
    body.exp-deck-locked .dash-wrapper {
      padding: 0 !important;
    }
    html.exp-deck-locked .dash-main,
    body.exp-deck-locked .dash-main {
      max-width: none !important;
      padding: 0 !important;
    }
    body.exp-deck-locked .explore-container {
      max-width: none;
      padding: 0;
    }
    body.exp-deck-locked .exp-header,
    body.exp-deck-locked .exp-search-wrap,
    body.exp-deck-locked .exp-chips {
      display: none;
    }

    .explore-container {
      width: 100%;
      max-width: 1280px;
      margin: 0 auto;
      padding: 10px 0 44px;
    }

    /* Header */
    .exp-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 18px;
      flex-wrap: wrap;
    }
    .exp-header h1 {
      font-size: 1.8rem;
      font-weight: 800;
      letter-spacing: -0.025em;
      color: var(--dash-text-primary);
    }
    .exp-header p {
      color: var(--dash-text-secondary);
      font-size: 0.94rem;
      margin-top: 4px;
    }

    .exp-header-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .exp-mode-toggle {
      display: inline-flex;
      background: var(--dash-surface);
      border: 1px solid var(--dash-border);
      border-radius: 999px;
      padding: 3px;
      gap: 2px;
      backdrop-filter: blur(12px);
    }
    .exp-mode-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 7px 14px;
      border: 0;
      background: transparent;
      border-radius: 999px;
      font: inherit;
      font-size: 0.82rem;
      font-weight: 600;
      color: var(--dash-text-secondary);
      cursor: pointer;
      transition: background 0.2s, color 0.2s, box-shadow 0.2s;
    }
    .exp-mode-btn svg { width: 14px; height: 14px; }
    .exp-mode-btn.active {
      background: var(--dash-gradient);
      color: #fff;
      box-shadow: 0 4px 16px rgba(0, 210, 255, 0.22);
    }
    .exp-mode-btn:hover:not(.active) { color: var(--dash-text-primary); }

    .exp-shuffle-btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 9px 16px;
      border-radius: 999px;
      border: 1px solid var(--dash-border);
      background: var(--dash-surface);
      color: var(--dash-text-primary);
      font: inherit;
      font-size: 0.84rem;
      font-weight: 600;
      cursor: pointer;
      backdrop-filter: blur(12px);
      transition: transform 0.2s ease, border-color 0.2s ease, background 0.2s ease;
    }
    .exp-shuffle-btn svg { width: 15px; height: 15px; color: var(--dash-cyan); }
    .exp-shuffle-btn:hover {
      background: var(--dash-surface-elevated);
      border-color: rgba(0, 210, 255, 0.36);
      transform: translateY(-1px);
    }

    /* Search */
    .exp-search-wrap {
      position: relative;
      display: flex;
      align-items: center;
      margin-bottom: 14px;
    }
    .exp-search-icon {
      position: absolute;
      left: 14px;
      width: 18px;
      height: 18px;
      color: var(--dash-text-muted);
      pointer-events: none;
    }
    .exp-search-input {
      width: 100%;
      padding: 12px 44px 12px 42px;
      background: var(--dash-surface);
      border: 1px solid var(--dash-border);
      border-radius: 16px;
      color: var(--dash-text-primary);
      font-size: 0.95rem;
      font-family: inherit;
      outline: none;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
      transition: border-color 0.2s, box-shadow 0.2s;
    }
    .exp-search-input::placeholder { color: var(--dash-text-muted); }
    .exp-search-input:focus {
      border-color: rgba(0, 210, 255, 0.5);
      box-shadow: 0 0 0 3px rgba(0, 210, 255, 0.12);
    }
    .exp-search-input::-webkit-search-cancel-button { display: none; }
    .exp-search-clear {
      position: absolute;
      right: 10px;
      width: 30px;
      height: 30px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 0;
      background: transparent;
      border-radius: 50%;
      color: var(--dash-text-secondary);
      cursor: pointer;
    }
    .exp-search-clear svg { width: 15px; height: 15px; }
    .exp-search-clear:hover { background: rgba(255, 255, 255, 0.08); color: var(--dash-text-primary); }

    /* Sort chips */
    .exp-chips {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
      padding: 2px 2px 18px;
    }
    .exp-chips::-webkit-scrollbar { display: none; }
    .exp-chip {
      flex: none;
      font: inherit;
      font-size: 0.84rem;
      font-weight: 600;
      cursor: pointer;
      padding: 8px 16px;
      border-radius: 999px;
      color: var(--dash-text-secondary);
      background: var(--dash-surface);
      border: 1px solid var(--dash-border);
      transition: background 0.2s, color 0.2s, border-color 0.2s, box-shadow 0.2s;
    }
    .exp-chip:hover { color: var(--dash-text-primary); border-color: rgba(0, 210, 255, 0.28); }
    .exp-chip.active {
      color: #fff;
      background: var(--dash-gradient);
      border-color: rgba(255, 255, 255, 0.14);
      box-shadow: 0 6px 20px rgba(0, 210, 255, 0.2), 0 4px 14px rgba(138, 43, 226, 0.28);
    }

    /* Mosaic Grid */
    .exp-feed {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-auto-rows: 112px;
      grid-auto-flow: dense;
      gap: 12px;
    }
    @media (min-width: 640px) {
      .exp-feed { grid-template-columns: repeat(3, minmax(0, 1fr)); grid-auto-rows: 132px; gap: 14px; }
    }
    @media (min-width: 1024px) {
      .exp-feed { grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 142px; gap: 16px; }
    }

    .exp-feed-card {
      position: relative;
      display: block;
      padding: 0;
      border-radius: 18px;
      overflow: hidden;
      background: var(--dash-surface-elevated);
      border: 1px solid var(--dash-border);
      cursor: pointer;
      grid-column: span 1;
      grid-row: span 2;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.34);
      transition: transform 0.24s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.24s ease, box-shadow 0.24s ease;
    }
    .exp-size-normal { grid-column: span 1; grid-row: span 2; }
    .exp-size-tall   { grid-column: span 1; grid-row: span 3; }
    .exp-size-wide   { grid-column: span 2; grid-row: span 2; }
    .exp-size-featured { grid-column: span 2; grid-row: span 3; }

    .exp-feed-card:hover {
      transform: translateY(-3px);
      border-color: rgba(0, 210, 255, 0.38);
      box-shadow: 0 18px 36px rgba(0, 0, 0, 0.48), 0 0 24px rgba(0, 210, 255, 0.12);
    }
    .exp-feed-card:focus-visible { outline: 2px solid var(--dash-cyan); outline-offset: 2px; }

    .exp-feed-img-wrap { position: absolute; inset: 0; }
    .exp-feed-img-wrap img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
      transition: transform 0.45s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .exp-feed-card:hover .exp-feed-img-wrap img { transform: scale(1.05); }

    .exp-feed-fallback {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--dash-text-muted);
      background: var(--dash-surface-elevated);
    }
    .exp-feed-fallback svg { width: 32px; height: 32px; }
    .exp-sentinel { grid-column: 1 / -1; height: 1px; }

    /* Favorite Button */
    .exp-fav-btn {
      position: absolute;
      top: 10px;
      right: 10px;
      z-index: 10;
      width: 34px;
      height: 34px;
      border-radius: 50%;
      background: rgba(7, 10, 18, 0.72);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      border: 1px solid rgba(255, 255, 255, 0.16);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      box-shadow: 0 6px 16px rgba(0, 0, 0, 0.38);
      transition: background 0.2s, transform 0.2s, border-color 0.2s;
    }
    .exp-fav-btn:hover {
      background: rgba(15, 20, 32, 0.92);
      border-color: rgba(0, 210, 255, 0.45);
      transform: scale(1.08);
    }
    .exp-fav-btn svg {
      width: 16px;
      height: 16px;
      fill: transparent;
      color: #fff;
      transition: fill 0.2s, color 0.2s;
    }
    .exp-fav-btn.active {
      background: rgba(239, 68, 68, 0.24);
      border-color: rgba(248, 113, 113, 0.65);
    }
    .exp-fav-btn.active svg { fill: #ef4444; color: #ef4444; }

    /* Full-Screen Deck */
    .exp-deck {
      position: fixed;
      inset: 0;
      z-index: 2400;
      width: 100vw;
      height: 100vh;
      height: 100dvh;
      background:
        radial-gradient(ellipse 60% 40% at 15% 0%, rgba(0, 210, 255, 0.14), transparent 68%),
        radial-gradient(ellipse 60% 40% at 85% 100%, rgba(138, 43, 226, 0.16), transparent 68%),
        #04060b;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: max(14px, env(safe-area-inset-top)) 16px max(18px, env(safe-area-inset-bottom));
      overflow: hidden;
    }

    .exp-deck-topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      z-index: 2;
    }

    .exp-deck-progress {
      padding: 7px 14px;
      border-radius: 999px;
      font-size: 0.82rem;
      font-weight: 700;
      letter-spacing: 0.04em;
      color: #e6fbff;
      background: rgba(12, 16, 26, 0.78);
      backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.14);
    }

    .exp-deck-top-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .exp-deck-hud-btn {
      position: static;
      width: 44px;
      height: 44px;
      border-radius: 50%;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(12, 16, 26, 0.82);
      backdrop-filter: blur(12px);
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: transform 0.18s ease, border-color 0.18s ease, background 0.18s ease;
    }
    .exp-deck-hud-btn svg { width: 18px; height: 18px; }
    .exp-deck-hud-btn:hover {
      border-color: var(--dash-cyan);
      background: rgba(0, 210, 255, 0.14);
      transform: translateY(-1px);
    }

    .exp-deck-stage {
      flex: 1;
      min-height: 0;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 14px 0;
      overflow: hidden;
    }

    .exp-deck-img {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      border-radius: 20px;
      box-shadow: 0 28px 72px rgba(0, 0, 0, 0.72), 0 0 36px rgba(0, 210, 255, 0.08);
      cursor: zoom-in;
      animation: expDeckIn 0.28s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .exp-deck-stage.cover .exp-deck-img {
      width: 100%;
      height: 100%;
      max-width: none;
      max-height: none;
      object-fit: cover;
    }
    @keyframes expDeckIn {
      from { opacity: 0; transform: scale(0.975); }
      to   { opacity: 1; transform: scale(1); }
    }

    .exp-deck-dock {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
      z-index: 2;
    }

    .exp-deck-nav-btn {
      width: 52px;
      height: 52px;
      border-radius: 50%;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(12, 16, 26, 0.84);
      backdrop-filter: blur(14px);
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: transform 0.18s ease, border-color 0.18s ease, background 0.18s ease;
    }
    .exp-deck-nav-btn svg { width: 20px; height: 20px; }
    .exp-deck-nav-btn:hover {
      border-color: var(--dash-cyan);
      background: rgba(0, 210, 255, 0.14);
      transform: translateY(-1px);
    }

    .exp-deck-use-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 9px;
      min-height: 52px;
      padding: 0 26px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: var(--dash-gradient);
      color: #fff;
      font: inherit;
      font-size: 0.96rem;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 12px 32px rgba(0, 210, 255, 0.24), 0 8px 24px rgba(138, 43, 226, 0.34);
      transition: transform 0.18s ease, box-shadow 0.18s ease;
    }
    .exp-deck-use-btn svg { width: 18px; height: 18px; }
    .exp-deck-use-btn:hover { transform: translateY(-2px); }

    .exp-deck-skeleton {
      flex: 1;
      width: 100%;
      max-width: 720px;
      margin: 24px auto;
      border-radius: 22px;
      border: 1px solid rgba(255, 255, 255, 0.06);
      background: rgba(16, 21, 33, 0.85);
      position: relative;
      overflow: hidden;
    }

    /* Delayed shimmer */
    .exp-skeleton {
      position: relative;
      border-radius: 18px;
      border: 1px solid rgba(255, 255, 255, 0.06);
      background: rgba(16, 21, 33, 0.85);
      overflow: hidden;
      grid-column: span 1;
      grid-row: span 2;
    }
    .exp-skeleton.exp-size-tall { grid-row: span 3; }
    .exp-skeleton.exp-size-wide { grid-column: span 2; grid-row: span 2; }
    .exp-skeleton.exp-size-featured { grid-column: span 2; grid-row: span 3; }

    .shimmer-card::after {
      content: "";
      position: absolute;
      inset: 0;
      transform: translateX(-100%);
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.07), rgba(0, 210, 255, 0.06), transparent);
      animation: expShimmer 1.5s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    }
    @keyframes expShimmer { 100% { transform: translateX(100%); } }

    /* Error & Empty */
    .exp-error {
      display: flex;
      align-items: flex-start;
      gap: 14px;
      padding: 20px;
      margin-bottom: 24px;
      background: rgba(248, 113, 113, 0.08);
      border: 1px solid rgba(248, 113, 113, 0.25);
      border-radius: 16px;
    }
    .exp-error-icon { width: 24px; height: 24px; color: #f87171; flex: none; }
    .exp-error-body h3 { font-size: 1rem; font-weight: 700; margin-bottom: 4px; }
    .exp-error-body p { font-size: 0.875rem; color: var(--dash-text-secondary); margin-bottom: 12px; }
    .exp-retry-btn { min-height: 38px; padding: 6px 18px; font-size: 0.875rem; }

    .exp-no-results {
      text-align: center;
      padding: 52px 20px;
      color: var(--dash-text-secondary);
      border: 1px dashed var(--dash-border);
      border-radius: 18px;
    }
    .exp-no-results-icon {
      width: 46px; height: 46px; margin: 0 auto 12px; border-radius: 14px;
      display: flex; align-items: center; justify-content: center;
      color: var(--dash-cyan); background: rgba(0, 210, 255, 0.1);
    }
    .exp-no-results-icon svg { width: 22px; height: 22px; }
    .exp-no-results h3 { font-size: 1.05rem; font-weight: 700; color: var(--dash-text-primary); margin-bottom: 6px; }
    .exp-no-results p { font-size: 0.875rem; margin-bottom: 18px; }

    .exp-empty {
      grid-column: 1 / -1;
      padding: 44px 20px;
      text-align: center;
      color: var(--dash-text-muted);
      font-size: 0.92rem;
      border: 1px dashed var(--dash-border);
      border-radius: 18px;
    }

    /* Full-Screen Preview */
    .exp-fullscreen-overlay {
      position: fixed;
      inset: 0;
      z-index: 3000;
      background: rgba(4, 6, 11, 0.97);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: max(14px, env(safe-area-inset-top)) 16px max(18px, env(safe-area-inset-bottom));
      animation: expFadeIn 0.2s ease-out;
    }
    @keyframes expFadeIn { from { opacity: 0; } to { opacity: 1; } }

    .exp-fs-topbar {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 10px;
      z-index: 2;
    }
    .exp-fs-icon-btn,
    .exp-fav-fs {
      width: 44px;
      height: 44px;
      border-radius: 50%;
      position: static;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(15, 20, 32, 0.82);
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .exp-fs-icon-btn svg { width: 18px; height: 18px; }
    .exp-fs-icon-btn:hover { border-color: var(--dash-cyan); background: rgba(0, 210, 255, 0.14); }

    .exp-fs-stage {
      flex: 1;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px 0;
      overflow: hidden;
    }
    .exp-fs-img {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      border-radius: 16px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);
      cursor: zoom-in;
    }
    .exp-fs-stage.cover .exp-fs-img {
      width: 100%;
      height: 100%;
      max-width: none;
      max-height: none;
      object-fit: cover;
      cursor: zoom-out;
    }

    .exp-fs-bottombar {
      display: flex;
      justify-content: center;
      z-index: 2;
    }
    .exp-fs-use-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 9px;
      min-height: 50px;
      padding: 0 28px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: var(--dash-gradient);
      color: #fff;
      font: inherit;
      font-size: 0.96rem;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 12px 32px rgba(0, 210, 255, 0.25), 0 8px 24px rgba(138, 43, 226, 0.35);
      transition: transform 0.18s ease, box-shadow 0.18s ease;
    }
    .exp-fs-use-btn svg { width: 18px; height: 18px; }
    .exp-fs-use-btn:hover { transform: translateY(-2px); }

    @media (prefers-reduced-motion: reduce) {
      .exp-feed-card:hover .exp-feed-img-wrap img { transform: none; }
      .shimmer-card::after, .exp-deck-img, .exp-fullscreen-overlay { animation: none; }
    }
  `,

  async init(params = {}) {
    if (controller) controller.abort();
    controller = new AbortController();
    const { signal } = controller;

    currentQuery = (params.q || "").trim().toLowerCase();
    mode = params.mode === "deck" ? "deck" : "feed";
    deckIndex = 0;
    sortBy = ["foryou", "trending", "favorites", "new"].includes(params.sort) ? params.sort : "foryou";

    setDeckFullscreenLock(mode === "deck");

    const sortsEl = document.getElementById("exp-sorts");
    if (sortsEl) {
      sortsEl.addEventListener("click", (e) => {
        const sb = e.target.closest("[data-sort]");
        if (!sb) return;
        sortBy = sb.dataset.sort;
        deckIndex = 0;
        if (mode === "feed") renderFeed();
        else renderDeck();
      }, { signal });
    }

    const searchInput = document.getElementById("exp-search");
    const searchClear = document.getElementById("exp-search-clear");
    const retryBtn = document.getElementById("exp-retry");
    const clearEmptyBtn = document.getElementById("exp-clear-search-empty");
    const feedBtn = document.getElementById("exp-mode-feed");
    const deckBtn = document.getElementById("exp-mode-deck");
    const shuffleBtn = document.getElementById("exp-shuffle");

    if (feedBtn) feedBtn.addEventListener("click", () => setMode("feed"), { signal });
    if (deckBtn) deckBtn.addEventListener("click", () => setMode("deck"), { signal });

    if (shuffleBtn) {
      shuffleBtn.addEventListener("click", () => {
        if (loadStatus !== "loaded") return;
        cachedAll = shuffle(cachedAll);
        deckIndex = 0;
        if (mode === "feed") renderFeed();
        else renderDeck();
      }, { signal });
    }

    if (searchInput) {
      searchInput.value = params.q || "";
      if (searchClear) searchClear.hidden = !currentQuery;

      searchInput.addEventListener("input", (e) => {
        const v = e.target.value;
        if (searchClear) searchClear.hidden = !v;
        handleSearchInput(v);
      }, { signal });

      const keyHandler = (e) => {
        if (mode === "deck") return;
        if (e.key === "/" && document.activeElement !== searchInput) {
          const tag = (document.activeElement?.tagName || "").toLowerCase();
          if (tag === "input" || tag === "textarea" || document.activeElement?.isContentEditable) return;
          e.preventDefault();
          searchInput.focus();
        }
      };
      document.addEventListener("keydown", keyHandler);
      this._searchKeyHandler = keyHandler;
    }

    if (searchClear) {
      searchClear.addEventListener("click", () => {
        if (searchInput) { searchInput.value = ""; searchInput.focus(); }
        searchClear.hidden = true;
        handleSearchInput("");
      }, { signal });
    }

    if (clearEmptyBtn) {
      clearEmptyBtn.addEventListener("click", () => {
        if (searchInput) { searchInput.value = ""; searchInput.focus(); }
        if (searchClear) searchClear.hidden = true;
        handleSearchInput("");
      }, { signal });
    }

    if (retryBtn) {
      retryBtn.addEventListener("click", async () => {
        isLoaded = false;
        loadStatus = "idle";
        renderSkeletonsNow();
        const localCtrl = new AbortController();
        controller = localCtrl;
        await loadData(localCtrl.signal);
        if (localCtrl.signal.aborted) return;
        if (loadStatus === "error") renderError();
        else setMode(mode);
      }, { signal });
    }

    const feed = document.getElementById("exp-feed");
    const deck = document.getElementById("exp-deck");
    if (feed) feed.style.display = mode === "feed" ? "" : "none";
    if (deck) deck.style.display = mode === "deck" ? "" : "none";
    if (feedBtn) {
      feedBtn.classList.toggle("active", mode === "feed");
      feedBtn.setAttribute("aria-selected", String(mode === "feed"));
    }
    if (deckBtn) {
      deckBtn.classList.toggle("active", mode === "deck");
      deckBtn.setAttribute("aria-selected", String(mode === "deck"));
    }

    if (isLoaded && loadStatus === "loaded") {
      if (auth.currentUser) {
        get(ref(database, `favorites/${auth.currentUser.uid}`)).then((favSnap) => {
          if (signal.aborted) return;
          userFavorites = favSnap.exists() ? favSnap.val() || {} : {};
          document.querySelectorAll(".exp-fav-btn").forEach((btn) => {
            const active = !!userFavorites[btn.dataset.id];
            btn.classList.toggle("active", active);
            btn.setAttribute("aria-pressed", String(active));
            btn.setAttribute("aria-label", active ? "Remove from saved" : "Save template");
          });
        }).catch(() => {});
      }
      if (mode === "feed") renderFeed();
      else renderDeck();
      return;
    }

    if (loadStatus === "error" && cachedAll.length === 0) {
      renderError();
      return;
    }

    const cancelSkeleton = scheduleSkeletons(signal);
    await loadData(signal);
    if (signal.aborted) return;
    cancelSkeleton();

    if (loadStatus === "error") renderError();
    else if (mode === "feed") renderFeed();
    else renderDeck();
  },

  dispose() {
    setDeckFullscreenLock(false);
    if (feedObserver) { feedObserver.disconnect(); feedObserver = null; }
    if (controller) { controller.abort(); controller = null; }
    if (this._searchKeyHandler) {
      document.removeEventListener("keydown", this._searchKeyHandler);
      this._searchKeyHandler = null;
    }
    if (deckKeyHandler) {
      document.removeEventListener("keydown", deckKeyHandler);
      deckKeyHandler = null;
    }
    clearTimeout(searchDebounce);
    closePreview();
  }
};