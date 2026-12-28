import { ref, get, onValue } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { database } from "../firebase-config.js";

const SELECTION_KEY = "iklens_seasonal_collection_selection";
const SKELETON_DELAY_MS = 140;

let controller = null;
let unsubFeatures = null;
let unsubCollections = null;

const tplCache = new Map();

function getDefaultCollections(season) {
  const isChristmas = season === "christmas";
  const label = isChristmas ? "Holiday" : "Ramadan";
  return {
    starter: {
      id: "starter-prompts",
      key: "starter",
      season,
      name: `${label} Starter Prompts`,
      badge: isChristmas ? "Default · Red & Sage" : "Default · Nightscape",
      description: isChristmas
        ? "Curated festive portraits, warm studio lighting, and cozy editorial prompts."
        : "Curated lantern nightscapes, crescent compositions, and serene portrait prompts.",
      enabled: true,
      order: 1,
      items: {}
    },
    favorites: {
      id: "favorites",
      key: "favorites",
      season,
      name: `${label} Favorites`,
      badge: "Default · Picks",
      description: "Admin-selected highlight templates featured for the active season.",
      enabled: true,
      order: 2,
      items: {}
    }
  };
}

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

const safeImg = (url) => {
  if (typeof url !== "string") return "";
  const trimmed = url.trim();
  return /^(https?:\/\/|images\/|\.?\/?images\/)/i.test(trimmed) ? trimmed : "";
};

function go(route, params = {}) {
  window.dispatchEvent(new CustomEvent("navigate", { detail: { route, params } }));
}

function showToast(message) {
  const existing = document.querySelector(".lc-toast");
  if (existing) existing.remove();
  const toast = el("div", "lc-toast", message);
  document.body.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add("show"));
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 260);
  }, 2400);
}

async function copyText(text, okMsg = "Prompt copied") {
  if (!text) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast(okMsg);
  } catch {
    showToast("Could not copy prompt");
  }
}

function resolveSeason(features = {}, requestedSeason = "") {
  const active =
    features?.ramadanTheme ? "ramadan" :
    features?.christmasTheme ? "christmas" :
    null;

  if (!active) return null;
  if (requestedSeason && requestedSeason !== active) return active;
  return active;
}

function syncHtmlSeasonClass(season) {
  const root = document.documentElement;
  root.classList.toggle("theme-ramadan", season === "ramadan");
  root.classList.toggle("theme-christmas", season === "christmas");
}

async function fetchTemplateById(id) {
  if (!id) return null;
  if (tplCache.has(id)) return tplCache.get(id);
  try {
    const snap = await get(ref(database, `templates/${id}`));
    const value = snap.exists() ? { id, ...snap.val() } : null;
    tplCache.set(id, value);
    return value;
  } catch {
    return null;
  }
}

function normalizeCollections(season, rawVal) {
  const defaults = getDefaultCollections(season);
  const merged = {
    starter: { ...defaults.starter, items: { ...defaults.starter.items } },
    favorites: { ...defaults.favorites, items: { ...defaults.favorites.items } }
  };

  if (rawVal && typeof rawVal === "object") {
    Object.entries(rawVal).forEach(([key, val]) => {
      if (!val || typeof val !== "object") return;
      const base = merged[key] || {
        id: val.id || key,
        key,
        season,
        name: val.name || key,
        badge: "Custom",
        description: "",
        enabled: true,
        order: 99,
        items: {}
      };
      merged[key] = {
        ...base,
        ...val,
        id: val.id || base.id || key,
        key,
        season,
        enabled: val.enabled !== false,
        items: val.items && typeof val.items === "object" ? { ...val.items } : {}
      };
    });
  }

  return Object.values(merged).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
}

function cleanupListeners() {
  if (unsubFeatures) { try { unsubFeatures(); } catch {} unsubFeatures = null; }
  if (unsubCollections) { try { unsubCollections(); } catch {} unsubCollections = null; }
}

