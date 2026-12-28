import { ref, get } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { database } from "../firebase-config.js";
import {
  listMyCollections, getCollection, createCollection, removeFromCollection, setCollectionPublic,
  renameCollection, deleteCollection, shareCollection, shareUrl, MAX_COLLECTIONS
} from "../collections.js";
import { openModal } from "../modals.js";

let controller = null;
const tplCache = new Map();
const SKELETON_DELAY_MS = 140;

const h = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const go = (route, params = {}) => window.dispatchEvent(new CustomEvent("navigate", { detail: { route, params } }));
const safeImg = (u) => (typeof u === "string" && /^https?:\/\//.test(u)) ? u : "";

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
    plus: ["M12 5v14", "M5 12h14"],
    search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "M21 21l-4.35-4.35"],
    link: ["M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"],
    copy: ["M9 9h11v11H9z", "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"],
    check: ["M20 6L9 17l-5-5"],
    close: ["M18 6L6 18", "M6 6l12 12"],
    back: ["M15 18l-6-6 6-6"],
    folder: ["M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"],
    lock: ["M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2z", "M7 11V7a5 5 0 0 1 10 0v4"],
    globe: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M2 12h20", "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"],
    duplicate: ["M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2", "M16 2h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"],
    image: ["M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"]
  };

  (paths[type] || []).forEach((d) => {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  });
  return svg;
}

function toast(msg) {
  const t = h("div", "col-toast", msg);
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add("show"));
  setTimeout(() => {
    t.classList.remove("show");
    setTimeout(() => t.remove(), 300);
  }, 2400);
}

async function copyText(text, okMsg = "Copied to clipboard") {
  if (!text) return false;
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
    toast(okMsg);
    return true;
  } catch {
    toast("Couldn't copy");
    return false;
  }
}

async function fetchTemplate(id) {
  if (tplCache.has(id)) return tplCache.get(id);
  try {
    const s = await get(ref(database, `templates/${id}`));
    const v = s.exists() ? { id, ...s.val() } : null;
    tplCache.set(id, v);
    return v;
  } catch {
    return null;
  }
}

function scheduleShimmerGrid(container, cls, count, signal) {
  let shown = false;
  const timer = setTimeout(() => {
    if (signal?.aborted || !container.isConnected) return;
    shown = true;
    container.replaceChildren();
    for (let i = 0; i < count; i++) {
      const sk = h("div", `${cls} shimmer-card`);
      sk.setAttribute("aria-hidden", "true");
      container.appendChild(sk);
    }
  }, SKELETON_DELAY_MS);

  const cancel = () => {
    clearTimeout(timer);
    if (!shown) container.replaceChildren();
  };
  signal?.addEventListener("abort", cancel, { once: true });
  return cancel;
}

function thumbs(ids, n) {
  const box = h("div", "col-thumbs");
  const list = ids.slice(0, n);
  list.forEach(async (id) => {
    const cell = h("div", "col-thumb");
    box.appendChild(cell);
    const t = await fetchTemplate(id);
    const src = t && safeImg(t.image);
    if (src) {
      const img = document.createElement("img");
      img.src = src;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.addEventListener("error", () => img.remove(), { once: true });
      cell.appendChild(img);
    } else {
      const fb = h("div", "col-thumb-fb");
      fb.appendChild(createSvg("image"));
      cell.appendChild(fb);
    }
  });
  for (let i = list.length; i < Math.min(n, 4); i++) {
    const cell = h("div", "col-thumb");
    const fb = h("div", "col-thumb-fb");
    fb.appendChild(createSvg("image"));
    cell.appendChild(fb);
    box.appendChild(cell);
  }
  return box;
}

function makeEmptyState(iconType, title, desc) {
  const e = h("div", "col-empty");
  const ic = h("div", "col-empty-icon");
  ic.appendChild(createSvg(iconType));
  e.append(ic, h("strong", null, title), h("p", null, desc));
  return e;
}

