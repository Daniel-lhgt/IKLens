import { ref, get, update, increment, query, orderByChild, equalTo } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { auth, database } from "../firebase-config.js";
import { setFavorite } from "../favorites.js";
import { openCollectionPicker } from "../collection-picker.js";

const SKELETON_DELAY_MS = 140;
const STATE = {
  templateId: null,
  templateData: null,
  fullPromptText: "",
  isGenerating: false,
  isFav: false
};

let controller = null;
let els = {};

const safeImageUrl = (u) => (typeof u === "string" && /^https?:\/\//i.test(u.trim()) ? u.trim() : "");

function go(route, params = {}) {
  if (window.IKLensRouter && typeof window.IKLensRouter.navigate === "function") {
    window.IKLensRouter.navigate(route, params);
  } else {
    window.dispatchEvent(new CustomEvent("navigate", { detail: { route, params } }));
  }
}

function showError(msg) {
  if (!els.errorBox) return;
  els.errorBox.textContent = msg;
  els.errorBox.classList.add("visible");
}

function hideError() {
  els.errorBox?.classList.remove("visible");
}

function showOnly(state) {
  if (els.loadingState) els.loadingState.hidden = state !== "loading";
  if (els.workspace) els.workspace.hidden = state === "loading" || state === "none";
  if (els.statePreview) els.statePreview.hidden = state !== "preview";
  if (els.stateResult) els.stateResult.hidden = state !== "result";
}

function showToast(msg) {
  if (!els.copyToast) return;
  els.copyToast.textContent = msg;
  els.copyToast.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => els.copyToast.classList.remove("show"), 2500);
}

function setupImage(imgEl, placeholderEl, url, alt) {
  const safeUrl = safeImageUrl(url);
  placeholderEl.hidden = true;
  imgEl.classList.remove("is-loaded");
  imgEl.removeAttribute("src");
  imgEl.hidden = false;

  if (!safeUrl) {
    imgEl.hidden = true;
    placeholderEl.hidden = false;
    return;
  }

  imgEl.alt = alt || "Preview";
  imgEl.onload = () => {
    imgEl.classList.add("is-loaded");
    placeholderEl.hidden = true;
  };
  imgEl.onerror = () => {
    imgEl.hidden = true;
    placeholderEl.hidden = false;
  };
  imgEl.src = safeUrl;
}

async function typewriterReveal(text, element) {
  element.textContent = "";
  const cursor = document.createElement("span");
  cursor.className = "typing-cursor";
  element.appendChild(cursor);

  let displayed = "";
  for (let i = 0; i < text.length; i += 4) {
    if (!STATE.isGenerating) return;
    displayed += text.slice(i, i + 4);
    element.textContent = displayed;
    element.appendChild(cursor);
    const lastChar = displayed.slice(-1);
    await new Promise((r) => setTimeout(r, /[.!?;:]/.test(lastChar) ? 75 : 5));
  }
  cursor.remove();
}

async function handleGenerate() {
  if (STATE.isGenerating) return;
  const promptText = STATE.templateData?.prompt || "";
  if (!promptText) {
    showError("No prompt found for this template.");
    return;
  }

  hideError();
  STATE.isGenerating = true;
  els.statePreview.hidden = true;
  els.stateResult.hidden = false;
  els.topbarTitle.textContent = STATE.templateData.name || "AI Prompt";

  setupImage(els.resultImage, els.resultPlaceholder, STATE.templateData.image, STATE.templateData.name);
  els.referenceTag.hidden = !safeImageUrl(STATE.templateData.image);
  els.promptOutput.textContent = "";
  els.regenerateBtn.disabled = true;

  try {
    await typewriterReveal(promptText, els.promptOutput);
    STATE.fullPromptText = promptText;
  } finally {
    STATE.isGenerating = false;
    els.regenerateBtn.disabled = false;
  }
}