export default {
  title: "Seasonal Collections — IKLens",

  template: () => `
    <section class="lc-view" id="load-collection-view" data-view="load-collection">
      <div id="lc-root"></div>
    </section>
  `,

  styles: `
    .lc-view {
      width: 100%;
      max-width: 1220px;
      margin: 0 auto;
      padding: 6px 0 42px;
    }

    /* Season Theme Adaptation (mirrors dashboard_4.html) */
    .lc-view.is-ramadan {
      --lc-bg: rgba(5, 56, 68, 0.78);
      --lc-surface: rgba(12, 79, 92, 0.62);
      --lc-border: rgba(229, 180, 89, 0.34);
      --lc-accent: #e5b459;
      --lc-accent-2: #f3cb74;
      --lc-text: #f6f7f5;
      --lc-muted: #cde4e8;
      --lc-gradient: linear-gradient(135deg, #f3cb74 0%, #b77b30 58%, #0c4f5c 100%);
      --lc-glow: 0 14px 36px rgba(5, 56, 68, 0.55), 0 0 24px rgba(229, 180, 89, 0.2);
    }

    .lc-view.is-christmas {
      --lc-bg: rgba(34, 72, 54, 0.46);
      --lc-surface: rgba(46, 94, 70, 0.56);
      --lc-border: rgba(255, 92, 118, 0.42);
      --lc-accent: #ff5c76;
      --lc-accent-2: #74d6a3;
      --lc-text: #f7fbf8;
      --lc-muted: #cde7d8;
      --lc-gradient: linear-gradient(135deg, #ff4d6d 0%, #e11d48 54%, #74d6a3 100%);
      --lc-glow: 0 14px 36px rgba(225, 29, 72, 0.24), 0 0 24px rgba(116, 214, 163, 0.2);
    }

    .lc-top-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 16px;
    }

    .lc-back {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: var(--lc-bg);
      color: var(--lc-text);
      border: 1px solid var(--lc-border);
      border-radius: 999px;
      padding: 8px 14px;
      font: inherit;
      font-size: 0.85rem;
      font-weight: 600;
      cursor: pointer;
    }

    .lc-hero {
      display: grid;
      grid-template-columns: 1fr;
      gap: 18px;
      padding: 18px;
      border-radius: 22px;
      background: var(--lc-bg);
      border: 1px solid var(--lc-border);
      box-shadow: var(--lc-glow);
      backdrop-filter: blur(16px);
      margin-bottom: 20px;
    }
    @media (min-width: 760px) {
      .lc-hero { grid-template-columns: 1.15fr 1fr; align-items: center; }
    }

    .lc-hero img {
      width: 100%;
      aspect-ratio: 16 / 9;
      object-fit: cover;
      border-radius: 16px;
      display: block;
      border: 1px solid var(--lc-border);
    }

    .lc-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 12px;
      border-radius: 999px;
      font-size: 0.72rem;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--lc-text);
      background: var(--lc-surface);
      border: 1px solid var(--lc-border);
      width: fit-content;
    }

    .lc-title {
      font-size: clamp(1.45rem, 3.8vw, 2.1rem);
      font-weight: 850;
      letter-spacing: -0.025em;
      margin: 8px 0 6px;
      color: var(--lc-text);
    }

    .lc-sub {
      color: var(--lc-muted);
      font-size: 0.94rem;
      line-height: 1.5;
    }

    .lc-tabs {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: 12px;
      margin-bottom: 20px;
    }

    .lc-tab {
      text-align: left;
      padding: 16px;
      border-radius: 18px;
      background: var(--lc-bg);
      border: 1px solid var(--lc-border);
      color: var(--lc-text);
      font: inherit;
      cursor: pointer;
      transition: transform 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
    }
    .lc-tab:hover { transform: translateY(-2px); }
    .lc-tab.is-active {
      background: var(--lc-surface);
      border-color: var(--lc-accent);
      box-shadow: var(--lc-glow);
    }
    .lc-tab-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .lc-tab-name { font-weight: 800; font-size: 1rem; }
    .lc-tab-count {
      font-size: 0.75rem;
      font-weight: 700;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(0, 0, 0, 0.28);
      color: var(--lc-accent-2);
    }
    .lc-tab-desc { font-size: 0.84rem; color: var(--lc-muted); line-height: 1.4; }

    /* Templates Grid */
    .lc-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
    }
    @media (min-width: 720px) { .lc-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    @media (min-width: 1020px) { .lc-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }

    .lc-card {
      position: relative;
      display: flex;
      flex-direction: column;
      border-radius: 18px;
      overflow: hidden;
      background: var(--lc-bg);
      border: 1px solid var(--lc-border);
    }
    .lc-card img {
      width: 100%;
      aspect-ratio: 4 / 5;
      object-fit: cover;
      display: block;
      background: var(--lc-surface);
    }
    .lc-card-body {
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      flex: 1;
    }
    .lc-card-title { font-weight: 700; font-size: 0.92rem; color: var(--lc-text); }
    .lc-card-actions { display: flex; gap: 8px; margin-top: auto; }
    .lc-card-btn {
      flex: 1;
      padding: 8px 10px;
      border-radius: 10px;
      border: 1px solid var(--lc-border);
      background: var(--lc-surface);
      color: var(--lc-text);
      font: inherit;
      font-size: 0.78rem;
      font-weight: 700;
      cursor: pointer;
    }
    .lc-card-btn.remove {
      flex: 0 0 auto;
      background: rgba(225, 29, 72, 0.25);
      border-color: rgba(255, 92, 118, 0.55);
    }

    .lc-empty {
      grid-column: 1 / -1;
      text-align: center;
      padding: 40px 18px;
      border-radius: 18px;
      border: 1px dashed var(--lc-border);
      background: var(--lc-bg);
      color: var(--lc-muted);
    }

    .lc-skeleton {
      aspect-ratio: 4 / 5;
      border-radius: 18px;
      background: var(--lc-surface);
      opacity: 0.65;
    }

    .lc-toast {
      position: fixed;
      left: 50%;
      bottom: calc(110px + env(safe-area-inset-bottom, 0px));
      transform: translate(-50%, 10px);
      opacity: 0;
      z-index: 6000;
      padding: 10px 16px;
      border-radius: 999px;
      background: #10161c;
      color: #fff;
      border: 1px solid var(--lc-accent, rgba(255, 255, 255, 0.2));
      font-size: 0.86rem;
      font-weight: 600;
      transition: all 0.24s ease;
    }
    .lc-toast.show { opacity: 1; transform: translate(-50%, 0); }
    @media (min-width: 1024px) { .lc-toast { bottom: 28px; } }
  `,

  async init(params = {}) {
    if (controller) controller.abort();
    controller = new AbortController();
    const { signal } = controller;

    cleanupListeners();

    const root = document.getElementById("lc-root");
    const view = document.getElementById("load-collection-view");
    if (!root || !view) return;

    const requestedSeason = String(params.season || "").toLowerCase();
    let activeCollectionKey = String(params.collectionKey || params.tab || "starter");
    let currentFeatures = window.IKLensSeasonal?.getFeatures?.() || {};
    let currentSeason = resolveSeason(currentFeatures, requestedSeason);
    let rawSeasonCollections = null;

    const ensureSeasonOrRedirect = () => {
      currentSeason = resolveSeason(currentFeatures, requestedSeason);
      if (!currentSeason) {
        try { sessionStorage.removeItem(SELECTION_KEY); } catch {}
        go("collections");
        return false;
      }
      view.classList.remove("is-ramadan", "is-christmas");
      view.classList.add(`is-${currentSeason}`);
      syncHtmlSeasonClass(currentSeason);
      return true;
    };

    if (!ensureSeasonOrRedirect()) return;

    const render = async () => {
      if (signal.aborted) return;
      if (!ensureSeasonOrRedirect()) return;

      const seasonalMeta = window.IKLensSeasonal?.getActiveCollection?.() || {
        id: `seasonal-${currentSeason}`,
        badge: currentSeason === "christmas" ? "Merry Christmas" : "Blessed Ramadan",
        title: currentSeason === "christmas" ? "Crimson & Sage Holiday" : "Blessed Ramadan Nightscape",
        subtitle: currentSeason === "christmas"
          ? "Red + soft green seasonal collections controlled by admin."
          : "Nightscape seasonal collections controlled by admin.",
        image: currentSeason === "christmas"
          ? "images/Elegant Emerald Christmas Celebration.png"
          : "images/Blessed Ramadan Nightscape.png"
      };

      const collections = normalizeCollections(currentSeason, rawSeasonCollections);
      if (!collections.some((c) => c.key === activeCollectionKey)) {
        activeCollectionKey = collections[0]?.key || "starter";
      }
      const activeCol = collections.find((c) => c.key === activeCollectionKey) || collections[0];

      const frag = document.createDocumentFragment();

      // Top bar
      const topBar = el("div", "lc-top-bar");
      const backBtn = el("button", "lc-back", "Back to Saved");
      backBtn.type = "button";
      backBtn.addEventListener("click", () => go("collections"), { signal });
      topBar.appendChild(backBtn);

      frag.appendChild(topBar);

      // Hero
      const hero = el("div", "lc-hero");
      const imgSrc = safeImg(seasonalMeta.image);
      if (imgSrc) {
        const img = document.createElement("img");
        img.src = imgSrc;
        img.alt = seasonalMeta.title || "";
        hero.appendChild(img);
      }
      const heroBody = el("div");
      heroBody.append(
        el("span", "lc-pill", `${seasonalMeta.badge || currentSeason} · Active Feature`),
        el("h1", "lc-title", seasonalMeta.title || "Seasonal Collections"),
        el("p", "lc-sub", seasonalMeta.subtitle || "")
      );
      hero.appendChild(heroBody);
      frag.appendChild(hero);

      // 2 Default Collection Tabs
      const tabs = el("div", "lc-tabs");
      collections.forEach((col) => {
        const count = Object.keys(col.items || {}).length;
        const tab = el("button", `lc-tab${col.key === activeCol?.key ? " is-active" : ""}`);
        tab.type = "button";
        const top = el("div", "lc-tab-top");
        top.append(
          el("span", "lc-tab-name", col.name),
          el("span", "lc-tab-count", `${count} template${count === 1 ? "" : "s"}`)
        );
        tab.append(top, el("div", "lc-tab-desc", col.description || ""));
        tab.addEventListener("click", () => {
          activeCollectionKey = col.key;
          render();
        }, { signal });
        tabs.appendChild(tab);
      });
      frag.appendChild(tabs);

      // Template Cards Grid
      const cardsGrid = el("div", "lc-grid");
      const itemIds = Object.keys(activeCol?.items || {});

      if (!itemIds.length) {
        cardsGrid.appendChild(
          el("div", "lc-empty", "No templates in this collection yet.")
        );
      } else {
        const timer = setTimeout(() => {
          if (signal.aborted || cardsGrid.childElementCount > 0) return;
          for (let i = 0; i < Math.min(itemIds.length, 4); i++) {
            cardsGrid.appendChild(el("div", "lc-skeleton"));
          }
        }, SKELETON_DELAY_MS);

        const templates = await Promise.all(itemIds.map(fetchTemplateById));
        clearTimeout(timer);
        if (signal.aborted) return;
        cardsGrid.replaceChildren();

        templates.forEach((tpl, idx) => {
          const id = itemIds[idx];
          const card = el("article", "lc-card");
          const img = document.createElement("img");
          img.src = safeImg(tpl?.image) || "images/IKLens - AI Image prompting platform.png";
          img.alt = tpl?.name || id;
          img.loading = "lazy";
          img.decoding = "async";
          card.appendChild(img);

          const body = el("div", "lc-card-body");
          body.appendChild(el("div", "lc-card-title", tpl?.name || id));

          const row = el("div", "lc-card-actions");
          const useBtn = el("button", "lc-card-btn", "Use Template");
          useBtn.type = "button";
          useBtn.addEventListener("click", () => go("generate", { template: id }), { signal });

          const copyBtn = el("button", "lc-card-btn", "Copy");
          copyBtn.type = "button";
          copyBtn.disabled = !tpl?.prompt;
          copyBtn.addEventListener("click", () => copyText(tpl?.prompt || ""), { signal });

          row.append(useBtn, copyBtn);

          body.appendChild(row);
          card.appendChild(body);
          cardsGrid.appendChild(card);
        });
      }

      frag.appendChild(cardsGrid);
      root.replaceChildren(frag);
    };

    const bindSeasonCollectionStream = (season) => {
      if (unsubCollections) { try { unsubCollections(); } catch {} unsubCollections = null; }
      unsubCollections = onValue(
        ref(database, `app_config/seasonal_collections/${season}`),
        (snap) => {
          rawSeasonCollections = snap.exists() ? snap.val() : null;
          render();
        },
        () => render()
      );
    };

    bindSeasonCollectionStream(currentSeason);

    window.addEventListener("iklens:features-changed", (e) => {
      currentFeatures = e?.detail?.features || window.IKLensSeasonal?.getFeatures?.() || {};
      const nextSeason = resolveSeason(currentFeatures, requestedSeason);
      if (!nextSeason) {
        ensureSeasonOrRedirect();
        return;
      }
      if (nextSeason !== currentSeason) {
        currentSeason = nextSeason;
        bindSeasonCollectionStream(currentSeason);
      }
      render();
    }, { signal });

    unsubFeatures = onValue(ref(database, "app_config/features"), (snap) => {
      currentFeatures = snap.exists() ? (snap.val() || {}) : {};
      const nextSeason = resolveSeason(currentFeatures, requestedSeason);
      if (!nextSeason) {
        ensureSeasonOrRedirect();
        return;
      }
      if (nextSeason !== currentSeason) {
        currentSeason = nextSeason;
        bindSeasonCollectionStream(currentSeason);
      }
      render();
    });

    await render();
  },

  dispose() {
    cleanupListeners();
    if (controller) {
      controller.abort();
      controller = null;
    }
  }
};