/* ---------------- LIST ---------------- */
async function renderList(root, signal) {
  root.replaceChildren();

  const head = h("div", "col-head");
  const left = h("div");
  left.append(
    h("h1", "col-title", "Saved"),
    h("p", "col-sub", "Organize, share, and launch your favorite prompt collections.")
  );
  const newBtn = h("button", "col-btn primary");
  newBtn.type = "button";
  newBtn.append(createSvg("plus"), h("span", null, "New collection"));
  head.append(left, newBtn);

  const statsRow = h("div", "col-stats");
  const statCols = h("div", "col-stat");
  const statPrompts = h("div", "col-stat");
  const statShared = h("div", "col-stat");
  statsRow.append(statCols, statPrompts, statShared);

  const toolbar = h("div", "col-toolbar");
  const searchWrap = h("div", "col-search-wrap");
  searchWrap.appendChild(createSvg("search"));
  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "col-search-input";
  searchInput.placeholder = "Filter collections…";
  searchInput.setAttribute("aria-label", "Filter collections");
  searchWrap.appendChild(searchInput);

  const filterGroup = h("div", "col-pills");
  const filters = [
    ["all", "All"],
    ["public", "Shared"],
    ["private", "Private"]
  ];
  let visFilter = "all";
  let sortMode = "recent";
  const filterBtns = filters.map(([key, label]) => {
    const b = h("button", "col-pill" + (key === visFilter ? " active" : ""), label);
    b.type = "button";
    b.dataset.vis = key;
    return b;
  });
  filterGroup.append(...filterBtns);

  const sortSelect = document.createElement("select");
  sortSelect.className = "col-select";
  sortSelect.setAttribute("aria-label", "Sort collections");
  [
    ["recent", "Sort: Recent"],
    ["name", "Sort: Name (A–Z)"],
    ["size", "Sort: Most prompts"]
  ].forEach(([val, text]) => {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = text;
    sortSelect.appendChild(opt);
  });

  toolbar.append(searchWrap, filterGroup, sortSelect);

  const grid = h("div", "col-grid");
  root.append(head, statsRow, toolbar, grid);

  const cancelShimmer = scheduleShimmerGrid(grid, "col-card-skeleton", 4, signal);

  let cols = [];
  try {
    cols = await listMyCollections();
  } catch {
    cancelShimmer();
    grid.replaceChildren(h("div", "col-empty", "Couldn't load your collections. Please try again."));
    return;
  }
  if (signal.aborted) return;
  cancelShimmer();

  const updateStats = () => {
    const totalPrompts = cols.reduce((acc, c) => acc + Object.keys(c.items || {}).length, 0);
    const totalShared = cols.filter((c) => !!c.public).length;
    statCols.innerHTML = `<strong>${cols.length}</strong><span>Collections</span>`;
    statPrompts.innerHTML = `<strong>${totalPrompts}</strong><span>Prompts</span>`;
    statShared.innerHTML = `<strong>${totalShared}</strong><span>Shared</span>`;
  };
  updateStats();

  const paint = () => {
    const q = searchInput.value.trim().toLowerCase();
    let list = cols.filter((c) => {
      if (visFilter === "public" && !c.public) return false;
      if (visFilter === "private" && c.public) return false;
      if (q && !(c.name || "").toLowerCase().includes(q)) return false;
      return true;
    });

    if (sortMode === "name") {
      list = [...list].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    } else if (sortMode === "size") {
      list = [...list].sort((a, b) => Object.keys(b.items || {}).length - Object.keys(a.items || {}).length);
    }

    grid.replaceChildren();
    if (!list.length) {
      if (cols.length === 0) {
        grid.appendChild(makeEmptyState("folder", "No collections yet", "Open any prompt and tap the bookmark icon to start one."));
      } else {
        grid.appendChild(makeEmptyState("search", "No matching collections", "Try another search term or switch your visibility filter."));
      }
      return;
    }

    list.forEach((c) => {
      const ids = Object.keys(c.items || {});
      const card = h("div", "col-card");

      const openBtn = h("button", "col-card-open");
      openBtn.type = "button";
      openBtn.append(thumbs(ids, 4));

      const body = h("div", "col-card-body");
      const topRow = h("div", "col-card-top");
      topRow.appendChild(h("div", "col-card-name", c.name));

      const badge = h("span", `col-vis-badge ${c.public ? "public" : "private"}`);
      badge.append(createSvg(c.public ? "globe" : "lock"), h("span", null, c.public ? "Shared" : "Private"));
      topRow.appendChild(badge);

      body.append(topRow, h("div", "col-card-meta", `${ids.length} prompt${ids.length === 1 ? "" : "s"}`));
      openBtn.appendChild(body);
      openBtn.addEventListener("click", () => go("collections", { id: c.id }), { signal });

      card.appendChild(openBtn);

      if (c.public) {
        const quickCopy = h("button", "col-card-copy");
        quickCopy.type = "button";
        quickCopy.setAttribute("aria-label", `Copy share link for ${c.name}`);
        quickCopy.append(createSvg("link"), h("span", null, "Copy link"));
        quickCopy.addEventListener("click", (e) => {
          e.stopPropagation();
          const url = typeof shareUrl === "function" ? shareUrl(c.id) : "";
          copyText(url || window.location.href, "Share link copied");
        }, { signal });
        card.appendChild(quickCopy);
      }

      grid.appendChild(card);
    });
  };

  paint();

  searchInput.addEventListener("input", paint, { signal });
  sortSelect.addEventListener("change", () => { sortMode = sortSelect.value; paint(); }, { signal });
  filterGroup.addEventListener("click", (e) => {
    const b = e.target.closest("[data-vis]");
    if (!b) return;
    visFilter = b.dataset.vis;
    filterBtns.forEach((btn) => btn.classList.toggle("active", btn.dataset.vis === visFilter));
    paint();
  }, { signal });

  newBtn.addEventListener("click", () => {
    if (cols.length >= MAX_COLLECTIONS) {
      toast(`You can have up to ${MAX_COLLECTIONS} collections.`);
      return;
    }
    const input = document.createElement("input");
    input.className = "col-input";
    input.maxLength = 60;
    input.placeholder = "e.g. Wedding ideas";
    input.setAttribute("aria-label", "Collection name");
    const make = async () => {
      try {
        const created = await createCollection(input.value);
        go("collections", { id: created.id });
      } catch (e) {
        toast(e && e.message ? e.message : "Couldn't create it.");
      }
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        make().then(() => document.querySelector(".ikm-x")?.click());
      }
    });
    openModal({
      title: "New collection",
      content: input,
      actions: [{ label: "Cancel" }, { label: "Create", primary: true, onClick: make }]
    });
  }, { signal });
}