function trackCopy(templateId) {
  const user = auth.currentUser;
  if (!user || !templateId) return;
  const key = `iklens_copied_${user.uid}`;
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem(key) || "{}"); } catch {}
  if (seen[templateId]) return;
  seen[templateId] = 1;
  try { localStorage.setItem(key, JSON.stringify(seen)); } catch {}
  update(ref(database), {
    [`copies/${templateId}/${user.uid}`]: Date.now(),
    [`templates/${templateId}/copyCount`]: increment(1)
  }).catch(() => {});
}

async function handleCopy() {
  if (!STATE.fullPromptText) return;
  try {
    await navigator.clipboard.writeText(STATE.fullPromptText);
    showToast("Copied to clipboard");
    trackCopy(STATE.templateId);
  } catch {
    showError("Could not copy prompt.");
  }
}

async function toggleFavorite() {
  if (!auth.currentUser || !STATE.templateId) return;
  STATE.isFav = !STATE.isFav;
  els.favBtnTop.classList.toggle("active", STATE.isFav);
  try {
    await setFavorite(STATE.templateId, STATE.isFav);
  } catch {
    STATE.isFav = !STATE.isFav;
    els.favBtnTop.classList.toggle("active", STATE.isFav);
  }
}

async function handleShare() {
  if (!STATE.templateData) return;
  const url = `${location.origin}/s/t/${encodeURIComponent(STATE.templateId)}`;
  const name = STATE.templateData.name || "IKLens Prompt";
  const payload = {
    title: name,
    text: `I found "${name}" on IKLens. Open the link to see the look and grab the prompt.`,
    url
  };
  if (navigator.share) {
    try { await navigator.share(payload); return; } catch {}
  }
  try {
    await navigator.clipboard.writeText(`${payload.text} ${url}`);
    showToast("Share link copied");
  } catch {
    showError("Could not share.");
  }
}

async function handleDownload() {
  const url = safeImageUrl(STATE.templateData?.image);
  if (!url) return;
  try {
    showToast("Downloading reference…");
    if (url.includes("cloudinary.com")) {
      const a = document.createElement("a");
      a.href = url.replace("/upload/", "/upload/fl_attachment/");
      a.target = "_blank";
      a.rel = "noopener";
      a.click();
    } else {
      const res = await fetch(url);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `${STATE.templateData.name || "template"}.jpg`;
      a.click();
      URL.revokeObjectURL(blobUrl);
    }
  } catch {
    showError("Download failed.");
  }
}

async function handleOpenAi(url) {
  if (!STATE.fullPromptText) return;
  try {
    await navigator.clipboard.writeText(STATE.fullPromptText);
    window.open(url, "_blank", "noopener,noreferrer");
    els.aiModal.classList.remove("open");
    showToast("Prompt copied — paste into AI");
  } catch {
    showError("Could not copy prompt.");
  }
}

async function loadRelatedTemplates(category, signal) {
  if (!category || !els.relatedGrid) return;

  let shown = false;
  const timer = setTimeout(() => {
    if (signal?.aborted || !els.relatedGrid.isConnected) return;
    shown = true;
    els.relatedSection.hidden = false;
    els.relatedGrid.replaceChildren(
      ...Array.from({ length: 4 }, () => {
        const sk = document.createElement("div");
        sk.className = "gen-related-card shimmer-card";
        sk.setAttribute("aria-hidden", "true");
        return sk;
      })
    );
  }, SKELETON_DELAY_MS);

  const cancelShimmer = () => {
    clearTimeout(timer);
    if (!shown) els.relatedGrid.replaceChildren();
  };
  signal?.addEventListener("abort", cancelShimmer, { once: true });

  try {
    const q = query(ref(database, "templates"), orderByChild("category"), equalTo(category));
    const snap = await get(q);
    if (signal?.aborted) return;
    cancelShimmer();

    if (!snap.exists()) {
      els.relatedSection.hidden = true;
      return;
    }

    const cards = [];
    snap.forEach((child) => {
      if (child.key === STATE.templateId || cards.length >= 6) return;
      const t = child.val() || {};
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "gen-related-card";
      btn.setAttribute("aria-label", `Open ${t.name || "related template"}`);
      const img = document.createElement("img");
      img.loading = "lazy";
      img.decoding = "async";
      img.alt = "";
      const src = safeImageUrl(t.image);
      if (src) img.src = src;
      btn.appendChild(img);
      btn.addEventListener("click", () => go("generate", { template: child.key }), { signal });
      cards.push(btn);
    });

    if (!cards.length) {
      els.relatedSection.hidden = true;
      return;
    }

    els.relatedGrid.replaceChildren(...cards);
    els.relatedSection.hidden = false;
  } catch {
    cancelShimmer();
    els.relatedSection.hidden = true;
  }
}

