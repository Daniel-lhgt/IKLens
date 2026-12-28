import { ref, push, get, update, onValue } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { auth, database } from "../firebase-config.js";

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = ["image/jpeg", "image/png", "image/webp"];
const DRAFT_KEY = "iklens_submit_draft_v1";

const DAY_MS = 86400000;
const FREE_DAILY_LIMIT = 5;
const PRO_DAILY_LIMIT = 10;

let uploadedImageUrl = "";
let isUploading = false;
let isSubmitting = false;
let controller = null;
let els = {};

function go(route, params = {}) {
  if (window.IKLensRouter && typeof window.IKLensRouter.navigate === "function") {
    window.IKLensRouter.navigate(route, params);
  } else {
    window.dispatchEvent(new CustomEvent("navigate", { detail: { route, params } }));
  }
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
    image: ["M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"],
    close: ["M18 6L6 18", "M6 6l12 12"],
    zap: ["M13 2L3 14h9l-1 8 10-12h-9l1-8z"],
    doc: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M16 13H8", "M16 17H8"],
    info: ["M12 16v-4", "M12 8h.01", "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z"]
  };

  (paths[type] || []).forEach((d) => {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  });
  return svg;
}

function setPreviewImage(src = "") {
  if (!els.uploadPreview) return;
  els.uploadPreview.replaceChildren();
  if (src) {
    const img = document.createElement("img");
    img.src = src;
    img.alt = "Reference preview";
    img.decoding = "async";
    els.uploadPreview.appendChild(img);
    if (els.clearImgBtn) els.clearImgBtn.hidden = false;
  } else {
    const ph = document.createElement("span");
    ph.className = "upload-preview-placeholder";
    ph.appendChild(createSvg("image"));
    els.uploadPreview.appendChild(ph);
    if (els.clearImgBtn) els.clearImgBtn.hidden = true;
  }
}

function saveDraft() {
  try {
    const payload = {
      title: els.title?.value || "",
      category: els.category?.value || "",
      prompt: els.prompt?.value || ""
    };
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
  } catch {}
}

function restoreDraft() {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    if (!d || typeof d !== "object") return;
    if (els.title && d.title) els.title.value = String(d.title).slice(0, 80);
    if (els.category && d.category) els.category.value = String(d.category);
    if (els.prompt && d.prompt) els.prompt.value = String(d.prompt).slice(0, 6000);
  } catch {}
}

function clearDraft() {
  try { sessionStorage.removeItem(DRAFT_KEY); } catch {}
}

function updateCounters() {
  const titleLen = (els.title?.value || "").length;
  const promptLen = (els.prompt?.value || "").trim().length;
  if (els.titleCount) els.titleCount.textContent = `${titleLen}/80`;
  if (els.promptCount) {
    els.promptCount.textContent = `${(els.prompt?.value || "").length}/6000`;
    els.promptCount.classList.toggle("warn", promptLen > 0 && promptLen < 20);
  }
}

// Server clock (database rules use it for the daily limit).
function serverNow() {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(Date.now()), 3000);
    onValue(
      ref(database, ".info/serverTimeOffset"),
      (s) => { clearTimeout(t); resolve(Date.now() + (s.val() || 0)); },
      () => { clearTimeout(t); resolve(Date.now()); },
      { onlyOnce: true }
    );
  });
}

async function loadLimitPill() {
  const pill = document.getElementById("submit-limit-count");
  const user = auth.currentUser;
  if (!pill || !user) return;
  try {
    const day = Math.floor((await serverNow()) / DAY_MS);
    const [limSnap, planSnap] = await Promise.all([
      get(ref(database, `submission_limits/${user.uid}`)),
      get(ref(database, `entitlements/${user.uid}/plan`)).catch(() => null)
    ]);
    const lim = limSnap.exists() ? limSnap.val() : null;
    const used = lim && lim.day === day ? (lim.count || 0) : 0;
    const limit = planSnap && planSnap.val() === "pro" ? PRO_DAILY_LIMIT : FREE_DAILY_LIMIT;
    pill.textContent = `${Math.max(0, limit - used)} of ${limit} submissions left today`;
    pill.parentElement?.classList.toggle("empty", used >= limit);
  } catch {
    pill.textContent = "Daily submission limit applies";
  }
}