/* ---------------- DETAIL ---------------- */
async function renderDetail(root, id, signal) {
  root.replaceChildren();
  const loadingGrid = h("div", "col-items");
  root.appendChild(loadingGrid);
  const cancelShimmer = scheduleShimmerGrid(loadingGrid, "col-item-skeleton", 6, signal);

  let c;
  try { c = await getCollection(id); } catch { c = null; }
  if (signal.aborted) return;
  cancelShimmer();

  if (!c) {
    root.replaceChildren();
    const e = makeEmptyState("folder", "Collection not found", "It may have been deleted.");
    const b = h("button", "col-btn", "Back to Saved");
    b.type = "button";
    b.style.marginTop = "14px";
    b.onclick = () => go("collections");
    e.appendChild(b);
    root.appendChild(e);
    return;
  }

  root.replaceChildren();

  const back = h("button", "col-back");
  back.type = "button";
  back.append(createSvg("back"), h("span", null, "Saved"));
  back.onclick = () => go("collections");

  const title = h("h1", "col-title", c.name);
  const meta = h("p", "col-sub", "");

  const actions = h("div", "col-actions");
  const shareBtn = h("button", "col-btn primary");
  shareBtn.type = "button";
  shareBtn.append(createSvg("link"), h("span", null, "Share link"));

  const visBtn = h("button", "col-btn", "");
  visBtn.type = "button";

  const dupBtn = h("button", "col-btn");
  dupBtn.type = "button";
  dupBtn.append(createSvg("duplicate"), h("span", null, "Duplicate"));

  const renBtn = h("button", "col-btn", "Rename");
  renBtn.type = "button";

  const delBtn = h("button", "col-btn danger", "Delete");
  delBtn.type = "button";

  actions.append(shareBtn, visBtn, dupBtn, renBtn, delBtn);

  const filterWrap = h("div", "col-search-wrap col-detail-search");
  filterWrap.appendChild(createSvg("search"));
  const filterInput = document.createElement("input");
  filterInput.type = "search";
  filterInput.className = "col-search-input";
  filterInput.placeholder = "Filter prompts in this collection…";
  filterInput.setAttribute("aria-label", "Filter prompts in this collection");
  filterWrap.appendChild(filterInput);

  const grid = h("div", "col-items");
  root.append(back, title, meta, actions, filterWrap, grid);

  const syncMeta = () => {
    const n = Object.keys(c.items || {}).length;
    meta.textContent = `${n} prompt${n === 1 ? "" : "s"} · ${c.public ? "Anyone with the link can view" : "Private (only you)"}`;
    visBtn.textContent = c.public ? "Make private" : "Make shareable";
  };
  syncMeta();

  shareBtn.onclick = async () => {
    try {
      const r = await shareCollection(c);
      c.public = true;
      syncMeta();
      if (r === "copied") toast("Link copied. Paste it anywhere!");
      else if (r.startsWith("link:")) {
        const i = document.createElement("input");
        i.className = "col-input";
        i.readOnly = true;
        i.value = r.slice(5);
        openModal({ title: "Copy your link", content: i, actions: [{ label: "Done", primary: true }] });
        i.select();
      }
    } catch {
      toast("Couldn't create the share link.");
    }
  };

  visBtn.onclick = async () => {
    try {
      await setCollectionPublic(c.id, !c.public);
      c.public = !c.public;
      syncMeta();
      toast(c.public ? "Anyone with the link can now view this." : "This collection is private again.");
    } catch {
      toast("Couldn't change visibility.");
    }
  };

  dupBtn.onclick = async () => {
    try {
      const copy = await createCollection(`${c.name} (Copy)`);
      toast("Created duplicate collection");
      go("collections", { id: copy.id });
    } catch (e) {
      toast(e?.message || "Couldn't duplicate collection.");
    }
  };

  renBtn.onclick = () => {
    const input = document.createElement("input");
    input.className = "col-input";
    input.maxLength = 60;
    input.value = c.name;
    input.setAttribute("aria-label", "Collection name");
    openModal({
      title: "Rename collection",
      content: input,
      actions: [
        { label: "Cancel" },
        {
          label: "Save",
          primary: true,
          onClick: async () => {
            try {
              await renameCollection(c.id, input.value);
              c.name = input.value.trim().slice(0, 60);
              title.textContent = c.name;
              toast("Renamed");
            } catch (e) {
              toast(e.message || "Couldn't rename.");
            }
          }
        }
      ]
    });
  };

  delBtn.onclick = () => {
    const p = h("p", "col-sub", "This removes the collection and its share link. The prompts themselves are not deleted.");
    openModal({
      title: `Delete "${c.name}"?`,
      content: p,
      actions: [
        { label: "Cancel" },
        {
          label: "Delete",
          primary: true,
          onClick: async () => {
            try {
              await deleteCollection(c.id);
              go("collections");
            } catch {
              toast("Couldn't delete it.");
            }
          }
        }
      ]
    });
  };

  const ids = Object.keys(c.items || {});
  if (!ids.length) {
    grid.appendChild(makeEmptyState("folder", "Nothing here yet", "Open a prompt and tap the bookmark icon to add it."));
    return;
  }

  const items = (await Promise.all(ids.map(fetchTemplate))).filter(Boolean);
  if (signal.aborted) return;

  const paintItems = () => {
    const q = filterInput.value.trim().toLowerCase();
    const list = q
      ? items.filter((t) => `${t.name || ""} ${t.prompt || ""}`.toLowerCase().includes(q))
      : items;

    grid.replaceChildren();
    if (!list.length) {
      grid.appendChild(makeEmptyState("search", "No matching prompts", "Try another keyword to find prompts in this collection."));
      return;
    }

    list.forEach((t) => {
      const card = h("div", "col-item");
      const open = h("button", "col-item-open");
      open.type = "button";
      open.setAttribute("aria-label", `Open ${t.name || "prompt"}`);

      const src = safeImg(t.image);
      if (src) {
        const img = document.createElement("img");
        img.src = src;
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        open.appendChild(img);
      }
      open.appendChild(h("div", "col-item-name", t.name || "Untitled"));
      open.onclick = () => go("generate", { template: t.id });

      const footer = h("div", "col-item-foot");
      const copyBtn = h("button", "col-item-copy");
      copyBtn.type = "button";
      copyBtn.append(createSvg("copy"), h("span", null, "Copy prompt"));
      copyBtn.disabled = !t.prompt;
      copyBtn.onclick = () => copyText(t.prompt || "", "Prompt copied");

      const rm = h("button", "col-item-rm");
      rm.type = "button";
      rm.setAttribute("aria-label", "Remove from collection");
      rm.appendChild(createSvg("close"));
      rm.onclick = async () => {
        try {
          await removeFromCollection(c.id, t.id);
          delete c.items[t.id];
          const idx = items.findIndex((x) => x.id === t.id);
          if (idx !== -1) items.splice(idx, 1);
          paintItems();
          syncMeta();
          toast("Removed from collection");
        } catch {
          toast("Couldn't remove it.");
        }
      };

      footer.append(copyBtn);
      card.append(open, footer, rm);
      grid.appendChild(card);
    });
  };

  paintItems();
  filterInput.addEventListener("input", paintItems, { signal });
}