function bindEvents() {
  const { signal } = controller;
  els.backBtn.addEventListener("click", () => go("gallery"), { signal });
  els.generateBtn.addEventListener("click", handleGenerate, { signal });
  els.regenerateBtn.addEventListener("click", handleGenerate, { signal });
  els.copyBtn.addEventListener("click", handleCopy, { signal });
  els.favBtnTop.addEventListener("click", toggleFavorite, { signal });
  els.collBtnTop.addEventListener("click", () => {
    if (STATE.templateId) openCollectionPicker(STATE.templateId, showToast);
  }, { signal });
  els.shareBtn.addEventListener("click", handleShare, { signal });
  els.downloadBtn.addEventListener("click", handleDownload, { signal });
  els.openAiBtn.addEventListener("click", () => els.aiModal.classList.add("open"), { signal });
  els.closeAiModal.addEventListener("click", () => els.aiModal.classList.remove("open"), { signal });
  els.aiModal.addEventListener("click", (e) => {
    if (e.target === els.aiModal) els.aiModal.classList.remove("open");
  }, { signal });
  document.querySelectorAll(".ai-app-btn").forEach((btn) => {
    btn.addEventListener("click", () => handleOpenAi(btn.dataset.url), { signal });
  });
}

export default {
  title: "Generate Prompt — IKLens",

  template: () => `
    <section class="gen-shell" id="generate-view" data-view="generate">
      <header class="gen-topbar">
        <div class="gen-topbar-left">
          <button type="button" class="gen-topbar-btn" id="backBtn" aria-label="Back to gallery">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M15 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <div>
            <h1 class="gen-topbar-title" id="topbarTitle">Generate Prompt</h1>
            <span class="gen-category-pill" id="categoryPill" hidden></span>
          </div>
        </div>
        <div class="gen-top-actions">
          <button type="button" class="gen-icon-btn" id="shareBtn" title="Share" aria-label="Share template">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
          </button>
          <button type="button" class="gen-icon-btn" id="collBtnTop" title="Save to collection" aria-label="Save to collection">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z"/></svg>
          </button>
          <button type="button" class="gen-icon-btn" id="favBtnTop" title="Favorite" aria-label="Favorite template">
            <svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
          </button>
        </div>
      </header>

      <div class="gen-loading" id="loadingState">
        <div class="gen-loading-spinner"></div>
        <span>Loading template…</span>
      </div>

      <div class="gen-error" id="errorBox" role="alert"></div>

      <div class="gen-workspace" id="workspace" hidden>
        <div class="gen-media-col">
          <section class="gen-state" id="statePreview" hidden>
            <div class="gen-image-frame">
              <img id="previewImage" class="gen-image" alt="Template preview" />
              <div class="gen-image-placeholder" id="previewPlaceholder" hidden>
                <span>No preview available</span>
              </div>
              <button type="button" class="gen-download-btn" id="downloadBtn" title="Download image" aria-label="Download image">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              </button>
            </div>
            <div class="gen-action-row">
              <button type="button" class="gen-btn-primary" id="generateBtn">
                <span id="generateBtnLabel">Generate Prompt</span>
              </button>
            </div>
          </section>

          <section class="gen-state" id="stateResult" hidden>
            <div class="gen-image-frame">
              <img id="resultImage" class="gen-image" alt="Reference image" />
              <div class="gen-image-placeholder" id="resultPlaceholder" hidden>
                <span>No preview available</span>
              </div>
              <span class="gen-ref-tag" id="referenceTag" hidden>Reference</span>
            </div>
          </section>
        </div>

        <div class="gen-inspector-col">
          <section class="gen-prompt-card">
            <div class="gen-prompt-header">
              <span class="gen-prompt-badge">AI Prompt</span>
              <span class="gen-prompt-hint">Ready to copy or send</span>
            </div>
            <div class="gen-prompt-body" id="promptOutput" aria-live="polite">Click Generate Prompt to reveal the full template instructions.</div>
            <div class="gen-action-row">
              <button type="button" class="gen-btn-icon" id="regenerateBtn" aria-label="Regenerate prompt" title="Regenerate">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
              </button>
              <button type="button" class="gen-btn-secondary" id="openAiBtn">Open in AI</button>
              <button type="button" class="gen-btn-primary" id="copyBtn">Copy Prompt</button>
            </div>
          </section>

          <section class="gen-related-section" id="relatedSection" hidden>
            <h2 class="gen-related-title">More in this category</h2>
            <div class="gen-related-grid" id="relatedGrid"></div>
          </section>
        </div>
      </div>

      <div class="copy-toast" id="copyToast" role="status" aria-live="polite">Copied to clipboard</div>

      <div class="ai-modal-backdrop" id="aiModal">
        <div class="ai-modal">
          <div class="ai-modal-head">
            <h3>Open in AI</h3>
            <button type="button" class="ai-modal-close" id="closeAiModal" aria-label="Close">✕</button>
          </div>
          <p class="ai-modal-sub">We copy the prompt first, then open your chosen tool.</p>
          <div class="ai-apps-grid">
            <button type="button" class="ai-app-btn" data-url="https://chatgpt.com">ChatGPT</button>
            <button type="button" class="ai-app-btn" data-url="https://leonardo.ai">Leonardo</button>
            <button type="button" class="ai-app-btn" data-url="https://gemini.google.com/app">Gemini</button>
            <button type="button" class="ai-app-btn" data-url="https://claude.ai/new">Claude</button>
            <button type="button" class="ai-app-btn" data-url="https://discord.com/app">Midjourney</button>
            <button type="button" class="ai-app-btn" data-url="https://playground.com">Playground</button>
          </div>
        </div>
      </div>
    </section>
  `,

  styles: `
    [data-view="generate"] {
      --gen-surface: var(--dash-surface, #0f131c);
      --gen-border: var(--dash-border, rgba(255,255,255,0.08));
      --gen-text: var(--dash-text-primary, #f3f5f9);
      --gen-secondary: var(--dash-text-secondary, #94a3b8);
      --gen-muted: var(--dash-text-muted, #64748b);
      --gen-cyan: var(--dash-cyan, #00d2ff);
      --gen-gradient: var(--dash-gradient, linear-gradient(135deg, #8a2be2, #00d2ff));
    }

    #generate-view { width: 100%; max-width: 1120px; margin: 0 auto; padding: 8px 0 48px; color: var(--gen-text); }
    .gen-topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 20px; }
    .gen-topbar-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
    .gen-topbar-btn {
      width: 42px; height: 42px; border-radius: 50%; border: 1px solid var(--gen-border);
      background: var(--gen-surface); color: var(--gen-text); display: inline-flex;
      align-items: center; justify-content: center; cursor: pointer; flex: none;
    }
    .gen-topbar-btn svg { width: 18px; height: 18px; }
    .gen-topbar-title { font-size: clamp(1.2rem, 3vw, 1.6rem); font-weight: 800; letter-spacing: -0.02em; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .gen-category-pill { display: inline-block; margin-top: 3px; font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--gen-cyan); }

    .gen-top-actions { display: flex; gap: 8px; }
    .gen-icon-btn {
      width: 40px; height: 40px; border-radius: 50%; border: 1px solid var(--gen-border);
      background: var(--gen-surface); color: var(--gen-secondary); display: inline-flex;
      align-items: center; justify-content: center; cursor: pointer;
    }
    .gen-icon-btn svg { width: 18px; height: 18px; fill: transparent; stroke: currentColor; stroke-width: 2; }
    .gen-icon-btn:hover { color: var(--gen-text); border-color: rgba(0,210,255,0.35); }
    .gen-icon-btn#favBtnTop.active { border-color: rgba(239,68,68,0.5); background: rgba(239,68,68,0.12); }
    .gen-icon-btn#favBtnTop.active svg { fill: #ef4444; stroke: #ef4444; }

    .gen-workspace { display: grid; grid-template-columns: 1fr; gap: 20px; align-items: start; }
    .gen-media-col, .gen-inspector-col { display: flex; flex-direction: column; gap: 18px; min-width: 0; }
    .gen-state { display: flex; flex-direction: column; gap: 14px; }
    .gen-state[hidden] { display: none !important; }

    .gen-image-frame {
      position: relative; width: 100%; aspect-ratio: 4 / 5; max-height: 620px;
      border-radius: 22px; overflow: hidden; background: #07090e;
      border: 1px solid var(--gen-border); box-shadow: 0 18px 42px rgba(0,0,0,0.42);
    }
    .gen-image { width: 100%; height: 100%; object-fit: cover; display: block; opacity: 0; transition: opacity 0.3s ease; }
    .gen-image.is-loaded { opacity: 1; }
    .gen-image[hidden] { display: none; }
    .gen-image-placeholder { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--gen-muted); }
    .gen-image-placeholder[hidden] { display: none; }
    .gen-ref-tag { position: absolute; top: 14px; right: 14px; padding: 6px 12px; border-radius: 999px; background: rgba(7,9,14,0.78); border: 1px solid rgba(255,255,255,0.14); font-size: 0.76rem; font-weight: 700; }
    .gen-download-btn {
      position: absolute; bottom: 14px; right: 14px; width: 42px; height: 42px; border-radius: 50%;
      border: 1px solid rgba(255,255,255,0.18); background: rgba(7,9,14,0.78); color: #fff;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    }
    .gen-download-btn svg { width: 18px; height: 18px; }

    .gen-prompt-card, .gen-related-section {
      background:
        radial-gradient(circle at 100% 0%, rgba(0,210,255,0.09), transparent 50%),
        var(--gen-surface);
      border: 1px solid var(--gen-border); border-radius: 22px; padding: 22px;
      box-shadow: 0 16px 36px rgba(0,0,0,0.32);
    }
    .gen-prompt-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
    .gen-prompt-badge { font-size: 0.75rem; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: var(--gen-cyan); padding: 4px 10px; border-radius: 999px; background: rgba(0,210,255,0.12); border: 1px solid rgba(0,210,255,0.28); }
    .gen-prompt-hint { font-size: 0.8rem; color: var(--gen-muted); }
    .gen-prompt-body {
      background: rgba(7,9,14,0.72); border: 1px solid var(--gen-border); border-radius: 16px;
      padding: 18px; min-height: 170px; max-height: 360px; overflow-y: auto;
      line-height: 1.72; font-size: 0.96rem; white-space: pre-wrap; word-break: break-word;
    }

    .gen-action-row { display: flex; align-items: center; gap: 10px; margin-top: 14px; flex-wrap: wrap; }
    .gen-btn-primary {
      flex: 1 1 150px; min-height: 48px; padding: 0 22px; border: 0; border-radius: 999px;
      background: var(--gen-gradient); color: #fff; font: inherit; font-weight: 700; cursor: pointer;
      box-shadow: 0 8px 24px rgba(0,210,255,0.2), 0 4px 16px rgba(138,43,226,0.34);
    }
    .gen-btn-secondary {
      flex: 1 1 130px; min-height: 48px; padding: 0 18px; border-radius: 999px;
      border: 1px solid rgba(0,210,255,0.32); background: rgba(0,210,255,0.09);
      color: #e6fbff; font: inherit; font-weight: 700; cursor: pointer;
    }
    .gen-btn-icon {
      width: 48px; height: 48px; border-radius: 50%; border: 1px solid var(--gen-border);
      background: rgba(255,255,255,0.04); color: var(--gen-text); display: inline-flex;
      align-items: center; justify-content: center; cursor: pointer; flex: none;
    }
    .gen-btn-icon svg { width: 18px; height: 18px; }

    .gen-related-title { font-size: 1rem; font-weight: 700; margin: 0 0 14px; }
    .gen-related-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
    .gen-related-card {
      padding: 0; aspect-ratio: 4 / 5; border-radius: 14px; overflow: hidden;
      border: 1px solid var(--gen-border); background: #07090e; cursor: pointer;
    }
    .gen-related-card img { width: 100%; height: 100%; object-fit: cover; display: block; }

    .ai-modal-backdrop { position: fixed; inset: 0; background: rgba(4,6,11,0.78); backdrop-filter: blur(8px); z-index: 1000; display: flex; align-items: flex-end; justify-content: center; opacity: 0; pointer-events: none; transition: opacity 0.25s; }
    .ai-modal-backdrop.open { opacity: 1; pointer-events: auto; }
    .ai-modal { width: 100%; max-width: 520px; background: var(--gen-surface); border: 1px solid var(--gen-border); border-radius: 24px 24px 0 0; padding: 24px; transform: translateY(100%); transition: transform 0.28s cubic-bezier(0.16,1,0.3,1); }
    .ai-modal-backdrop.open .ai-modal { transform: translateY(0); }
    .ai-modal-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
    .ai-modal-head h3 { margin: 0; font-size: 1.15rem; font-weight: 800; }
    .ai-modal-close { border: 0; background: transparent; color: var(--gen-muted); font-size: 1.2rem; cursor: pointer; }
    .ai-modal-sub { font-size: 0.86rem; color: var(--gen-secondary); margin: 0 0 18px; }
    .ai-apps-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
    .ai-app-btn { padding: 14px; border-radius: 14px; border: 1px solid var(--gen-border); background: rgba(9,13,22,0.75); color: var(--gen-text); font: inherit; font-weight: 700; cursor: pointer; }
    .ai-app-btn:hover { border-color: rgba(0,210,255,0.4); }

    .typing-cursor { display: inline-block; width: 2px; height: 1.05em; background: var(--gen-cyan); margin-left: 3px; animation: blink 0.9s step-end infinite; vertical-align: text-bottom; }
    @keyframes blink { 0%,100% { opacity: 1; } 50% { opacity: 0; } }

    .copy-toast {
      position: fixed; bottom: calc(90px + env(safe-area-inset-bottom, 0px)); left: 50%;
      transform: translateX(-50%) translateY(12px); background: #141c2c;
      border: 1px solid rgba(0,210,255,0.35); color: #34d399; padding: 10px 20px;
      border-radius: 999px; font-size: 0.86rem; font-weight: 700; opacity: 0;
      pointer-events: none; transition: opacity 0.25s, transform 0.25s; z-index: 500;
    }
    .copy-toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
    .gen-error { background: rgba(248,113,113,0.12); border: 1px solid rgba(248,113,113,0.35); color: #f87171; padding: 12px 16px; border-radius: 14px; font-size: 0.9rem; display: none; margin-bottom: 14px; }
    .gen-error.visible { display: block; }
    .gen-loading { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; min-height: 45vh; color: var(--gen-muted); }
    .gen-loading-spinner { width: 36px; height: 36px; border: 3px solid rgba(0,210,255,0.16); border-top-color: var(--gen-cyan); border-radius: 50%; animation: spin 0.9s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .gen-loading[hidden] { display: none !important; }

    .shimmer-card { position: relative; overflow: hidden; background: rgba(16,21,33,0.85); }
    .shimmer-card::after { content: ""; position: absolute; inset: 0; transform: translateX(-100%); background: linear-gradient(90deg, transparent, rgba(255,255,255,0.07), rgba(0,210,255,0.06), transparent); animation: genShimmer 1.5s cubic-bezier(0.4,0,0.2,1) infinite; }
    @keyframes genShimmer { 100% { transform: translateX(100%); } }

    @media (min-width: 900px) {
      .gen-workspace { grid-template-columns: minmax(0, 420px) minmax(0, 1fr); gap: 24px; }
      .gen-media-col { position: sticky; top: 92px; }
    }
  `,

  async init(params = {}) {
    if (controller) controller.abort();
    controller = new AbortController();
    const { signal } = controller;

    els = {
      backBtn: document.getElementById("backBtn"),
      topbarTitle: document.getElementById("topbarTitle"),
      categoryPill: document.getElementById("categoryPill"),
      shareBtn: document.getElementById("shareBtn"),
      favBtnTop: document.getElementById("favBtnTop"),
      collBtnTop: document.getElementById("collBtnTop"),
      downloadBtn: document.getElementById("downloadBtn"),
      loadingState: document.getElementById("loadingState"),
      workspace: document.getElementById("workspace"),
      errorBox: document.getElementById("errorBox"),
      statePreview: document.getElementById("statePreview"),
      previewImage: document.getElementById("previewImage"),
      previewPlaceholder: document.getElementById("previewPlaceholder"),
      generateBtn: document.getElementById("generateBtn"),
      generateBtnLabel: document.getElementById("generateBtnLabel"),
      stateResult: document.getElementById("stateResult"),
      resultImage: document.getElementById("resultImage"),
      resultPlaceholder: document.getElementById("resultPlaceholder"),
      referenceTag: document.getElementById("referenceTag"),
      promptOutput: document.getElementById("promptOutput"),
      copyBtn: document.getElementById("copyBtn"),
      openAiBtn: document.getElementById("openAiBtn"),
      regenerateBtn: document.getElementById("regenerateBtn"),
      copyToast: document.getElementById("copyToast"),
      relatedSection: document.getElementById("relatedSection"),
      relatedGrid: document.getElementById("relatedGrid"),
      aiModal: document.getElementById("aiModal"),
      closeAiModal: document.getElementById("closeAiModal")
    };

    STATE.templateId = params.template || null;
    STATE.isGenerating = false;
    STATE.fullPromptText = "";
    STATE.isFav = false;
    els.favBtnTop.classList.remove("active");
    els.relatedSection.hidden = true;
    els.aiModal.classList.remove("open");

    bindEvents();

    if (!STATE.templateId) {
      showError("No template selected.");
      showOnly("none");
      return;
    }

    showOnly("loading");
    hideError();

    try {
      const snap = await get(ref(database, `templates/${STATE.templateId}`));
      if (signal.aborted) return;
      if (!snap.exists()) {
        showError("Template not found.");
        showOnly("none");
        return;
      }

      const data = snap.val() || {};
      STATE.templateData = {
        id: STATE.templateId,
        name: data.name || "Untitled Template",
        image: data.image || "",
        prompt: data.prompt || "",
        category: data.category || ""
      };

      els.topbarTitle.textContent = STATE.templateData.name;
      if (STATE.templateData.category) {
        els.categoryPill.textContent = STATE.templateData.category;
        els.categoryPill.hidden = false;
      } else {
        els.categoryPill.hidden = true;
      }

      if (auth.currentUser) {
        try {
          const favSnap = await get(ref(database, `favorites/${auth.currentUser.uid}/${STATE.templateId}`));
          if (favSnap.exists()) {
            STATE.isFav = true;
            els.favBtnTop.classList.add("active");
          }
        } catch {}
      }
      if (signal.aborted) return;

      loadRelatedTemplates(STATE.templateData.category, signal);
      setupImage(els.previewImage, els.previewPlaceholder, STATE.templateData.image, STATE.templateData.name);
      els.generateBtn.disabled = false;
      els.generateBtnLabel.textContent = "Generate Prompt";
      showOnly("preview");
    } catch {
      showError("Failed to load template.");
      showOnly("none");
    }
  },

  dispose() {
    STATE.isGenerating = false;
    if (controller) {
      controller.abort();
      controller = null;
    }
  }
};