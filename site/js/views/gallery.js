import { getCatalog } from "../catalog.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { setFavorite } from "../favorites.js";
import { auth, database } from "../firebase-config.js";

const VALID_CATEGORIES = ["all", "male", "female", "kids", "couple", "flyer"];
const BATCH_SIZE = 16;
const MIN_LOAD_MORE_SPINNER_MS = 400;
const SKELETON_DELAY_MS = 140;

// Module-level state (persists across navigations for fast resume)
let allTemplates = [];
let filteredTemplates = [];
let visibleCount = 0;
let activeCategory = "all";
let currentUser = null;
let userFavorites = {};
let controller = null;
let listenersBound = false;

const $ = (id) => document.getElementById(id);
const safeImageUrl = (u) => (typeof u === "string" && u.trim()) ? u.trim() : "";

function shuffleArray(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function createSvg(type) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");

  if (type === "heart") {
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z");
    svg.appendChild(p);
    return svg;
  }

  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  const dList = type === "sparkles"
    ? [
        "M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z",
        "M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z"
      ]
    : [
        "M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
      ];

  dList.forEach((d) => {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  });
  return svg;
}

function renderSkeletons(count = BATCH_SIZE) {
  const grid = $("gal-template-grid");
  if (!grid) return;
  grid.style.display = "grid";
  grid.replaceChildren();
  for (let i = 0; i < count; i++) {
    const el = document.createElement("div");
    el.className = "gal-skeleton shimmer-card";
    el.setAttribute("aria-hidden", "true");
    grid.appendChild(el);
  }
}

function scheduleSkeletons(count = BATCH_SIZE, signal = null) {
  let shown = false;
  const timer = setTimeout(() => {
    if (signal?.aborted) return;
    const grid = $("gal-template-grid");
    if (!grid || grid.childElementCount > 0) return;
    shown = true;
    renderSkeletons(count);
  }, SKELETON_DELAY_MS);

  const cancel = () => {
    clearTimeout(timer);
    if (!shown) {
      const grid = $("gal-template-grid");
      if (grid) grid.replaceChildren();
    }
  };
  signal?.addEventListener("abort", cancel, { once: true });
  return cancel;
}

function makeFallback() {
  const fb = document.createElement("div");
  fb.className = "gal-card-fallback";
  fb.appendChild(createSvg("image"));
  return fb;
}

function renderVisible() {
  const grid = $("gal-template-grid");
  const emptyState = $("gal-empty");
  const loadMoreWrap = $("gal-load-more-wrap");
  if (!grid) return;

  grid.replaceChildren();
  if (filteredTemplates.length === 0) {
    grid.style.display = "none";
    if (emptyState) emptyState.style.display = "flex";
    if (loadMoreWrap) loadMoreWrap.style.display = "none";
    return;
  }
  grid.style.display = "grid";
  if (emptyState) emptyState.style.display = "none";

  const slice = filteredTemplates.slice(0, visibleCount);
  const signal = controller?.signal;

  for (const t of slice) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "gal-card";
    card.dataset.templateId = t.id;
    card.setAttribute("aria-label", `Open template ${t.name || "item"}`);
    card.addEventListener("click", () => {
      window.IKLensRouter?.navigate("generate", { template: t.id });
    }, signal ? { signal } : undefined);

    const url = safeImageUrl(t.image);
    if (url) {
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.src = url;
      img.addEventListener("error", () => {
        img.remove();
        card.prepend(makeFallback());
      }, { once: true });
      card.appendChild(img);
    } else {
      card.appendChild(makeFallback());
    }

    const favBtn = document.createElement("button");
    favBtn.type = "button";
    const isActive = !!userFavorites[t.id];
    favBtn.className = `gal-fav-btn ${isActive ? "active" : ""}`;
    favBtn.setAttribute("aria-pressed", String(isActive));
    favBtn.setAttribute("aria-label", isActive ? "Remove from saved" : "Save template");
    favBtn.appendChild(createSvg("heart"));

    favBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!currentUser) return;
      const wasFav = favBtn.classList.contains("active");
      const nextFav = !wasFav;

      favBtn.classList.toggle("active", nextFav);
      favBtn.setAttribute("aria-pressed", String(nextFav));
      favBtn.setAttribute("aria-label", nextFav ? "Remove from saved" : "Save template");
      if (nextFav) userFavorites[t.id] = true;
      else delete userFavorites[t.id];

      try {
        await setFavorite(t.id, nextFav);
      } catch {
        favBtn.classList.toggle("active", wasFav);
        favBtn.setAttribute("aria-pressed", String(wasFav));
        favBtn.setAttribute("aria-label", wasFav ? "Remove from saved" : "Save template");
        if (wasFav) userFavorites[t.id] = true;
        else delete userFavorites[t.id];
      }
    }, signal ? { signal } : undefined);

    card.appendChild(favBtn);
    grid.appendChild(card);
  }

  const hasMore = visibleCount < filteredTemplates.length;
  if (loadMoreWrap) loadMoreWrap.style.display = hasMore ? "flex" : "none";
}

