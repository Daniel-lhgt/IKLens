/* =====================================================
   IKLens Admin — AI Prompt Enhancer module (IPPS v1.0)
   =====================================================
   Responsibilities:
     · API key management (save / replace / delete via RTDB)
     · Batch enhancement runner (all / by category / single)
     · Live progress bar + cancel
     · Review queue with before/after + QC breakdown
     · Approve & publish (idempotent, reversible)
     · Reject (keeps original untouched)

   Caller (app.js) must invoke initEnhancer() AFTER
   the admin is authenticated. See the doc block at the
   bottom of this file for the exact init contract.
   ===================================================== */

import {
  ref,
  get,
  update,
  onValue
} from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";

/* ---------- Config ---------- */
const ENDPOINT =
  "https://us-central1-iklens-9354a.cloudfunctions.net/enhanceTemplate";
const CONCURRENCY = 3;            // parallel CF calls
const MAX_RETRY_ON_429 = 2;       // backoff retries per template
const RETRY_BASE_MS = 2000;       // 2s, 4s

/* ---------- Error codes that should halt the batch ---------- */
const FATAL_ERRORS = new Set([
  "no_api_key",
  "invalid_api_key",
  "not_admin",
  "unauthorized",
  "invalid_token"
]);

/* =====================================================
   Public initializer
   ===================================================== */