function showToast(msg, type = "success") {
  if (!els.toast) return;
  els.toast.textContent = msg;
  els.toast.className = `submit-toast ${type} show`;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => els.toast.classList.remove("show"), 3500);
}

async function uploadImage(file) {
  if (!ALLOWED.includes(file.type)) { showToast("Only JPG, PNG, or WEBP allowed.", "error"); return; }
  if (file.size > MAX_BYTES) { showToast("Image must be 5 MB or smaller.", "error"); return; }

  const localUrl = URL.createObjectURL(file);
  setPreviewImage(localUrl);

  isUploading = true;
  els.uploadBtn.disabled = true;
  els.uploadBtnText.textContent = "Uploading…";
  els.uploadProgress.hidden = false;
  els.uploadProgressBar.style.width = "30%";

  try {
    els.uploadProgressBar.style.width = "50%";
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error("Please sign in again.");
    const sres = await fetch("/.netlify/functions/cloudinary-sign", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    const signed = await sres.json().catch(() => null);
    if (!sres.ok || !signed?.signature) throw new Error(signed?.error || "Upload isn't available right now.");

    const fd = new FormData();
    fd.append("file", file);
    fd.append("api_key", signed.apiKey);
    ["timestamp", "signature", "folder", "allowed_formats", "transformation"].forEach((k) => fd.append(k, signed[k]));
    const cloud = signed.cloudName;

    els.uploadProgressBar.style.width = "72%";
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/upload`, { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || "Upload failed.");

    uploadedImageUrl = data.secure_url;
    setPreviewImage(uploadedImageUrl);
    els.uploadProgressBar.style.width = "100%";
    els.uploadBtnText.textContent = "Replace Image";
    showToast("Image uploaded successfully.");
  } catch (err) {
    showToast(err.message || "Upload failed.", "error");
    setPreviewImage("");
    uploadedImageUrl = "";
    els.imageInput.value = "";
    els.uploadProgressBar.style.width = "0%";
  } finally {
    isUploading = false;
    els.uploadBtn.disabled = false;
    setTimeout(() => {
      if (!els.uploadProgress) return;
      els.uploadProgress.hidden = true;
      els.uploadProgressBar.style.width = "0%";
      if (!uploadedImageUrl) els.uploadBtnText.textContent = "Choose Image";
    }, 700);
    URL.revokeObjectURL(localUrl);
  }
}

function bindEvents() {
  const { signal } = controller;

  els.backBtn.addEventListener("click", () => go("profile"), { signal });

  els.consent.addEventListener("change", () => {
    els.submitBtn.disabled = !els.consent.checked || isSubmitting;
  }, { signal });

  [els.title, els.category, els.prompt].forEach((node) => {
    node?.addEventListener("input", () => {
      updateCounters();
      saveDraft();
    }, { signal });
    node?.addEventListener("change", () => {
      updateCounters();
      saveDraft();
    }, { signal });
  });

  els.uploadBtn.addEventListener("click", () => {
    if (!isUploading && !isSubmitting) els.imageInput.click();
  }, { signal });

  els.clearImgBtn?.addEventListener("click", () => {
    if (isUploading || isSubmitting) return;
    uploadedImageUrl = "";
    els.imageInput.value = "";
    setPreviewImage("");
    els.uploadBtnText.textContent = "Choose Image";
  }, { signal });

  els.uploadBox?.addEventListener("dragover", (e) => {
    e.preventDefault();
    els.uploadBox.classList.add("dragover");
  }, { signal });

  els.uploadBox?.addEventListener("dragleave", () => {
    els.uploadBox.classList.remove("dragover");
  }, { signal });

  els.uploadBox?.addEventListener("drop", (e) => {
    e.preventDefault();
    els.uploadBox.classList.remove("dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file && !isUploading && !isSubmitting) uploadImage(file);
  }, { signal });

  els.imageInput.addEventListener("change", () => {
    const file = els.imageInput.files?.[0];
    if (file) uploadImage(file);
  }, { signal });

  els.modalCheckbox.addEventListener("change", () => {
    els.modalAgree.disabled = !els.modalCheckbox.checked;
  }, { signal });

  els.form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!auth.currentUser) return showToast("Please sign in.", "error");
    if (isUploading) return showToast("Wait for upload to finish.", "error");
    if (!els.consent.checked) return showToast("Please agree to the guidelines.", "error");
    if (isSubmitting) return;

    const title = els.title.value.trim();
    const category = els.category.value;
    const prompt = els.prompt.value.trim();
    if (!title) { showToast("Title is required.", "error"); return; }
    if (!category) { showToast("Category is required.", "error"); return; }
    if (!prompt) { showToast("Prompt is required.", "error"); return; }
    if (!uploadedImageUrl) { showToast("Please upload an image.", "error"); return; }
    if (title.length < 3 || title.length > 120) { showToast("Title must be 3 to 120 characters.", "error"); return; }
    if (prompt.length < 20) { showToast("Add at least 20 characters to the prompt.", "error"); return; }
    if (prompt.length > 6000) { showToast("Prompt is too long (6000 characters max).", "error"); return; }

    isSubmitting = true;
    els.submitBtn.disabled = true;
    els.submitBtnText.textContent = "Submitting…";

    try {
      const uid = auth.currentUser.uid;
      const now = await serverNow();
      const day = Math.floor(now / DAY_MS);

      const [limSnap, planSnap] = await Promise.all([
        get(ref(database, `submission_limits/${uid}`)),
        get(ref(database, `entitlements/${uid}/plan`)).catch(() => null)
      ]);
      const lim = limSnap.exists() ? limSnap.val() : null;
      const used = lim && lim.day === day ? (lim.count || 0) : 0;
      const limit = planSnap && planSnap.val() === "pro" ? PRO_DAILY_LIMIT : FREE_DAILY_LIMIT;
      if (used >= limit) {
        throw Object.assign(new Error("limit"), {
          userMessage: `You've reached today's limit of ${limit} submissions. Come back tomorrow!`
        });
      }

      const id = push(ref(database, "submissions")).key;
      const createdAt = Date.now();
      const authorName = (auth.currentUser.displayName || "User").slice(0, 80);

      await update(ref(database), {
        [`submissions/${id}`]: {
          uid, authorName, title, category, prompt, image: uploadedImageUrl,
          status: "pending", createdAt, licenseConfirmed: true
        },
        [`user_submissions/${uid}/${id}`]: {
          title, category, image: uploadedImageUrl, status: "pending", createdAt
        },
        [`submission_limits/${uid}`]: { day, count: used + 1, last: id }
      });

      const left = limit - (used + 1);
      showToast(left > 0 ? `Submitted for review! ${left} left today.` : "Submitted for review! Last one today.");
      clearDraft();
      loadLimitPill();
      els.form.reset();
      updateCounters();
      setPreviewImage("");
      uploadedImageUrl = "";
      els.uploadBtnText.textContent = "Choose Image";
      setTimeout(() => go("profile", { focus: "submissions" }), 1400);
    } catch (err) {
      showToast(err && err.userMessage ? err.userMessage : "Could not submit. Please try again.", "error");
      isSubmitting = false;
      els.submitBtn.disabled = !els.consent.checked;
      els.submitBtnText.textContent = "Submit for Review";
    }
  }, { signal });

  els.modalCancel.addEventListener("click", () => {
    els.modal.classList.remove("open");
  }, { signal });

  els.modalAgree.addEventListener("click", async () => {
    if (!els.modalCheckbox.checked) return;
    if (auth.currentUser) {
      try {
        await update(ref(database, `users/${auth.currentUser.uid}/profile`), { submissionConsent: true });
      } catch {}
    }
    els.modal.classList.remove("open");
  }, { signal });
}

export default {
  title: "Submit a Prompt — IKLens",

  template: () => `
    <section class="submit-container" id="submit-view" data-view="submit">
      <div class="submit-topbar">
        <button type="button" class="submit-back-btn" id="submitBackBtn" aria-label="Back to profile">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
        <div>
          <h1>Submit a Prompt</h1>
          <p class="submit-sub">Share your prompt with the community for review before publishing.</p>
        </div>
      </div>

      <div class="submit-layout">
        <form id="submit-form" class="submit-form" novalidate>
          <div class="submit-form-group">
            <div class="submit-label-row">
              <label class="submit-form-label" for="sub-title">Prompt Title</label>
              <span class="submit-counter" id="sub-title-count">0/80</span>
            </div>
            <input type="text" id="sub-title" class="submit-form-input" placeholder="e.g. Golden Hour Portrait" maxlength="80" required />
          </div>

          <div class="submit-form-group">
            <div class="submit-label-row">
              <label class="submit-form-label" for="sub-category">Category</label>
            </div>
            <select id="sub-category" class="submit-form-select" required>
              <option value="">Select a category…</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="kids">Kids</option>
              <option value="couple">Couple</option>
              <option value="flyer">Flyer</option>
            </select>
          </div>

          <div class="submit-form-group">
            <div class="submit-label-row">
              <label class="submit-form-label" for="sub-prompt">AI Prompt</label>
              <span class="submit-counter" id="sub-prompt-count">0/6000</span>
            </div>
            <textarea id="sub-prompt" class="submit-form-textarea" maxlength="6000" placeholder="Paste or write the full prompt (20+ characters)…" required></textarea>
          </div>

          <div class="submit-form-group">
            <div class="submit-label-row">
              <label class="submit-form-label">Reference Image</label>
              <button type="button" class="submit-clear-img" id="clear-img-btn" hidden>Remove</button>
            </div>
            <div class="upload-box" id="upload-box">
              <div class="upload-preview" id="upload-preview">
                <span class="upload-preview-placeholder">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <path d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/>
                  </svg>
                </span>
              </div>
              <div class="upload-controls">
                <button type="button" class="upload-btn" id="upload-btn">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <path d="M12 16V4m0 0l-4 4m4-4l4 4M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2" stroke-linecap="round" stroke-linejoin="round"/>
                  </svg>
                  <span id="upload-btn-text">Choose Image</span>
                </button>
                <input type="file" id="image-input" accept="image/jpeg,image/png,image/webp" hidden />
                <span class="upload-hint">Drop or pick JPG, PNG, or WEBP · Max 5 MB</span>
                <div class="upload-progress" id="upload-progress" hidden>
                  <div class="upload-progress-bar" id="upload-progress-bar"></div>
                </div>
              </div>
            </div>
          </div>

          <div class="submit-warning">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
            <span><strong>Review required:</strong> Submissions are reviewed before going live. <a href="pages/terms.html" target="_blank" rel="noopener">Read guidelines</a>.</span>
          </div>

          <label class="submit-consent">
            <input type="checkbox" id="consent-checkbox" required />
            <span>I own this image or have copyright permission to submit it, and I grant IKLens a licence to display it if approved.</span>
          </label>

          <button type="submit" class="submit-btn" id="submit-btn" disabled>
            <span id="submit-btn-text">Submit for Review</span>
          </button>
        </form>

        <aside class="submit-aside" aria-label="Submission tips">
          <div class="submit-limit" id="submit-limit">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
            <span id="submit-limit-count">Checking your daily limit…</span>
          </div>
          <div class="submit-tips">
            <h3>Tips for approval</h3>
            <ul>
              <li>Use a clear, descriptive title.</li>
              <li>Write the full prompt, ready to copy and use.</li>
              <li>Upload a sharp image that shows the result.</li>
              <li>Only submit content that is yours or licensed to you.</li>
            </ul>
            <p>Reviews usually take 24 to 48 hours. You'll get a notification once approved.</p>
          </div>
        </aside>
      </div>

      <div class="submit-modal-backdrop" id="submit-modal" role="dialog" aria-modal="true" aria-labelledby="submit-modal-title">
        <div class="submit-modal-card">
          <div class="submit-modal-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8"/></svg>
          </div>
          <h2 id="submit-modal-title">Before you submit</h2>
          <p>Your prompt will be reviewed by our team before it goes live.</p>
          <ul>
            <li><strong>Review takes 24–48 hours</strong> — you'll be notified once approved.</li>
            <li><strong>Light edits may apply</strong> to keep formatting consistent.</li>
            <li><strong>Original or licensed media only</strong> for reference images.</li>
            <li><strong>Off-guideline entries</strong> may be declined.</li>
          </ul>
          <label class="submit-modal-consent">
            <input type="checkbox" id="modal-consent-checkbox" />
            <span>I've read and agree to the submission guidelines.</span>
          </label>
          <div class="submit-modal-actions">
            <button type="button" class="submit-btn-cancel" id="modal-cancel">Cancel</button>
            <button type="button" class="submit-btn-primary" id="modal-agree" disabled>Start</button>
          </div>
        </div>
      </div>

      <div class="submit-toast" id="toast" role="status" aria-live="polite"></div>
    </section>
  `,

  styles: `
    [data-view="submit"] {
      --sub-surface: var(--dash-surface, #0f131c);
      --sub-surface-elevated: var(--dash-surface-elevated, #161c28);
      --sub-border: var(--dash-border, rgba(255,255,255,0.08));
      --sub-border-focus: rgba(0,210,255,0.5);
      --sub-text: var(--dash-text-primary, #f3f5f9);
      --sub-text-secondary: var(--dash-text-secondary, #94a3b8);
      --sub-text-muted: var(--dash-text-muted, #64748b);
      --sub-cyan: var(--dash-cyan, #00d2ff);
      --sub-gradient: var(--dash-gradient, linear-gradient(135deg, #8a2be2, #00d2ff));
    }

    .submit-container { width: 100%; max-width: 680px; margin: 0 auto; padding: 8px 0 56px; }
    .submit-topbar { display: flex; align-items: center; gap: 14px; margin-bottom: 22px; }
    .submit-back-btn {
      width: 42px; height: 42px; border-radius: 50%;
      border: 1px solid var(--sub-border); background: var(--sub-surface);
      color: var(--sub-text); display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; flex-shrink: 0;
    }
    .submit-back-btn svg { width: 18px; height: 18px; }
    .submit-back-btn:hover { border-color: rgba(0,210,255,0.38); background: var(--sub-surface-elevated); }
    .submit-topbar h1 { font-size: clamp(1.45rem, 3.5vw, 1.85rem); font-weight: 800; letter-spacing: -0.025em; margin: 0; }
    .submit-sub { color: var(--sub-text-secondary); font-size: 0.9rem; margin: 3px 0 0; }

    .submit-form {
      background:
        radial-gradient(circle at 100% 0%, rgba(0,210,255,0.08), transparent 48%),
        var(--sub-surface);
      border: 1px solid var(--sub-border);
      border-radius: 22px;
      padding: 24px 22px;
      box-shadow: 0 16px 36px rgba(0,0,0,0.32);
    }
    .submit-form-group { display: flex; flex-direction: column; gap: 8px; margin-bottom: 18px; }
    .submit-label-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .submit-form-label { font-size: 0.85rem; font-weight: 600; color: var(--sub-text-secondary); }
    .submit-counter { font-size: 0.74rem; font-weight: 600; color: var(--sub-text-muted); }
    .submit-counter.warn { color: #fbbf24; }
    .submit-clear-img {
      border: 0; background: none; color: #f87171; font: inherit; font-size: 0.78rem;
      font-weight: 600; cursor: pointer; padding: 0;
    }

    .submit-form-input, .submit-form-select, .submit-form-textarea {
      width: 100%; padding: 12px 15px; background: rgba(9,13,22,0.78);
      border: 1px solid var(--sub-border); border-radius: 14px; color: var(--sub-text);
      font-size: 0.94rem; font-family: inherit; outline: none;
    }
    .submit-form-input:focus, .submit-form-select:focus, .submit-form-textarea:focus {
      border-color: var(--sub-border-focus); box-shadow: 0 0 0 3px rgba(0,210,255,0.12);
    }
    .submit-form-textarea { min-height: 140px; resize: vertical; line-height: 1.6; }

    .upload-box {
      display: flex; align-items: center; gap: 16px; padding: 16px;
      border: 1px dashed rgba(0,210,255,0.35); border-radius: 16px;
      background: rgba(9,13,22,0.68); transition: border-color 0.2s, background 0.2s;
    }
    .upload-box.dragover { border-color: var(--sub-cyan); background: rgba(0,210,255,0.09); }
    .upload-preview {
      width: 82px; height: 102px; border-radius: 12px; background: #06080d;
      border: 1px solid var(--sub-border); display: flex; align-items: center;
      justify-content: center; flex-shrink: 0; overflow: hidden;
    }
    .upload-preview img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .upload-preview-placeholder { color: var(--sub-text-muted); display: inline-flex; }
    .upload-preview-placeholder svg { width: 24px; height: 24px; }
    .upload-controls { display: flex; flex-direction: column; gap: 8px; flex: 1; min-width: 0; }
    .upload-btn {
      align-self: flex-start; padding: 9px 16px; border-radius: 10px;
      background: rgba(0,210,255,0.11); border: 1px solid rgba(0,210,255,0.32);
      color: var(--sub-cyan); font-size: 0.82rem; font-weight: 700; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px;
    }
    .upload-btn svg { width: 14px; height: 14px; }
    .upload-hint { font-size: 0.75rem; color: var(--sub-text-muted); }
    .upload-progress { height: 4px; background: rgba(255,255,255,0.06); border-radius: 999px; overflow: hidden; }
    .upload-progress-bar { height: 100%; background: var(--sub-gradient); width: 0%; transition: width 0.3s; }

    .submit-warning {
      display: flex; align-items: flex-start; gap: 10px; font-size: 0.84rem;
      color: var(--sub-text-secondary); line-height: 1.5; background: rgba(0,210,255,0.06);
      padding: 12px 15px; border-radius: 14px; border: 1px solid rgba(0,210,255,0.22); margin-bottom: 16px;
    }
    .submit-warning svg { width: 17px; height: 17px; color: var(--sub-cyan); flex: none; margin-top: 1px; }
    .submit-warning a { color: var(--sub-cyan); text-decoration: none; font-weight: 600; }

    .submit-consent {
      display: flex; align-items: flex-start; gap: 10px; font-size: 0.84rem;
      color: var(--sub-text-secondary); line-height: 1.5; margin-bottom: 20px; cursor: pointer;
    }
    .submit-consent input { margin-top: 3px; accent-color: var(--sub-cyan); width: 16px; height: 16px; flex-shrink: 0; }

    .submit-btn {
      width: 100%; min-height: 50px; border: 0; border-radius: 999px;
      background: var(--sub-gradient); color: #fff; font: inherit; font-size: 0.98rem; font-weight: 700;
      cursor: pointer; box-shadow: 0 8px 26px rgba(0,210,255,0.2), 0 4px 18px rgba(138,43,226,0.34);
    }
    .submit-btn:disabled { opacity: 0.48; cursor: not-allowed; box-shadow: none; }

    .submit-aside { margin-top: 16px; display: flex; flex-direction: column; gap: 12px; }
    .submit-limit {
      display: flex; align-items: center; gap: 8px; padding: 13px 16px; border-radius: 16px;
      font-size: 0.88rem; font-weight: 700; color: var(--sub-cyan);
      background: rgba(0,210,255,0.09); border: 1px solid rgba(0,210,255,0.26);
    }
    .submit-limit svg { width: 16px; height: 16px; flex: none; }
    .submit-limit.empty { color: #fbbf24; background: rgba(251,191,36,0.1); border-color: rgba(251,191,36,0.3); }
    .submit-tips {
      padding: 18px; border-radius: 18px; background: var(--sub-surface);
      border: 1px solid var(--sub-border); box-shadow: 0 12px 28px rgba(0,0,0,0.26);
    }
    .submit-tips h3 { font-size: 0.96rem; margin: 0 0 10px; font-weight: 700; }
    .submit-tips ul { margin: 0 0 12px 18px; color: var(--sub-text-secondary); font-size: 0.85rem; line-height: 1.65; }
    .submit-tips p { color: var(--sub-text-muted); font-size: 0.8rem; line-height: 1.5; margin: 0; }

    .submit-modal-backdrop {
      position: fixed; inset: 0; background: rgba(4,6,11,0.78); backdrop-filter: blur(8px);
      z-index: 2000; display: none; align-items: center; justify-content: center; padding: 20px;
    }
    .submit-modal-backdrop.open { display: flex; }
    .submit-modal-card {
      background: var(--sub-surface); border: 1px solid var(--sub-border); border-radius: 22px;
      padding: 26px 22px 22px; max-width: 440px; width: 100%;
    }
    .submit-modal-icon {
      width: 50px; height: 50px; border-radius: 16px; display: flex; align-items: center; justify-content: center;
      margin: 0 auto 14px; color: var(--sub-cyan); background: rgba(0,210,255,0.12); border: 1px solid rgba(0,210,255,0.28);
    }
    .submit-modal-icon svg { width: 22px; height: 22px; }
    .submit-modal-card h2 { font-size: 1.25rem; font-weight: 800; margin: 0 0 8px; text-align: center; }
    .submit-modal-card p { font-size: 0.9rem; color: var(--sub-text-secondary); margin: 0 0 14px; text-align: center; }
    .submit-modal-card ul { list-style: none; padding: 0; margin: 0 0 18px; display: flex; flex-direction: column; gap: 9px; font-size: 0.86rem; color: var(--sub-text-secondary); }
    .submit-modal-card ul li strong { color: var(--sub-text); }
    .submit-modal-consent {
      display: flex; align-items: flex-start; gap: 10px; padding: 12px; border-radius: 14px;
      background: rgba(9,13,22,0.78); border: 1px solid var(--sub-border); font-size: 0.84rem; margin-bottom: 18px; cursor: pointer;
    }
    .submit-modal-actions { display: flex; gap: 10px; justify-content: flex-end; }
    .submit-btn-cancel { padding: 10px 18px; border-radius: 999px; background: transparent; border: 1px solid var(--sub-border); color: var(--sub-text-secondary); font: inherit; font-weight: 600; cursor: pointer; }
    .submit-btn-primary { padding: 10px 22px; border-radius: 999px; background: var(--sub-gradient); border: 0; color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
    .submit-btn-primary:disabled { opacity: 0.45; cursor: not-allowed; }

    .submit-toast {
      position: fixed; bottom: calc(96px + env(safe-area-inset-bottom, 0px)); left: 50%;
      transform: translateX(-50%) translateY(20px); background: #161d2c; border: 1px solid rgba(0,210,255,0.28);
      padding: 11px 20px; border-radius: 999px; color: var(--sub-text); font-size: 0.88rem; font-weight: 600;
      opacity: 0; pointer-events: none; transition: opacity 0.25s, transform 0.25s; z-index: 2100;
    }
    .submit-toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
    .submit-toast.error { border-color: rgba(248,113,113,0.5); color: #f87171; }

    @media (min-width: 900px) {
      .submit-container { max-width: 1020px; }
      .submit-layout { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 24px; align-items: start; }
      .submit-aside { margin-top: 0; position: sticky; top: 96px; }
    }
  `,

  async init() {
    if (controller) controller.abort();
    controller = new AbortController();

    els = {
      backBtn: document.getElementById("submitBackBtn"),
      form: document.getElementById("submit-form"),
      title: document.getElementById("sub-title"),
      titleCount: document.getElementById("sub-title-count"),
      category: document.getElementById("sub-category"),
      prompt: document.getElementById("sub-prompt"),
      promptCount: document.getElementById("sub-prompt-count"),
      consent: document.getElementById("consent-checkbox"),
      submitBtn: document.getElementById("submit-btn"),
      submitBtnText: document.getElementById("submit-btn-text"),
      uploadBox: document.getElementById("upload-box"),
      uploadBtn: document.getElementById("upload-btn"),
      clearImgBtn: document.getElementById("clear-img-btn"),
      uploadBtnText: document.getElementById("upload-btn-text"),
      imageInput: document.getElementById("image-input"),
      uploadPreview: document.getElementById("upload-preview"),
      uploadProgress: document.getElementById("upload-progress"),
      uploadProgressBar: document.getElementById("upload-progress-bar"),
      modal: document.getElementById("submit-modal"),
      modalCancel: document.getElementById("modal-cancel"),
      modalAgree: document.getElementById("modal-agree"),
      modalCheckbox: document.getElementById("modal-consent-checkbox"),
      toast: document.getElementById("toast")
    };

    uploadedImageUrl = "";
    isUploading = false;
    isSubmitting = false;
    els.submitBtn.disabled = true;
    els.modalAgree.disabled = true;

    restoreDraft();
    updateCounters();
    loadLimitPill();
    bindEvents();

    try {
      const uid = auth.currentUser?.uid;
      if (!uid) return;
      const snap = await get(ref(database, `users/${uid}/profile`));
      if (!snap.exists() || !snap.val()?.submissionConsent) {
        els.modal.classList.add("open");
      }
    } catch {}
  },

  dispose() {
    if (controller) { controller.abort(); controller = null; }
    uploadedImageUrl = "";
    isUploading = false;
    isSubmitting = false;
  }
};