export default {
  title: "Saved — IKLens",
  template: () => `<section class="col-view" id="collections-view" data-view="collections"><div id="col-root"></div></section>`,
  styles: `
    .col-view{width:100%;max-width:1200px;margin:0 auto;padding:6px 0 36px}
    .col-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-bottom:18px}
    .col-title{font-size:clamp(1.45rem,4vw,2.05rem);font-weight:800;letter-spacing:-.025em;margin:0;overflow-wrap:anywhere}
    .col-sub{color:var(--dash-text-secondary);font-size:.92rem;margin:6px 0 0;line-height:1.45}

    .col-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-bottom:16px}
    .col-stat{padding:12px 14px;border-radius:16px;background:var(--dash-surface);border:1px solid var(--dash-border);display:flex;flex-direction:column;gap:2px}
    .col-stat strong{font-size:1.15rem;font-weight:800;color:var(--dash-text-primary)}
    .col-stat span{font-size:.76rem;color:var(--dash-text-muted);font-weight:600}

    .col-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:18px}
    .col-search-wrap{position:relative;flex:1;min-width:210px;display:flex;align-items:center}
    .col-search-wrap svg{position:absolute;left:13px;width:16px;height:16px;color:var(--dash-text-muted);pointer-events:none}
    .col-search-input{width:100%;padding:10px 14px 10px 38px;border-radius:14px;background:var(--dash-surface);border:1px solid var(--dash-border);color:var(--dash-text-primary);font:inherit;font-size:.92rem;outline:none}
    .col-search-input:focus{border-color:rgba(0,210,255,.48);box-shadow:0 0 0 3px rgba(0,210,255,.12)}
    .col-detail-search{margin-bottom:18px;max-width:420px}

    .col-pills{display:inline-flex;gap:6px;padding:3px;border-radius:999px;background:var(--dash-surface);border:1px solid var(--dash-border)}
    .col-pill{border:0;background:transparent;color:var(--dash-text-secondary);font:inherit;font-size:.82rem;font-weight:600;padding:7px 14px;border-radius:999px;cursor:pointer}
    .col-pill.active{background:var(--dash-gradient);color:#fff}

    .col-select{padding:10px 14px;border-radius:14px;background:var(--dash-surface);border:1px solid var(--dash-border);color:var(--dash-text-primary);font:inherit;font-size:.86rem;font-weight:600;cursor:pointer}

    .col-btn{display:inline-flex;align-items:center;gap:7px;font:inherit;font-weight:700;font-size:.85rem;padding:10px 16px;border-radius:12px;cursor:pointer;color:var(--dash-text-primary);background:var(--dash-surface);border:1px solid var(--dash-border);transition:background .2s,border-color .2s,transform .2s}
    .col-btn svg{width:15px;height:15px}
    .col-btn:hover{background:var(--dash-surface-elevated);border-color:rgba(0,210,255,.32)}
    .col-btn.primary{border:0;color:#fff;background:var(--dash-gradient);box-shadow:0 8px 22px rgba(0,210,255,.2),0 4px 14px rgba(138,43,226,.28)}
    .col-btn.danger{color:#f87171;border-color:rgba(248,113,113,.26)}

    .col-back{display:inline-flex;align-items:center;gap:4px;font:inherit;background:none;border:0;color:var(--dash-text-secondary);cursor:pointer;padding:4px 0;margin-bottom:10px;font-weight:600}
    .col-back svg{width:16px;height:16px}
    .col-back:hover{color:var(--dash-text-primary)}
    .col-actions{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0 18px}

    .col-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(235px,1fr));gap:14px}
    .col-card{position:relative;display:flex;flex-direction:column;border-radius:18px;overflow:hidden;background:var(--dash-surface);border:1px solid var(--dash-border);box-shadow:0 12px 28px rgba(0,0,0,.32);transition:transform .22s,border-color .22s,box-shadow .22s}
    .col-card:hover{transform:translateY(-3px);border-color:rgba(0,210,255,.36);box-shadow:0 18px 34px rgba(0,0,0,.44)}
    .col-card-open{display:flex;flex-direction:column;text-align:left;padding:0;border:0;background:none;color:inherit;font:inherit;cursor:pointer;width:100%}
    .col-thumbs{display:grid;grid-template-columns:1fr 1fr;gap:2px;aspect-ratio:16/10;background:var(--dash-surface-elevated)}
    .col-thumb{background:var(--dash-surface-elevated);overflow:hidden;position:relative}
    .col-thumb img{width:100%;height:100%;object-fit:cover;display:block}
    .col-thumb-fb{width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:var(--dash-text-muted)}
    .col-thumb-fb svg{width:18px;height:18px}
    .col-card-body{padding:12px 14px 14px;min-width:0}
    .col-card-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
    .col-card-name{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .col-vis-badge{display:inline-flex;align-items:center;gap:4px;font-size:.7rem;font-weight:700;padding:3px 8px;border-radius:999px;flex:none}
    .col-vis-badge svg{width:11px;height:11px}
    .col-vis-badge.public{color:var(--dash-cyan);background:rgba(0,210,255,.12);border:1px solid rgba(0,210,255,.28)}
    .col-vis-badge.private{color:var(--dash-text-secondary);background:rgba(255,255,255,.05);border:1px solid var(--dash-border)}
    .col-card-meta{font-size:.78rem;color:var(--dash-text-muted);margin-top:4px}
    .col-card-copy{position:absolute;top:10px;right:10px;display:inline-flex;align-items:center;gap:5px;padding:6px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:rgba(7,10,18,.78);backdrop-filter:blur(10px);color:#fff;font:inherit;font-size:.72rem;font-weight:700;cursor:pointer}
    .col-card-copy svg{width:12px;height:12px;color:var(--dash-cyan)}

    .col-items{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
    @media(min-width:700px){.col-items{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}}
    @media(min-width:1000px){.col-items{grid-template-columns:repeat(4,minmax(0,1fr));gap:18px}}
    .col-item{position:relative;display:flex;flex-direction:column;border-radius:18px;overflow:hidden;border:1px solid var(--dash-border);background:var(--dash-surface);box-shadow:0 12px 28px rgba(0,0,0,.32)}
    .col-item-open{display:block;width:100%;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
    .col-item-open img{width:100%;aspect-ratio:4/5;object-fit:cover;display:block}
    .col-item-name{padding:10px 12px 6px;font-weight:700;font-size:.9rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .col-item-foot{padding:0 12px 12px;margin-top:auto}
    .col-item-copy{width:100%;display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:8px 10px;border-radius:11px;border:1px solid var(--dash-border);background:rgba(255,255,255,.03);color:var(--dash-text-primary);font:inherit;font-size:.8rem;font-weight:600;cursor:pointer}
    .col-item-copy svg{width:13px;height:13px;color:var(--dash-cyan)}
    .col-item-copy:hover:not(:disabled){border-color:rgba(0,210,255,.38);background:rgba(0,210,255,.09)}
    .col-item-copy:disabled{opacity:.45;cursor:not-allowed}
    .col-item-rm{position:absolute;top:10px;right:10px;width:32px;height:32px;border-radius:50%;border:1px solid rgba(255,255,255,.16);cursor:pointer;color:#fff;background:rgba(7,10,18,.78);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center}
    .col-item-rm svg{width:14px;height:14px}

    .col-card-skeleton{aspect-ratio:16/13;border-radius:18px}
    .col-item-skeleton{aspect-ratio:4/5;border-radius:18px}
    .shimmer-card{position:relative;overflow:hidden;border:1px solid rgba(255,255,255,.06);background:rgba(16,21,33,.85)}
    .shimmer-card::after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.07),rgba(0,210,255,.06),transparent);animation:colShimmer 1.5s cubic-bezier(.4,0,.2,1) infinite}
    @keyframes colShimmer{100%{transform:translateX(100%)}}

    .col-empty{grid-column:1/-1;text-align:center;padding:44px 18px;color:var(--dash-text-secondary);border:1px dashed var(--dash-border);border-radius:18px;background:rgba(13,17,27,.45)}
    .col-empty-icon{width:46px;height:46px;margin:0 auto 10px;border-radius:14px;display:flex;align-items:center;justify-content:center;color:var(--dash-cyan);background:rgba(0,210,255,.1)}
    .col-empty-icon svg{width:22px;height:22px}
    .col-empty p{margin:6px 0 0;font-size:.9rem;color:var(--dash-text-muted)}

    .col-input{width:100%;background:var(--dash-surface-elevated);border:1px solid var(--dash-border);border-radius:12px;color:var(--dash-text-primary);font:inherit;padding:12px 14px}
    .col-toast{position:fixed;left:50%;bottom:calc(120px + env(safe-area-inset-bottom,0px));transform:translate(-50%,12px);opacity:0;z-index:6000;background:#161d2c;color:#f5f7fb;border:1px solid rgba(0,210,255,.28);padding:10px 16px;border-radius:999px;font-size:.88rem;transition:all .25s;max-width:90vw;box-shadow:0 12px 28px rgba(0,0,0,.45)}
    .col-toast.show{opacity:1;transform:translate(-50%,0)}
    @media(min-width:1024px){.col-toast{bottom:32px}}
    @media(prefers-reduced-motion:reduce){.shimmer-card::after{animation:none}}
  `,
  async init(params = {}) {
    if (controller) controller.abort();
    controller = new AbortController();
    const root = document.getElementById("col-root");
    if (!root) return;
    if (params.id) await renderDetail(root, String(params.id), controller.signal);
    else await renderList(root, controller.signal);
  },
  dispose() {
    if (controller) {
      controller.abort();
      controller = null;
    }
  }
};
``