export function initEnhancer(ctx) {
  const {
    auth,
    database,
    getAdminUid,
    getTemplatesCache,
    showToast,
    formatDate,
    loadTemplates
  } = ctx;

  /* =========================================
     DOM
     ========================================= */
  const totalEl         = document.getElementById("enhStatTotal");
  const enhancedEl      = document.getElementById("enhStatEnhanced");
  const pendingEl       = document.getElementById("enhStatPending");
  const enhancerCount   = document.getElementById("enhancerCount");
  const enhancerBadge   = document.getElementById("enhancerBadge");

  const keyNotSet       = document.getElementById("enhKeyNotSet");
  const keySetWrap      = document.getElementById("enhKeySet");
  const keyInput        = document.getElementById("enhKeyInput");
  const keySaveBtn      = document.getElementById("enhKeySaveBtn");
  const keyReplaceBtn   = document.getElementById("enhKeyReplaceBtn");
  const keyDeleteBtn    = document.getElementById("enhKeyDeleteBtn");
  const keySetLabel     = document.getElementById("enhKeySetLabel");

  const allBtn          = document.getElementById("enhAllBtn");
  const catBtn          = document.getElementById("enhCatBtn");
  const pickBtn         = document.getElementById("enhPickBtn");

  const progressWrap    = document.getElementById("enhProgress");
  const progressBar     = document.getElementById("enhProgressBar");
  const progressCount   = document.getElementById("enhProgressCount");
  const progressLabel   = document.getElementById("enhProgressLabel");
  const cancelBtn       = document.getElementById("enhCancelBtn");

  const reviewWrap      = document.getElementById("reviewWrap");
  const reviewCount     = document.getElementById("reviewCount");

  /* Review modal */
  const reviewModal         = document.getElementById("reviewModal");
  const reviewModalClose    = document.getElementById("reviewModalClose");
  const reviewMeta          = document.getElementById("reviewMeta");
  const reviewOrigTitle     = document.getElementById("reviewOrigTitle");
  const reviewOrigBody      = document.getElementById("reviewOrigBody");
  const reviewNewTitle      = document.getElementById("reviewNewTitle");
  const reviewNewBody       = document.getElementById("reviewNewBody");
  const reviewQC            = document.getElementById("reviewQC");
  const reviewQCDetail      = document.getElementById("reviewQCDetail");
  const reviewEditPrompt    = document.getElementById("reviewEditPrompt");
  const reviewApproveBtn    = document.getElementById("reviewApproveBtn");
  const reviewApproveLabel  = document.getElementById("reviewApproveLabel");
  const reviewRejectBtn     = document.getElementById("reviewRejectBtn");
  const reviewCancelBtn     = document.getElementById("reviewCancelBtn");

  /* =========================================
     State
     ========================================= */
  let enhancementsCache = {};        // templateId -> { current, versions:{} }
  let keyConfigured     = false;
  let running           = false;
  let cancelRequested   = false;

  /* Review modal state */
  let activeTemplateId = null;
  let activeVersionId  = null;

  /* =========================================
     Live subscription — promptEnhancements
     Keeps stats + queue fresh across devices.
     ========================================= */
  onValue(ref(database, "promptEnhancements"), (snap) => {
    enhancementsCache = snap.exists() ? (snap.val() || {}) : {};
    renderStats();
    renderReviewQueue();
  }, (err) => {
    console.error("[Enhancer] subscribe failed:", err);
  });

  /* =========================================
     Live subscription — enhancerConfig/meta
     (key presence only; we never read the key value)
     ========================================= */
  onValue(ref(database, "enhancerConfig/meta"), (snap) => {
    const meta = snap.val() || {};
    keyConfigured = !!meta.keySetAt;
    if (keyConfigured) {
      keyNotSet.hidden = true;
      keySetWrap.hidden = false;
      keySetLabel.textContent = `Key set ${formatDate(meta.keySetAt)}`;
    } else {
      keyNotSet.hidden = false;
      keySetWrap.hidden = true;
    }
  }, (err) => {
    console.error("[Enhancer] key meta subscribe failed:", err);
  });

  /* =========================================
     Key management
     ========================================= */
  keySaveBtn.addEventListener("click", async () => {
    const key = keyInput.value.trim();
    if (!key) return showToast("Paste a key first.", "error");
    if (key.length < 20) return showToast("That key looks too short.", "error");
    if (!/^AIza/i.test(key)) {
      if (!window.confirm(
        "Gemini keys usually start with 'AIza'. Save anyway?"
      )) return;
    }

    keySaveBtn.disabled = true;
    try {
      await update(ref(database), {
        "enhancerConfig/geminiKey": key,
        "enhancerConfig/meta/keySetAt": Date.now(),
        "enhancerConfig/meta/keySetBy": getAdminUid()
      });
      keyInput.value = "";
      showToast("Key saved.");
    } catch (e) {
      console.error("[Enhancer] save key failed:", e);
      showToast("Could not save key.", "error");
    } finally {
      keySaveBtn.disabled = false;
    }
  });

  keyReplaceBtn.addEventListener("click", () => {
    keyNotSet.hidden = false;
    keySetWrap.hidden = true;
    setTimeout(() => keyInput.focus(), 60);
  });

  keyDeleteBtn.addEventListener("click", async () => {
    if (!window.confirm(
      "Delete the saved key? Enhancements will stop working until you set a new one."
    )) return;
    try {
      await update(ref(database), {
        "enhancerConfig/geminiKey": null,
        "enhancerConfig/meta/keySetAt": null,
        "enhancerConfig/meta/keySetBy": null
      });
      showToast("Key deleted.");
    } catch {
      showToast("Could not delete key.", "error");
    }
  });

  /* =========================================
     Stats render
     ========================================= */
  function renderStats() {
    const tpl = getTemplatesCache() || {};
    const allIds = Object.keys(tpl);

    let enhanced = 0;
    let awaiting = 0;

    for (const id of allIds) {
      const bundle = enhancementsCache[id];
      const curId = bundle?.current;
      if (curId) {
        enhanced++;
        const v = bundle.versions?.[curId];
        if (v?.status === "awaiting_approval") awaiting++;
      }
    }

    /* Also count qc_failed versions not yet promoted to current */
    for (const id of allIds) {
      const bundle = enhancementsCache[id];
      if (!bundle?.versions) continue;
      if (bundle.current) continue; // already counted as awaiting above
      for (const v of Object.values(bundle.versions)) {
        if (v?.status === "awaiting_approval") { awaiting++; break; }
      }
    }

    totalEl.textContent = allIds.length;
    enhancedEl.textContent = enhanced;
    pendingEl.textContent = awaiting;
    enhancerCount.textContent = allIds.length ? `${allIds.length} total` : "";

    if (awaiting > 0) {
      enhancerBadge.textContent = awaiting > 9 ? "9+" : String(awaiting);
      enhancerBadge.style.display = "";
    } else {
      enhancerBadge.style.display = "none";
    }
  }

  /* =========================================
     Cloud Function call (one template)
     ========================================= */
  async function callEnhanceOne(templateId, { force = false } = {}) {
    const user = auth.currentUser;
    if (!user) return { ok: false, error: "unauthorized" };

    let token;
    try {
      token = await user.getIdToken();
    } catch {
      return { ok: false, error: "unauthorized" };
    }

    let res;
    try {
      res = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ templateId, force })
      });
    } catch (e) {
      return { ok: false, error: "network", message: String(e) };
    }

    let json = {};
    try { json = await res.json(); } catch { /* non-json */ }

    if (res.status === 429) {
      return { ok: false, error: "rate_limited", message: json?.message || "" };
    }
    if (!res.ok) {
      return {
        ok: false,
        error: json.error || `http_${res.status}`,
        message: json.message || "",
        issues: json.issues || [],
        detail: json
      };
    }
    return { ok: true, ...json };
  }

  /* With backoff on 429 */
  async function callEnhanceOneWithRetry(templateId) {
    let last;
    for (let attempt = 0; attempt <= MAX_RETRY_ON_429; attempt++) {
      last = await callEnhanceOne(templateId);
      if (last.ok) return last;
      if (last.error !== "rate_limited") return last;
      if (attempt < MAX_RETRY_ON_429) {
        const wait = RETRY_BASE_MS * Math.pow(2, attempt);
        await sleep(wait);
        if (cancelRequested) return last;
      }
    }
    return last;
  }

  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  /* =========================================
     Batch runner
     ========================================= */
  async function runBatch(templateIds, label = "Enhancing") {
    if (running) return showToast("A batch is already running.", "error");
    if (!keyConfigured) return showToast("Set your API key first.", "error");
    if (!templateIds.length) return showToast("Nothing to enhance.");

    running = true;
    cancelRequested = false;

    const queue = [...templateIds];
    const total = queue.length;
    let done = 0, ok = 0, skipped = 0, failed = 0;
    let halted = null;   // reason string if we abort

    progressWrap.hidden = false;
    progressBar.style.width = "0%";
    progressLabel.textContent = label;
    progressCount.textContent = `0 / ${total}`;
    cancelBtn.textContent = "Stop";
    cancelBtn.disabled = false;

    const worker = async () => {
      while (queue.length && !cancelRequested && !halted) {
        const id = queue.shift();
        let r;
        try {
          r = await callEnhanceOneWithRetry(id);
        } catch (e) {
          console.error("[Enhancer] call threw:", id, e);
          r = { ok: false, error: "thrown", message: String(e) };
        }

        if (r.ok) {
          if (r.skipped) skipped++;
          else ok++;
        } else {
          failed++;
          if (FATAL_ERRORS.has(r.error)) {
            halted = r.error;
            cancelRequested = true;
            showToast(r.message || `Enhancement halted: ${r.error}`, "error");
          }
        }

        done++;
        progressBar.style.width = `${Math.round((done / total) * 100)}%`;
        progressCount.textContent = `${done} / ${total}`;
      }
    };

    const workers = Array.from(
      { length: Math.min(CONCURRENCY, total) },
      () => worker()
    );
    await Promise.all(workers);

    progressLabel.textContent = halted
      ? "Halted"
      : (cancelRequested ? "Stopped" : "Done");
    cancelBtn.disabled = true;

    /* Refresh templates so card grid reflects new titles/prompts */
    try { await loadTemplates(); } catch { /* ignore */ }

    const parts = [];
    if (ok)      parts.push(`${ok} enhanced`);
    if (skipped) parts.push(`${skipped} skipped`);
    if (failed)  parts.push(`${failed} failed`);

    const summary = halted
      ? `Halted (${halted}) · ${parts.join(" · ") || "0 processed"}`
      : parts.join(" · ") || "Nothing to do.";
    showToast(summary, halted ? "error" : "success");

    setTimeout(() => { progressWrap.hidden = true; }, 1800);
    running = false;
  }

  cancelBtn.addEventListener("click", () => {
    cancelRequested = true;
    cancelBtn.disabled = true;
    progressLabel.textContent = "Stopping…";
  });

  /* =========================================
     Action buttons
     ========================================= */
  allBtn.addEventListener("click", () => {
    if (!keyConfigured) return showToast("Set your API key first.", "error");
    const tpl = getTemplatesCache() || {};
    const ids = Object.keys(tpl).filter(id => !enhancementsCache[id]?.current);
    if (!ids.length) return showToast("Every template is already enhanced.");
    if (!window.confirm(
      `Enhance ${ids.length} template${ids.length === 1 ? "" : "s"}?\n\n` +
      `This can take a few minutes. Templates that already have a current ` +
      `enhancement are skipped.`
    )) return;
    runBatch(ids, "Enhancing all");
  });

  catBtn.addEventListener("click", () => {
    if (!keyConfigured) return showToast("Set your API key first.", "error");
    const tpl = getTemplatesCache() || {};
    const cats = [...new Set(
      Object.values(tpl).map(t => t.category).filter(Boolean)
    )].sort();
    if (!cats.length) return showToast("No categories found.");

    const pick = window.prompt(
      `Which category to enhance?\n\nOptions: ${cats.join(", ")}`
    );
    if (!pick) return;
    const needle = pick.trim().toLowerCase();
    if (!cats.includes(needle)) {
      return showToast(`"${pick}" is not a known category.`, "error");
    }
    const ids = Object.keys(tpl).filter(id => {
      const t = tpl[id];
      return (t.category || "").toLowerCase() === needle
          && !enhancementsCache[id]?.current;
    });
    if (!ids.length) return showToast(`No un-enhanced templates in "${needle}".`);
    if (!window.confirm(
      `Enhance ${ids.length} template${ids.length === 1 ? "" : "s"} in "${needle}"?`
    )) return;
    runBatch(ids, `Enhancing ${needle}`);
  });

  pickBtn.addEventListener("click", () => {
    if (!keyConfigured) return showToast("Set your API key first.", "error");
    const tpl = getTemplatesCache() || {};
    const id = window.prompt(
      "Paste a template ID to enhance.\n\n" +
      "Tip: the ✨ button on each template card does this without typing an ID."
    );
    if (!id) return;
    const trimmed = id.trim();
    if (!tpl[trimmed]) return showToast("Template not found.", "error");
    runBatch([trimmed], "Enhancing one");
  });

  /* Public hook used by the template-card ✨ button in app.js */
  window.__iklensEnhancer = {
    enhanceOne(templateId) {
      if (!keyConfigured) {
        showToast("Set your API key first.", "error");
        return;
      }
      runBatch([templateId], "Enhancing one");
    }
  };

  /* =========================================
     Review queue
     ========================================= */
  function renderReviewQueue() {
    /* Flatten to a list of {templateId, versionId, v} */
    const items = [];
    for (const [templateId, bundle] of Object.entries(enhancementsCache)) {
      const versions = bundle?.versions || {};
      for (const [versionId, v] of Object.entries(versions)) {
        if (!v) continue;
        if (v.status === "awaiting_approval" || v.status === "qc_failed") {
          items.push({ templateId, versionId, v });
        }
      }
    }
    items.sort((a, b) => (b.v.createdAt || 0) - (a.v.createdAt || 0));

    reviewCount.textContent = items.length ? `${items.length} pending` : "";

    if (!items.length) {
      reviewWrap.innerHTML = `
        <div class="empty">
          <div class="empty-icon">✨</div>
          <div class="empty-title">Nothing to review</div>
          <div class="empty-text">Enhance some templates to see them here.</div>
        </div>`;
      return;
    }

    const list = document.createElement("div");
    list.className = "submission-list";

    for (const { templateId, versionId, v } of items) {
      list.appendChild(buildReviewCard(templateId, versionId, v));
    }

    reviewWrap.innerHTML = "";
    reviewWrap.appendChild(list);
  }

  function buildReviewCard(templateId, versionId, v) {
    const card = document.createElement("div");
    card.className = "sub-card";
    card.style.gridTemplateColumns = "1fr";

    const body = document.createElement("div");
    body.className = "sub-body";

    /* Title (enhanced) */
    const title = document.createElement("div");
    title.className = "sub-title";
    title.textContent = v.enhancedTitle || v.originalTitle || "(untitled)";
    body.appendChild(title);

    /* Meta row */
    const metaRow = document.createElement("div");
    metaRow.className = "sub-meta-row";

    const statusBadge = document.createElement("span");
    statusBadge.className = "sub-badge " + (v.status === "qc_failed" ? "rejected" : "pending");
    statusBadge.textContent = v.status === "qc_failed" ? "QC failed" : "Awaiting review";
    metaRow.appendChild(statusBadge);

    const typeBadge = document.createElement("span");
    typeBadge.className = "sub-badge cat";
    typeBadge.textContent = v.detectedPromptType || v.category || "—";
    metaRow.appendChild(typeBadge);

    const qcTotal = v.qc?.total ?? 0;
    const qcBadge = document.createElement("span");
    qcBadge.className = "sub-badge";
    qcBadge.style.background = qcTotal >= 7
      ? "rgba(0,210,255,0.15)" : "rgba(251,191,36,0.15)";
    qcBadge.style.color = qcTotal >= 7 ? "var(--cyan)" : "var(--warning)";
    qcBadge.textContent = `QC ${typeof qcTotal === "number" ? qcTotal.toFixed(1) : "—"}/10`;
    metaRow.appendChild(qcBadge);

    if (v.createdAt) {
      const dateEl = document.createElement("span");
      dateEl.className = "sub-date";
      dateEl.textContent = formatDate(v.createdAt);
      metaRow.appendChild(dateEl);
    }
    body.appendChild(metaRow);

    /* Prompt preview */
    if (v.enhancedPrompt) {
      const promptEl = document.createElement("div");
      promptEl.className = "sub-prompt";
      promptEl.textContent = v.enhancedPrompt;
      body.appendChild(promptEl);
    }

    /* Actions */
    const actions = document.createElement("div");
    actions.className = "sub-actions";

    const reviewBtn = document.createElement("button");
    reviewBtn.className = "btn-sm primary";
    reviewBtn.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i> Review';
    reviewBtn.addEventListener("click", () =>
      openReview(templateId, versionId)
    );
    actions.appendChild(reviewBtn);

    const rejectBtn = document.createElement("button");
    rejectBtn.className = "btn-sm danger";
    rejectBtn.innerHTML = '<i class="fa-solid fa-xmark"></i> Reject';
    rejectBtn.addEventListener("click", () =>
      rejectVersion(templateId, versionId)
    );
    actions.appendChild(rejectBtn);

    body.appendChild(actions);
    card.appendChild(body);
    return card;
  }

  /* =========================================
     Review modal
     ========================================= */
  function openReview(templateId, versionId) {
    const v = enhancementsCache[templateId]?.versions?.[versionId];
    if (!v) return;

    activeTemplateId = templateId;
    activeVersionId  = versionId;

    reviewMeta.textContent =
      `Template ${templateId} · ${v.model || "—"} · ` +
      `${v.tokensIn || 0} in / ${v.tokensOut || 0} out · ` +
      `${formatDate(v.createdAt)}`;

    reviewOrigTitle.textContent = v.originalTitle || "(untitled)";
    reviewOrigBody.textContent  = v.originalPrompt || "";

    reviewNewTitle.textContent = v.enhancedTitle || "(untitled)";
    reviewNewBody.textContent  = v.enhancedPrompt || "";
    reviewEditPrompt.value     = v.enhancedPrompt || "";

    const qcTotal = typeof v.qc?.total === "number" ? v.qc.total : 0;
    reviewQC.textContent = `QC ${qcTotal.toFixed(1)}/10`;
    reviewQC.classList.remove("low", "fail");
    if (qcTotal < 7)  reviewQC.classList.add("low");
    if (v.status === "qc_failed") reviewQC.classList.add("fail");

    /* QC detail line */
    const lines = [];
    if (v.qc?.scores) {
      const s = v.qc.scores;
      const fmt = (x) => typeof x === "number" ? x.toFixed(1) : "—";
      lines.push(
        `conceptFidelity ${fmt(s.conceptFidelity)} · ` +
        `visualDetail ${fmt(s.visualDetail)} · ` +
        `technicalCoherence ${fmt(s.technicalCoherence)} · ` +
        `completeness ${fmt(s.completeness)} · ` +
        `nonRepetitive ${fmt(s.nonRepetitive)} · ` +
        `actionability ${fmt(s.actionability)}`
      );
    }
    if (Array.isArray(v.qc?.issues) && v.qc.issues.length) {
      lines.push("Issues: " + v.qc.issues.join(" · "));
    }
    if (Array.isArray(v.droppedDetails) && v.droppedDetails.length) {
      lines.push("Dropped from original: " + v.droppedDetails.join(" · "));
    }
    reviewQCDetail.textContent = lines.join("\n");

    /* Publish button — only allow when QC passed */
    const canPublish = v.status === "awaiting_approval";
    reviewApproveBtn.disabled = !canPublish;
    reviewApproveBtn.title = canPublish
      ? "Publish to templates"
      : "QC failed — reject this version or retry enhancement";

    reviewModal.classList.add("open");
  }

  function closeReview() {
    reviewModal.classList.remove("open");
    activeTemplateId = null;
    activeVersionId  = null;
  }

  reviewModalClose.addEventListener("click", closeReview);
  reviewCancelBtn.addEventListener("click", closeReview);
  reviewModal.addEventListener("click", (e) => {
    if (e.target === reviewModal) closeReview();
  });

  /* Approve & publish */
  reviewApproveBtn.addEventListener("click", async () => {
    if (!activeTemplateId || !activeVersionId) return;
    const v = enhancementsCache[activeTemplateId]?.versions?.[activeVersionId];
    if (!v) return;
    if (v.status !== "awaiting_approval") {
      return showToast("This version did not pass QC. Reject or re-enhance.", "error");
    }

    const editedPrompt = reviewEditPrompt.value.trim();
    if (!editedPrompt) return showToast("Prompt cannot be empty.", "error");

    reviewApproveBtn.disabled = true;
    reviewApproveLabel.innerHTML =
      '<span class="spinner" style="width:16px;height:16px;border-width:2px;"></span> Publishing…';

    try {
      const now = Date.now();
      const updates = {};

      /* Publish only these fields — never touch image, category, createdAt, etc. */
      updates[`templates/${activeTemplateId}/name`]   = v.enhancedTitle;
      updates[`templates/${activeTemplateId}/prompt`] = editedPrompt;

      updates[`promptEnhancements/${activeTemplateId}/versions/${activeVersionId}/status`] =
        "published";
      updates[`promptEnhancements/${activeTemplateId}/versions/${activeVersionId}/publishedAt`] =
        now;
      updates[`promptEnhancements/${activeTemplateId}/versions/${activeVersionId}/publishedPrompt`] =
        editedPrompt;
      updates[`promptEnhancements/${activeTemplateId}/versions/${activeVersionId}/publishedBy`] =
        getAdminUid();

      updates[`promptEnhancements/${activeTemplateId}/current`] = activeVersionId;

      await update(ref(database), updates);

      showToast("Published.");
      closeReview();
      try { await loadTemplates(); } catch { /* ignore */ }
    } catch (e) {
      console.error("[Enhancer] publish failed:", e);
      showToast("Publish failed. Try again.", "error");
    } finally {
      reviewApproveBtn.disabled = false;
      reviewApproveLabel.textContent = "Approve & Publish";
    }
  });

  /* Reject (both from modal and inline) */
  reviewRejectBtn.addEventListener("click", async () => {
    if (!activeTemplateId || !activeVersionId) return;
    if (!window.confirm(
      "Reject this enhancement? The original template stays unchanged."
    )) return;
    await rejectVersion(activeTemplateId, activeVersionId, { fromModal: true });
  });

  async function rejectVersion(templateId, versionId, { fromModal = false } = {}) {
    try {
      await update(
        ref(database, `promptEnhancements/${templateId}/versions/${versionId}`),
        {
          status: "rejected",
          rejectedAt: Date.now(),
          rejectedBy: getAdminUid()
        }
      );
      showToast("Rejected.");
      if (fromModal) closeReview();
    } catch (e) {
      console.error("[Enhancer] reject failed:", e);
      showToast("Could not reject.", "error");
    }
  }

  /* =========================================
     ESC closes review modal (app.js handles
     the other three modals)
     ========================================= */
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (reviewModal.classList.contains("open")) closeReview();
  });

  /* =========================================
     Boot: initial render + load
     ========================================= */
  (async () => {
    try {
      /* Read once so the tab isn't blank before the subscription lands */
      const snap = await get(ref(database, "promptEnhancements"));
      enhancementsCache = snap.exists() ? (snap.val() || {}) : {};
      renderStats();
      renderReviewQueue();
    } catch (e) {
      console.error("[Enhancer] initial load failed:", e);
      reviewWrap.innerHTML = `
        <div class="empty">
          <div class="empty-icon">⚠️</div>
          <div class="empty-title">Could not load enhancements</div>
          <div class="empty-text">Check your connection and try again.</div>
        </div>`;
    }
  })();
}

/* =====================================================
   initEnhancer contract (for app.js)

   initEnhancer({
     auth,               // firebase auth instance
     database,           // firebase database instance
     getAdminUid: () => currentAdmin.uid,
     getTemplatesCache: () => templatesCache,
     showToast,          // (msg, type?) => void
     formatDate,         // (ts) => string
     loadTemplates       // () => Promise<void>
   });
   ===================================================== */