function setActiveCategory(cat) {
  activeCategory = VALID_CATEGORIES.includes(cat) ? cat : "all";
  const bar = $("gal-filter-bar");
  bar?.querySelectorAll(".gal-filter-chip").forEach((chip) => {
    const isMatch = chip.dataset.category === activeCategory;
    chip.classList.toggle("active", isMatch);
    chip.setAttribute("aria-pressed", String(isMatch));
  });

  const filtered = activeCategory === "all"
    ? [...allTemplates]
    : allTemplates.filter((t) => t.category === activeCategory);
  filteredTemplates = shuffleArray(filtered);
  visibleCount = Math.min(BATCH_SIZE, filteredTemplates.length);
  renderVisible();
}

async function fetchTemplates() {
  try {
    const snap = await getCatalog();
    allTemplates = !snap.exists() ? [] : Object.entries(snap.val() || {})
      .map(([id, v]) => {
        if (!v || typeof v !== "object") return null;
        return {
          id,
          name: v.name || "",
          category: (v.category || "").toLowerCase(),
          image: v.image || "",
          prompt: v.prompt || ""
        };
      }).filter(Boolean);
  } catch (err) {
    console.warn("[Gallery] fetch failed:", err);
    window.IKLensApp?.toastError("Couldn't load templates. Check your connection and reload.");
    allTemplates = [];
  }
}

async function handleLoadMore() {
  const btn = $("gal-btn-load-more");
  const spinner = $("gal-load-spinner");
  const label = $("gal-load-more-label");
  if (!btn || visibleCount >= filteredTemplates.length) return;

  btn.disabled = true;
  if (spinner) spinner.style.display = "inline-block";
  if (label) label.textContent = "Loading";

  const start = Date.now();
  visibleCount = Math.min(visibleCount + BATCH_SIZE, filteredTemplates.length);
  renderVisible();
  await new Promise((r) => setTimeout(r, Math.max(0, MIN_LOAD_MORE_SPINNER_MS - (Date.now() - start))));

  btn.disabled = false;
  if (spinner) spinner.style.display = "none";
  if (label) label.textContent = "Load more";
}

function bindOnce() {
  if (listenersBound) return;
  listenersBound = true;

  $("gal-filter-bar")?.addEventListener("click", (event) => {
    const chip = event.target.closest(".gal-filter-chip");
    if (chip) setActiveCategory(chip.dataset.category);
  });

  $("gal-btn-load-more")?.addEventListener("click", handleLoadMore);
}

export default {
  title: "Gallery — IKLens",

  template: () => `
    <section class="gal-container" id="iklens-gallery-workspace" data-view="gallery">
      <nav class="gal-filter-bar" aria-label="Category filter options" id="gal-filter-bar">
        <button type="button" class="gal-filter-chip active" data-category="all" aria-pressed="true">All</button>
        <button type="button" class="gal-filter-chip" data-category="male" aria-pressed="false">Male</button>
        <button type="button" class="gal-filter-chip" data-category="female" aria-pressed="false">Female</button>
        <button type="button" class="gal-filter-chip" data-category="kids" aria-pressed="false">Kids</button>
        <button type="button" class="gal-filter-chip" data-category="couple" aria-pressed="false">Couple</button>
        <button type="button" class="gal-filter-chip" data-category="flyer" aria-pressed="false">Flyer</button>
      </nav>
      <main class="gal-grid" id="gal-template-grid" role="region" aria-live="polite"></main>
      <div class="gal-empty" id="gal-empty" style="display:none;">
        <div class="gal-empty-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z"></path>
            <path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z"></path>
          </svg>
        </div>
        <h3 class="gal-empty-title">No templates yet</h3>
        <p class="gal-empty-text">Check back soon — fresh prompts are on the way.</p>
      </div>
      <footer class="gal-load-more-wrap" id="gal-load-more-wrap" style="display:none;">
        <button type="button" class="gal-load-more-btn" id="gal-btn-load-more">
          <span id="gal-load-spinner" class="gal-spinner" style="display:none;"></span>
          <span id="gal-load-more-label">Load more</span>
        </button>
      </footer>
    </section>
  `,

  styles: `
    [data-view="gallery"] {
      --gal-bg: #05070c;
      --gal-surface: rgba(13, 17, 27, 0.84);
      --gal-surface-elevated: rgba(22, 28, 42, 0.92);
      --gal-border: rgba(255, 255, 255, 0.08);
      --gal-border-hover: rgba(0, 210, 255, 0.38);
      --gal-text-primary: #f5f7fb;
      --gal-text-secondary: #9aa8bd;
      --gal-text-muted: #64748b;
      --gal-cyan: #00d2ff;
      --gal-indigo: #5b6cff;
      --gal-purple: #8a2be2;
      --gal-purple-light: #b68cff;
      --gal-gradient: linear-gradient(135deg, var(--gal-cyan) 0%, var(--gal-indigo) 52%, var(--gal-purple) 100%);
      --gal-radius-md: 18px;
      --gal-radius-full: 9999px;
      --gal-transition: 0.24s cubic-bezier(0.16, 1, 0.3, 1);
    }

    .gal-container {
      width: 100%;
      min-height: calc(100vh - 160px);
      display: flex;
      flex-direction: column;
      gap: 18px;
      color: var(--gal-text-primary);
    }

    .gal-filter-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      overflow-x: auto;
      padding: 2px 2px 6px;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
    }
    .gal-filter-bar::-webkit-scrollbar { display: none; }

    .gal-filter-chip {
      background: var(--gal-surface);
      border: 1px solid var(--gal-border);
      color: var(--gal-text-secondary);
      padding: 9px 18px;
      border-radius: var(--gal-radius-full);
      font-size: 0.85rem;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      transition: all var(--gal-transition);
      font-family: inherit;
    }
    .gal-filter-chip:hover {
      border-color: rgba(0, 210, 255, 0.28);
      color: var(--gal-text-primary);
      background: var(--gal-surface-elevated);
    }
    .gal-filter-chip.active {
      background: var(--gal-gradient);
      border-color: rgba(255, 255, 255, 0.16);
      color: #fff;
      box-shadow: 0 6px 22px rgba(0, 210, 255, 0.22), 0 4px 16px rgba(138, 43, 226, 0.32);
    }

    .gal-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      margin-top: 2px;
    }
    @media (min-width: 640px) { .gal-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; } }
    @media (min-width: 1024px) { .gal-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 18px; } }

    .gal-card {
      position: relative;
      display: block;
      aspect-ratio: 4 / 5;
      border-radius: var(--gal-radius-md);
      overflow: hidden;
      background: var(--gal-surface-elevated);
      cursor: pointer;
      border: 1px solid var(--gal-border);
      padding: 0;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.34);
      transition: transform var(--gal-transition), box-shadow var(--gal-transition), border-color var(--gal-transition);
    }
    .gal-card::after {
      content: "";
      position: absolute;
      inset: 0;
      pointer-events: none;
      background: linear-gradient(180deg, rgba(5, 7, 12, 0.32) 0%, transparent 40%, rgba(5, 7, 12, 0.22) 100%);
    }
    .gal-card:hover {
      transform: translateY(-4px);
      box-shadow: 0 18px 36px rgba(0, 0, 0, 0.5), 0 0 24px rgba(0, 210, 255, 0.12);
      border-color: var(--gal-border-hover);
    }
    .gal-card img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
      transition: transform 0.45s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .gal-card:hover img { transform: scale(1.05); }

    .gal-card-fallback {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--gal-text-muted);
      background: var(--gal-surface-elevated);
    }
    .gal-card-fallback svg { width: 28px; height: 28px; }

    .gal-fav-btn {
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
    .gal-fav-btn:hover {
      background: rgba(15, 20, 32, 0.9);
      border-color: rgba(0, 210, 255, 0.45);
      transform: scale(1.08);
    }
    .gal-fav-btn svg {
      width: 16px;
      height: 16px;
      fill: transparent;
      color: #fff;
      transition: fill 0.2s, color 0.2s;
    }
    .gal-fav-btn.active {
      background: rgba(239, 68, 68, 0.22);
      border-color: rgba(248, 113, 113, 0.6);
    }
    .gal-fav-btn.active svg {
      fill: #ef4444;
      color: #ef4444;
    }

    /* Delayed shimmer loader */
    .gal-skeleton {
      position: relative;
      aspect-ratio: 4 / 5;
      border-radius: var(--gal-radius-md);
      border: 1px solid rgba(255, 255, 255, 0.06);
      background: rgba(16, 21, 33, 0.85);
      overflow: hidden;
    }
    .shimmer-card::after {
      content: "";
      position: absolute;
      inset: 0;
      transform: translateX(-100%);
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.07), rgba(0, 210, 255, 0.06), transparent);
      animation: galShimmer 1.5s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    }
    @keyframes galShimmer { 100% { transform: translateX(100%); } }

    .gal-empty {
      flex: 1;
      text-align: center;
      padding: 64px 20px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      border: 1px dashed var(--gal-border);
      border-radius: var(--gal-radius-md);
      background: rgba(13, 17, 27, 0.45);
    }
    .gal-empty-icon {
      width: 48px;
      height: 48px;
      border-radius: 14px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--gal-purple-light);
      background: rgba(138, 43, 226, 0.14);
      border: 1px solid rgba(138, 43, 226, 0.3);
    }
    .gal-empty-icon svg { width: 22px; height: 22px; }
    .gal-empty-title { font-size: 1.15rem; font-weight: 700; }
    .gal-empty-text { font-size: 0.9rem; color: var(--gal-text-muted); max-width: 320px; }

    .gal-load-more-wrap {
      display: flex;
      align-items: center;
      justify-content: center;
      margin-top: auto;
      padding-top: 18px;
      padding-bottom: 22px;
    }
    .gal-load-more-btn {
      background: rgba(13, 17, 27, 0.85);
      border: 1px solid rgba(0, 210, 255, 0.28);
      color: #e6fbff;
      font-size: 0.9rem;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 10px;
      padding: 12px 26px;
      border-radius: var(--gal-radius-full);
      backdrop-filter: blur(12px);
      transition: background var(--gal-transition), border-color var(--gal-transition), transform var(--gal-transition);
    }
    .gal-load-more-btn:hover:not(:disabled) {
      background: rgba(0, 210, 255, 0.12);
      border-color: var(--gal-cyan);
      transform: translateY(-1px);
    }
    .gal-load-more-btn:disabled { opacity: 0.7; cursor: wait; }

    .gal-spinner {
      width: 16px;
      height: 16px;
      border: 2px solid rgba(0, 210, 255, 0.28);
      border-top-color: var(--gal-cyan);
      border-radius: 50%;
      animation: galSpin 0.7s linear infinite;
    }
    @keyframes galSpin { to { transform: rotate(360deg); } }

    @media (prefers-reduced-motion: reduce) {
      .gal-card:hover img { transform: none; }
      .shimmer-card::after { animation: none; }
    }
  `,

  async init(params = {}) {
    if (controller) controller.abort();
    controller = new AbortController();
    const { signal } = controller;

    bindOnce();
    currentUser = auth.currentUser;

    // Fast resume: reuse cached templates and sync favorites in the background
    if (allTemplates.length > 0) {
      if (params.category && params.category !== activeCategory) {
        setActiveCategory(params.category);
      } else {
        renderVisible();
      }

      if (currentUser) {
        get(ref(database, `favorites/${currentUser.uid}`)).then((favSnap) => {
          if (signal.aborted) return;
          userFavorites = favSnap.exists() ? favSnap.val() || {} : {};
          document.querySelectorAll(".gal-card").forEach((card) => {
            const id = card.dataset.templateId;
            const btn = card.querySelector(".gal-fav-btn");
            const active = !!userFavorites[id];
            if (btn) {
              btn.classList.toggle("active", active);
              btn.setAttribute("aria-pressed", String(active));
              btn.setAttribute("aria-label", active ? "Remove from saved" : "Save template");
            }
          });
        }).catch(() => {});
      }
      return;
    }

    // First-time load with delayed shimmer
    if ($("gal-empty")) $("gal-empty").style.display = "none";
    if ($("gal-load-more-wrap")) $("gal-load-more-wrap").style.display = "none";
    const cancelSkeleton = scheduleSkeletons(BATCH_SIZE, signal);

    userFavorites = {};
    if (currentUser) {
      try {
        const favSnap = await get(ref(database, `favorites/${currentUser.uid}`));
        if (signal.aborted) return;
        if (favSnap.exists()) userFavorites = favSnap.val() || {};
      } catch (e) { console.warn("[Gallery] favorites load failed", e); }
    }

    await fetchTemplates();
    if (signal.aborted) return;
    cancelSkeleton();
    setActiveCategory(params.category || "all");
  },

  dispose() {
    if (controller) {
      controller.abort();
      controller = null;
    }
    // Intentionally keep allTemplates and filteredTemplates in memory for fast resume.
  }
};