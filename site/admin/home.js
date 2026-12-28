/* =====================================================
   IKLens Admin — home.js
   Full control studio for templates, enhancer, approvals,
   feedback, users, feature toggles, errors, logs, trash
   ===================================================== */

import {
  onAuthStateChanged,
  signOut,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js";

import {
  ref,
  get,
  set,
  update,
  remove,
  push
} from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";

import { auth, database } from "../js/firebase-config.js";
import { initEnhancer } from "./enhancer.js";



const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const VALID_CATEGORIES = ["male", "female", "kids", "couple", "flyer"];

const DEFAULT_FEATURES = {
  christmasTheme: false,
  ramadanTheme: false,
  maintenanceMode: false,
  maintenanceMessage: "We're tuning the studio. Back shortly."
};

const DEFAULT_SEASONAL_COLLECTIONS = {
  ramadan: {
    id: "ramadan",
    name: "Blessed Ramadan Nightscape",
    description: "Nightscape seasonal collections controlled by admin.",
    image: "images/Blessed Ramadan Nightscape.png",
    redirectUrl: "#/load-collection?season=ramadan&collectionKey=starter",
    items: []
  },
  christmas: {
    id: "christmas",
    name: "Crimson & Sage Holiday",
    description: "Red + soft green seasonal collections controlled by admin.",
    image: "images/Elegant Emerald Christmas Celebration.png",
    redirectUrl: "#/load-collection?season=christmas&collectionKey=starter",
    items: []
  }
};

/* =========================================
   STATE
   ========================================= */
let currentAdmin = null;
let activeView = "templates";
let searchQuery = "";

let templatesCache = {};
let submissionsCache = {};
let submissionFilter = "pending";
let feedbackCache = {};
let usersCache = {};
let blockedUsersCache = {};
let featuresCache = { ...DEFAULT_FEATURES };
const seasonalTemplateSelections = {
  ramadan: new Set(),
  christmas: new Set()
};
let seasonalTemplatePickerSeason = null;
let seasonalTemplatePickerDraft = new Set();
let errorsCache = {};
let errorFilter = "open";
let changeLogsCache = {};
let auditLogsCache = {};
let trashCache = {};

let editingTemplateId = null;
let uploadedImageUrl = "";
let uploadInProgress = false;
let savingInProgress = false;

let editingSubmissionId = null;
let submissionImageUrl = "";
let subUploadInProgress = false;
let subSavingInProgress = false;

let editingFeedbackId = null;
let feedbackSaving = false;

let recipientMode = "all";
let selectedRecipientUids = new Set();
let recipientSearchTerm = "";
let announceSending = false;

let inspectingUid = null;
let blockingTarget = null;

/* =========================================
   DOM REFS
   ========================================= */
const $ = (id) => document.getElementById(id);

const els = {
  globalSearchInput: $("globalSearchInput"),
  clearSearchBtn: $("clearSearchBtn"),
  searchContextBar: $("searchContextBar"),
  searchContextText: $("searchContextText"),
  jumpSearchMatchesBtn: $("jumpSearchMatchesBtn"),
  signOutBtn: $("signOutBtn"),
  toast: $("toast"),

  impersonateBanner: $("impersonateBanner"),
  impersonateName: $("impersonateName"),
  impersonateUid: $("impersonateUid"),
  exitImpersonateBtn: $("exitImpersonateBtn"),

  // Templates
  templatesWrap: $("templatesWrap"),
  templateCount: $("templateCount"),
  newTemplateBtn: $("newTemplateBtn"),

  // Approvals
  submissionsWrap: $("submissionsWrap"),
  submissionCount: $("submissionCount"),
  submissionFilters: $("submissionFilters"),

  // Feedback
  feedbackWrap: $("feedbackWrap"),
  feedbackCount: $("feedbackCount"),

  // Users & Announcements
  userCount: $("userCount"),
  usersTbody: $("usersTbody"),
  announceForm: $("announceForm"),
  annTitle: $("annTitle"),
  annMessage: $("annMessage"),
  annType: $("annType"),
  annIcon: $("annIcon"),
  annSendBtn: $("annSendBtn"),
  annSendBtnText: $("annSendBtnText"),
  recipientPanel: $("recipientPanel"),
  recipientSearch: $("recipientSearch"),
  recipientCount: $("recipientCount"),
  recipientSelectAll: $("recipientSelectAll"),
  recipientClear: $("recipientClear"),
  recipientList: $("recipientList"),

  // View-as-user workspace
  uvPlanBadge: $("uvPlanBadge"),
  uvSubtitle: $("uvSubtitle"),
  uvJoined: $("uvJoined"),
  uvLastLogin: $("uvLastLogin"),
  uvSubmissionsCount: $("uvSubmissionsCount"),
  uvDetails: $("uvDetails"),
  uvActivityList: $("uvActivityList"),
  uvSubmissionsList: $("uvSubmissionsList"),
  uvResetBtn: $("uvResetBtn"),
  uvBlockBtn: $("uvBlockBtn"),

  // Features
  toggleChristmas: $("toggleChristmas"),
  toggleRamadan: $("toggleRamadan"),
  toggleMaintenance: $("toggleMaintenance"),
  maintenanceMessageInput: $("maintenanceMessageInput"),
  saveFeaturesBtn: $("saveFeaturesBtn"),
  ramadanCollectionTitle: $("ramadanCollectionTitle"),
  ramadanCollectionDescription: $("ramadanCollectionDescription"),
  ramadanCollectionId: $("ramadanCollectionId"),
  ramadanCollectionImage: $("ramadanCollectionImage"),
  ramadanCollectionRedirect: $("ramadanCollectionRedirect"),
  ramadanCollectionTemplatesBtn: $("ramadanCollectionTemplatesBtn"),
  ramadanCollectionTemplatesSummary: $("ramadanCollectionTemplatesSummary"),
  christmasCollectionTitle: $("christmasCollectionTitle"),
  christmasCollectionDescription: $("christmasCollectionDescription"),
  christmasCollectionId: $("christmasCollectionId"),
  christmasCollectionImage: $("christmasCollectionImage"),
  christmasCollectionRedirect: $("christmasCollectionRedirect"),
  christmasCollectionTemplatesBtn: $("christmasCollectionTemplatesBtn"),
  christmasCollectionTemplatesSummary: $("christmasCollectionTemplatesSummary"),
  saveSeasonalCollectionsBtn: $("saveSeasonalCollectionsBtn"),
  seasonalTemplatePickerModal: $("seasonalTemplatePickerModal"),
  seasonalTemplatePickerTitle: $("seasonalTemplatePickerTitle"),
  seasonalTemplatePickerClose: $("seasonalTemplatePickerClose"),
  seasonalTemplatePickerSearch: $("seasonalTemplatePickerSearch"),
  seasonalTemplatePickerCount: $("seasonalTemplatePickerCount"),
  seasonalTemplatePickerSelectAll: $("seasonalTemplatePickerSelectAll"),
  seasonalTemplatePickerClear: $("seasonalTemplatePickerClear"),
  seasonalTemplatePickerList: $("seasonalTemplatePickerList"),
  seasonalTemplatePickerCancel: $("seasonalTemplatePickerCancel"),
  seasonalTemplatePickerApply: $("seasonalTemplatePickerApply"),

  // Errors, Changes, Audit, Trash
  errorsCount: $("errorsCount"),
  errorFilters: $("errorFilters"),
  errorsWrap: $("errorsWrap"),
  resolveAllErrorsBtn: $("resolveAllErrorsBtn"),
  changesCount: $("changesCount"),
  changesWrap: $("changesWrap"),
  auditCount: $("auditCount"),
  auditWrap: $("auditWrap"),
  trashCount: $("trashCount"),
  trashWrap: $("trashWrap"),

  // Template modal
  templateModal: $("templateModal"),
  modalTitle: $("modalTitle"),
  modalClose: $("modalClose"),
  cancelBtn: $("cancelBtn"),
  templateForm: $("templateForm"),
  templateIdInput: $("templateIdInput"),
  tplName: $("tplName"),
  tplCategory: $("tplCategory"),
  tplPrompt: $("tplPrompt"),
  uploadBtn: $("uploadBtn"),
  uploadBtnText: $("uploadBtnText"),
  imageInput: $("imageInput"),
  uploadPreview: $("uploadPreview"),
  uploadProgress: $("uploadProgress"),
  uploadProgressBar: $("uploadProgressBar"),
  saveBtn: $("saveBtn"),
  saveBtnText: $("saveBtnText"),
  notifyUsersCheckbox: $("notifyUsersCheckbox"),

  // Submission modal
  submissionModal: $("submissionModal"),
  submissionModalClose: $("submissionModalClose"),
  submissionForm: $("submissionForm"),
  submissionIdInput: $("submissionIdInput"),
  subReviewAuthor: $("subReviewAuthor"),
  subTitle: $("subTitle"),
  subCategory: $("subCategory"),
  subPrompt: $("subPrompt"),
  subUploadPreview: $("subUploadPreview"),
  subUploadBtn: $("subUploadBtn"),
  subUploadBtnText: $("subUploadBtnText"),
  subImageInput: $("subImageInput"),
  subUploadProgress: $("subUploadProgress"),
  subUploadProgressBar: $("subUploadProgressBar"),
  subNotifyUsers: $("subNotifyUsers"),
  subApproveBtn: $("subApproveBtn"),
  subApproveBtnText: $("subApproveBtnText"),
  subRejectBtn: $("subRejectBtn"),

  // Feedback modal
  feedbackModal: $("feedbackModal"),
  feedbackModalClose: $("feedbackModalClose"),
  feedbackForm: $("feedbackForm"),
  feedbackIdInput: $("feedbackIdInput"),
  feedbackAuthor: $("feedbackAuthor"),
  fbEditType: $("fbEditType"),
  fbEditStatus: $("fbEditStatus"),
  fbEditMessage: $("fbEditMessage"),
  fbCancelBtn: $("fbCancelBtn"),
  fbSaveBtn: $("fbSaveBtn"),
  fbSaveBtnText: $("fbSaveBtnText"),
  fbDeleteBtn: $("fbDeleteBtn"),

  // Block modal
  blockModal: $("blockModal"),
  blockModalTitle: $("blockModalTitle"),
  blockModalClose: $("blockModalClose"),
  blockForm: $("blockForm"),
  blockTargetLabel: $("blockTargetLabel"),
  blockReasonInput: $("blockReasonInput"),
  blockCancelBtn: $("blockCancelBtn"),
  blockConfirmBtn: $("blockConfirmBtn")
};

/* =========================================
   HELPERS
   ========================================= */
function showToast(message, type = "success") {
  els.toast.textContent = "";
  const icon = document.createElement("i");
  icon.className = type === "error" ? "fa-solid fa-circle-exclamation" : "fa-solid fa-circle-check";
  els.toast.appendChild(icon);
  els.toast.appendChild(document.createTextNode(" " + message));
  els.toast.className = `toast ${type}`;
  void els.toast.offsetWidth;
  els.toast.classList.add("show");
  clearTimeout(els.toast._t);
  els.toast._t = setTimeout(() => els.toast.classList.remove("show"), 2800);
}

function safeImageUrl(url) {
  if (typeof url !== "string") return "";
  const t = url.trim();
  return /^https?:\/\//i.test(t) ? t : "";
}

function formatDate(ts) {
  if (!ts || typeof ts !== "number") return "—";
  return new Date(ts).toLocaleString(undefined, {
    year: "numeric", month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit"
  });
}

function matchesSearch(parts) {
  if (!searchQuery) return true;
  const hay = parts.filter(Boolean).join(" ").toLowerCase();
  return hay.includes(searchQuery);
}

function createEmptyState(icon, title, text) {
  const box = document.createElement("div");
  box.className = "empty";
  const ic = document.createElement("div");
  ic.className = "empty-icon";
  ic.textContent = icon;
  const t = document.createElement("div");
  t.className = "empty-title";
  t.textContent = title;
  const d = document.createElement("div");
  d.className = "empty-text";
  d.textContent = text;
  box.append(ic, t, d);
  return box;
}

/* =========================================
   CHANGE LOG & AUDIT LOG
   ========================================= */
async function logChange(action, target, details = "") {
  try {
    const entry = {
      action,
      target,
      details,
      actorUid: currentAdmin?.uid || "system",
      actorEmail: currentAdmin?.email || "",
      createdAt: Date.now()
    };
    const newRef = push(ref(database, "admin_change_logs"));
    await set(newRef, entry);
    changeLogsCache[newRef.key] = entry;
    renderChangeLogs();
  } catch (err) {
    console.warn("[Admin] Change log write failed:", err);
  }
}

async function logAudit(actorUid, action, target = "", meta = {}) {
  try {
    const entry = {
      source: actorUid === currentAdmin?.uid ? "admin" : "app",
      actorUid: actorUid || "anonymous",
      action,
      target,
      meta,
      createdAt: Date.now()
    };
    const newRef = push(ref(database, "audit_logs"));
    await set(newRef, entry);
    auditLogsCache[newRef.key] = entry;
    renderAuditLogs();
  } catch (err) {
    console.warn("[Admin] Audit log write failed:", err);
  }
}

// Exposed so main-app modules can record user actions into the unified audit trail.
window.IKLensAudit = {
  record(action, target = "", meta = {}) {
    const uid = auth.currentUser?.uid || "anonymous";
    return logAudit(uid, action, target, meta);
  }
};

/* =========================================
   NAVIGATION & GLOBAL SEARCH
   ========================================= */
function setActiveView(viewName) {
  activeView = viewName;
  document.querySelectorAll(".view-panel").forEach((p) => {
    p.classList.toggle("active", p.dataset.view === viewName);
  });
  document.querySelectorAll(".side-link").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === viewName);
  });
  document.querySelectorAll(".strip-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === viewName);
  });
  document.querySelectorAll(".bnav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === viewName);
  });
  updateSearchContextBar();
  window.scrollTo({ top: 0, behavior: "instant" });
}

document.addEventListener("click", (e) => {
  const navBtn = e.target.closest("[data-view]");
  if (navBtn && (navBtn.classList.contains("side-link") || navBtn.classList.contains("strip-pill") || navBtn.classList.contains("bnav-btn"))) {
    setActiveView(navBtn.dataset.view);
  }
});

function countSearchMatches() {
  if (!searchQuery) return {};
  return {
    templates: Object.entries(templatesCache).filter(([, t]) => matchesSearch([t?.name, t?.category, t?.prompt])).length,
    approvals: Object.entries(submissionsCache).filter(([, s]) => matchesSearch([s?.title, s?.authorName, s?.category, s?.prompt])).length,
    feedback: Object.entries(feedbackCache).filter(([, f]) => matchesSearch([f?.name, f?.email, f?.type, f?.message])).length,
    users: Object.entries(usersCache).filter(([uid, u]) => {
      const n = normalizeUser(uid, u);
      return matchesSearch([uid, n.name, n.email, n.plan]);
    }).length,
    errors: Object.entries(errorsCache).filter(([, er]) => matchesSearch([er?.message, er?.userEmail, er?.uid, er?.route])).length,
    changes: Object.entries(changeLogsCache).filter(([, c]) => matchesSearch([c?.action, c?.target, c?.details])).length,
    audit: Object.entries(auditLogsCache).filter(([, a]) => matchesSearch([a?.action, a?.target, a?.actorUid])).length,
    trash: Object.entries(trashCache).filter(([, tr]) => matchesSearch([tr?.type, tr?.item?.name, tr?.item?.title, tr?.item?.message])).length
  };
}

function updateSearchContextBar() {
  if (!searchQuery) {
    els.searchContextBar.hidden = true;
    return;
  }
  const counts = countSearchMatches();
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const here = counts[activeView] ?? 0;
  const otherViews = Object.entries(counts)
    .filter(([k, v]) => k !== activeView && v > 0)
    .map(([k, v]) => `${k}: ${v}`);

  els.searchContextText.textContent = `Search "${searchQuery}" — ${here} in ${activeView} (${total} total${otherViews.length ? ` · ${otherViews.join(", ")}` : ""})`;
  els.searchContextBar.hidden = false;
  els.jumpSearchMatchesBtn.hidden = otherViews.length === 0;
}

function rerenderAllSearchable() {
  renderTemplates();
  renderSubmissions();
  renderFeedback();
  renderUsersTable();
  renderErrors();
  renderChangeLogs();
  renderAuditLogs();
  renderTrash();
  updateSearchContextBar();
}

els.globalSearchInput.addEventListener("input", () => {
  searchQuery = els.globalSearchInput.value.trim().toLowerCase();
  els.clearSearchBtn.hidden = !searchQuery;
  rerenderAllSearchable();
});

els.clearSearchBtn.addEventListener("click", () => {
  els.globalSearchInput.value = "";
  searchQuery = "";
  els.clearSearchBtn.hidden = true;
  rerenderAllSearchable();
});

els.jumpSearchMatchesBtn.addEventListener("click", () => {
  const counts = countSearchMatches();
  const next = Object.entries(counts).find(([k, v]) => k !== activeView && v > 0);
  if (next) setActiveView(next[0]);
});

/* =========================================
   AUTH GUARD
   ========================================= */
async function isAdmin(uid) {
  try {
    const snap = await get(ref(database, `admins/${uid}`));
    return snap.exists() && snap.val() === true;
  } catch {
    return false;
  }
}

onAuthStateChanged(auth, async (user) => {
  if (!user) { window.location.replace("../index.html"); return; }
  if (!(await isAdmin(user.uid))) {
    await signOut(auth);
    window.location.replace("../index.html");
    return;
  }
  currentAdmin = user;
  document.documentElement.style.visibility = "";

  try {
    initEnhancer({
      auth,
      database,
      getAdminUid: () => currentAdmin.uid,
      getTemplatesCache: () => templatesCache,
      showToast,
      formatDate,
      loadTemplates
    });
  } catch (err) {
    console.error("[Admin] initEnhancer failed:", err);
  }

  await Promise.all([
    loadTemplates(),
    loadSubmissions(),
    loadFeedback(),
    loadUsers(),
    loadBlockedUsers(),
    loadFeatures(),
    loadSeasonalCollections(),
    loadErrors(),
    loadChangeLogs(),
    loadAuditLogs(),
    loadTrash()
  ]);
});

els.signOutBtn.addEventListener("click", async () => {
  try {
    await logAudit(currentAdmin?.uid, "admin_sign_out");
    await signOut(auth);
    window.location.replace("../index.html");
  } catch {
    showToast("Could not sign out.", "error");
  }
});

/* =========================================
   CLOUDINARY UPLOAD
   ========================================= */
async function uploadImageToCloudinary(file, { onProgress } = {}) {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) return { error: "Only JPG, PNG, or WEBP allowed." };
  if (file.size > MAX_IMAGE_BYTES) return { error: "Image must be 5 MB or smaller." };

  // Signed uploads only. No unsigned preset fallback.
  const user = auth.currentUser;
  if (!user) return { error: "Please sign in again to upload." };
  let token;
  try { token = await user.getIdToken?.(); } catch { token = null; }
  if (!token) return { error: "Please sign in again to upload." };

  let sres;
  try {
    sres = await fetch("/.netlify/functions/cloudinary-sign", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` }
    });
  } catch {
    return { error: "Upload service is unavailable right now. Please try again." };
  }
  if (!sres.ok) {
    const e = await sres.json().catch(() => ({}));
    return { error: e.error || "Upload isn't available right now." };
  }
  const signed = await sres.json().catch(() => null);
  if (!signed || !signed.signature || !signed.timestamp || !signed.apiKey || !signed.cloudName) {
    return { error: "Upload isn't available right now. Please try again." };
  }

  const url = `https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`;
  const fd = new FormData();
  fd.append("file", file);
  ["apiKey:api_key", "timestamp:timestamp", "signature:signature", "folder:folder", "allowed_formats:allowed_formats", "max_file_size:max_file_size", "transformation:transformation"]
    .forEach((p) => { const [k, f] = p.split(":"); if (signed[k] !== undefined) fd.append(f, signed[k]); });

  onProgress?.(40);
  try {
    const res = await fetch(url, { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) return { error: data?.error?.message || "Upload failed." };
    if (!data?.secure_url) return { error: "Cloudinary did not return an image URL." };
    onProgress?.(100);
    return { url: data.secure_url };
  } catch (err) {
    return { error: err.message || "Upload failed." };
  }
}

async function sendNotifications(targetUids, payload, opts = {}) {
  try {
    if (!targetUids) {
      await set(push(ref(database, "broadcasts")), {
        type: payload.type, title: payload.title, message: payload.message,
        route: payload.route || null, targetId: payload.targetId || null,
        category: opts.category || null, createdAt: Date.now()
      });
      return 1;
    }
    let uids = targetUids;
    if (!uids) {
      const snap = await get(ref(database, "users"));
      if (!snap.exists()) return 0;
      const all = snap.val() || {};
      uids = Object.keys(all).filter((uid) => {
        if (!opts.category) return true;
        const follow = all[uid]?.profile?.followedCategories;
        return !follow || typeof follow !== "object" || follow[opts.category] !== false;
      });
    }
    if (!uids.length) return 0;

    const now = Date.now();
    const BATCH = 400;
    for (let i = 0; i < uids.length; i += BATCH) {
      const updates = {};
      for (const uid of uids.slice(i, i + BATCH)) {
        const nRef = push(ref(database, `notifications/${uid}`));
        updates[`notifications/${uid}/${nRef.key}`] = {
          type: payload.type,
          title: payload.title,
          message: payload.message,
          icon: payload.icon || null,
          route: payload.route || null,
          targetId: payload.targetId || null,
          read: false,
          createdAt: now
        };
      }
      await update(ref(database), updates);
    }
    return uids.length;
  } catch {
    return -1;
  }
}

/* =========================================
   TEMPLATES + TRASH
   ========================================= */
async function loadTemplates() {
  const snap = await get(ref(database, "templates"));
  templatesCache = snap.exists() ? (snap.val() || {}) : {};
  renderTemplates();
}

function renderTemplates() {
  const rows = Object.entries(templatesCache)
    .map(([id, d]) => ({ id, ...(d || {}) }))
    .filter((t) => matchesSearch([t.id, t.name, t.category, t.prompt]))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  els.templateCount.textContent = `${rows.length}`;
  if (!rows.length) {
    els.templatesWrap.replaceChildren(createEmptyState("✨", "No templates match", "Try another search or create a new template."));
    return;
  }

  const grid = document.createElement("div");
  grid.className = "template-grid";

  for (const tpl of rows) {
    const card = document.createElement("div");
    card.className = "tpl-card";

    const imgWrap = document.createElement("div");
    imgWrap.className = "tpl-image-wrap";
    const src = safeImageUrl(tpl.image);
    if (src) {
      const img = document.createElement("img");
      img.className = "tpl-image";
      img.src = src;
      img.alt = tpl.name || "";
      img.loading = "lazy";
      imgWrap.appendChild(img);
    } else {
      const fb = document.createElement("div");
      fb.className = "tpl-image-fallback";
      fb.textContent = "🖼️";
      imgWrap.appendChild(fb);
    }
    if (tpl.category) {
      const badge = document.createElement("span");
      badge.className = "tpl-category";
      badge.textContent = tpl.category;
      imgWrap.appendChild(badge);
    }

    const meta = document.createElement("div");
    meta.className = "tpl-meta";
    const nameEl = document.createElement("div");
    nameEl.className = "tpl-name";
    nameEl.textContent = tpl.name || "(Untitled)";

    const actions = document.createElement("div");
    actions.className = "tpl-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn-sm";
    editBtn.innerHTML = '<i class="fa-solid fa-pen"></i> Edit';
    editBtn.addEventListener("click", () => openEditTemplate(tpl.id));

    const enhanceBtn = document.createElement("button");
    enhanceBtn.type = "button";
    enhanceBtn.className = "btn-sm primary";
    enhanceBtn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i>';
    enhanceBtn.title = "Enhance with AI";
    enhanceBtn.addEventListener("click", () => window.__iklensEnhancer?.enhanceOne?.(tpl.id));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn-sm danger";
    delBtn.innerHTML = '<i class="fa-solid fa-trash"></i>';
    delBtn.addEventListener("click", () => moveTemplateToTrash(tpl.id));

    actions.append(editBtn, enhanceBtn, delBtn);
    meta.append(nameEl, actions);
    card.append(imgWrap, meta);
    grid.appendChild(card);
  }
  els.templatesWrap.replaceChildren(grid);
}

function resetTemplateModal() {
  els.templateIdInput.value = "";
  els.tplName.value = "";
  els.tplCategory.value = "";
  els.tplPrompt.value = "";
  els.imageInput.value = "";
  uploadedImageUrl = "";
  uploadInProgress = false;
  savingInProgress = false;
  els.saveBtn.disabled = false;
  els.saveBtnText.textContent = "Save Template";
  els.uploadBtnText.textContent = "Choose Image";
  els.uploadProgress.hidden = true;
  els.uploadProgressBar.style.width = "0%";
  els.uploadPreview.innerHTML = '<span class="upload-preview-placeholder">🖼️</span>';
  els.notifyUsersCheckbox.checked = true;
}

function openCreateTemplate() {
  resetTemplateModal();
  editingTemplateId = null;
  els.modalTitle.textContent = "New Template";
  els.templateModal.classList.add("open");
}

function openEditTemplate(id) {
  const tpl = templatesCache[id];
  if (!tpl) return;
  resetTemplateModal();
  editingTemplateId = id;
  els.modalTitle.textContent = "Edit Template";
  els.tplName.value = tpl.name || "";
  els.tplCategory.value = tpl.category || "";
  els.tplPrompt.value = tpl.prompt || "";
  els.notifyUsersCheckbox.checked = false;
  const src = safeImageUrl(tpl.image);
  if (src) {
    uploadedImageUrl = src;
    els.uploadPreview.innerHTML = `<img src="${src}" alt="" />`;
    els.uploadBtnText.textContent = "Replace Image";
  }
  els.templateModal.classList.add("open");
}

function closeTemplateModal() {
  if (uploadInProgress || savingInProgress) return;
  els.templateModal.classList.remove("open");
  editingTemplateId = null;
}

els.newTemplateBtn.addEventListener("click", openCreateTemplate);
els.modalClose.addEventListener("click", closeTemplateModal);
els.cancelBtn.addEventListener("click", closeTemplateModal);
els.uploadBtn.addEventListener("click", () => !uploadInProgress && !savingInProgress && els.imageInput.click());

els.imageInput.addEventListener("change", async () => {
  const file = els.imageInput.files?.[0];
  if (!file) return;
  uploadInProgress = true;
  els.uploadBtn.disabled = true;
  els.uploadProgress.hidden = false;
  const { url, error } = await uploadImageToCloudinary(file, {
    onProgress: (p) => { els.uploadProgressBar.style.width = `${p}%`; }
  });
  if (error) {
    showToast(error, "error");
  } else {
    uploadedImageUrl = url;
    els.uploadPreview.innerHTML = `<img src="${url}" alt="" />`;
    els.uploadBtnText.textContent = "Replace Image";
    showToast("Image uploaded.");
  }
  uploadInProgress = false;
  els.uploadBtn.disabled = false;
  els.uploadProgress.hidden = true;
});

els.templateForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (uploadInProgress || savingInProgress) return;
  const name = els.tplName.value.trim();
  const category = els.tplCategory.value;
  const prompt = els.tplPrompt.value.trim();
  if (!name || !VALID_CATEGORIES.includes(category) || !prompt || !uploadedImageUrl) {
    showToast("Complete all template fields and upload an image.", "error");
    return;
  }
  savingInProgress = true;
  els.saveBtn.disabled = true;
  try {
    const payload = { name, category, image: uploadedImageUrl, prompt };
    if (editingTemplateId) {
      payload.createdAt = templatesCache[editingTemplateId]?.createdAt || Date.now();
      await update(ref(database, `templates/${editingTemplateId}`), payload);
      await logChange("template_update", editingTemplateId, name);
      await logAudit(currentAdmin.uid, "template_update", editingTemplateId, { name });
      showToast("Template updated.");
    } else {
      const newRef = push(ref(database, "templates"));
      payload.createdAt = Date.now();
      await set(newRef, payload);
      await logChange("template_create", newRef.key, name);
      await logAudit(currentAdmin.uid, "template_create", newRef.key, { name, category });
      if (els.notifyUsersCheckbox.checked) {
        await sendNotifications(null, {
          type: "system", icon: "✨", title: "New template added",
          message: `"${name}" is now available in the gallery.`, route: "generate", targetId: newRef.key
        }, { category });
      }
      showToast("Template created.");
    }
    closeTemplateModal();
    await loadTemplates();
  } catch {
    showToast("Could not save template.", "error");
  } finally {
    savingInProgress = false;
    els.saveBtn.disabled = false;
  }
});

async function moveTemplateToTrash(id) {
  const tpl = templatesCache[id];
  if (!tpl || !window.confirm(`Move "${tpl.name || id}" to Trash?`)) return;
  const trashKey = `template_${id}_${Date.now()}`;
  await update(ref(database), {
    [`trash/${trashKey}`]: { type: "template", originalPath: `templates/${id}`, item: tpl, deletedAt: Date.now(), deletedBy: currentAdmin.uid },
    [`templates/${id}`]: null
  });
  await logChange("template_trash", id, tpl.name || "");
  await logAudit(currentAdmin.uid, "template_trash", id);
  showToast("Moved to Trash.");
  await Promise.all([loadTemplates(), loadTrash()]);
}

/* =========================================
   SUBMISSIONS
   ========================================= */
async function loadSubmissions() {
  const snap = await get(ref(database, "submissions"));
  submissionsCache = snap.exists() ? (snap.val() || {}) : {};
  renderSubmissions();
  updateApprovalsBadges();
}

function updateApprovalsBadges() {
  const pending = Object.values(submissionsCache).filter((s) => s?.status === "pending").length;
  const label = pending > 9 ? "9+" : String(pending);
  ["approvalsBadgeSide", "approvalsBadgeMob"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.textContent = label;
    el.hidden = pending === 0;
  });
}

els.submissionFilters.addEventListener("click", (e) => {
  const chip = e.target.closest(".filter-chip");
  if (!chip) return;
  submissionFilter = chip.dataset.filter;
  els.submissionFilters.querySelectorAll(".filter-chip").forEach((c) => c.classList.toggle("active", c === chip));
  renderSubmissions();
});

function renderSubmissions() {
  const rows = Object.entries(submissionsCache)
    .map(([id, v]) => ({ id, ...(v || {}) }))
    .filter((s) => submissionFilter === "all" || (s.status || "pending") === submissionFilter)
    .filter((s) => matchesSearch([s.id, s.title, s.authorName, s.category, s.prompt]))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  els.submissionCount.textContent = `${rows.length}`;
  if (!rows.length) {
    els.submissionsWrap.replaceChildren(createEmptyState("📭", "No submissions", "Nothing matches this filter."));
    return;
  }

  const list = document.createElement("div");
  list.className = "submission-list";
  for (const sub of rows) {
    const card = document.createElement("div");
    card.className = "sub-card";
    const src = safeImageUrl(sub.image);
    if (src) {
      const img = document.createElement("img");
      img.className = "sub-img";
      img.src = src;
      img.alt = sub.title || "";
      img.loading = "lazy";
      card.appendChild(img);
    } else {
      const fb = document.createElement("div");
      fb.className = "sub-img-fallback";
      fb.textContent = "🖼️";
      card.appendChild(fb);
    }

    const body = document.createElement("div");
    body.className = "sub-body";
    const title = document.createElement("div");
    title.className = "sub-title";
    title.textContent = sub.title || "(Untitled)";
    const meta = document.createElement("div");
    meta.className = "sub-meta-row";
    const st = document.createElement("span");
    st.className = `sub-badge ${sub.status || "pending"}`;
    st.textContent = sub.status || "pending";
    const dt = document.createElement("span");
    dt.className = "sub-date";
    dt.textContent = `${sub.authorName || "Anonymous"} · ${formatDate(sub.createdAt)}`;
    meta.append(st, dt);

    const prompt = document.createElement("div");
    prompt.className = "sub-prompt";
    prompt.textContent = sub.prompt || "";

    const actions = document.createElement("div");
    actions.className = "sub-actions";
    if ((sub.status || "pending") === "pending") {
      const rev = document.createElement("button");
      rev.type = "button";
      rev.className = "btn-sm primary";
      rev.textContent = "Review & Publish";
      rev.addEventListener("click", () => openSubmissionReview(sub.id));

      const rej = document.createElement("button");
      rej.type = "button";
      rej.className = "btn-sm danger";
      rej.textContent = "Reject";
      rej.addEventListener("click", () => setSubmissionStatus(sub.id, "rejected"));
      actions.append(rev, rej);
    } else {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn-sm danger";
      del.textContent = "Move to Trash";
      del.addEventListener("click", () => moveSubmissionToTrash(sub.id));
      actions.appendChild(del);
    }

    body.append(title, meta, prompt, actions);
    card.appendChild(body);
    list.appendChild(card);
  }
  els.submissionsWrap.replaceChildren(list);
}

function openSubmissionReview(id) {
  const sub = submissionsCache[id];
  if (!sub) return;
  editingSubmissionId = id;
  submissionImageUrl = safeImageUrl(sub.image);
  els.subReviewAuthor.textContent = `${sub.authorName || "Anonymous"} · ${formatDate(sub.createdAt)}`;
  els.subTitle.value = sub.title || "";
  els.subCategory.value = sub.category || "";
  els.subPrompt.value = sub.prompt || "";
  els.subUploadPreview.innerHTML = submissionImageUrl ? `<img src="${submissionImageUrl}" alt="" />` : '<span class="upload-preview-placeholder">🖼️</span>';
  els.submissionModal.classList.add("open");
}

function closeSubmissionModal() {
  if (subUploadInProgress || subSavingInProgress) return;
  els.submissionModal.classList.remove("open");
  editingSubmissionId = null;
}

els.submissionModalClose.addEventListener("click", closeSubmissionModal);
els.subUploadBtn.addEventListener("click", () => !subUploadInProgress && !subSavingInProgress && els.subImageInput.click());
els.subImageInput.addEventListener("change", async () => {
  const file = els.subImageInput.files?.[0];
  if (!file) return;
  subUploadInProgress = true;
  els.subUploadProgress.hidden = false;
  const { url, error } = await uploadImageToCloudinary(file, { onProgress: (p) => { els.subUploadProgressBar.style.width = `${p}%`; } });
  if (error) showToast(error, "error");
  else { submissionImageUrl = url; els.subUploadPreview.innerHTML = `<img src="${url}" alt="" />`; }
  subUploadInProgress = false;
  els.subUploadProgress.hidden = true;
});

els.submissionForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!editingSubmissionId || subSavingInProgress) return;
  const id = editingSubmissionId;
  const sub = submissionsCache[id];
  const title = els.subTitle.value.trim();
  const category = els.subCategory.value;
  const prompt = els.subPrompt.value.trim();
  if (!title || !VALID_CATEGORIES.includes(category) || !prompt || !submissionImageUrl) return;

  subSavingInProgress = true;
  els.subApproveBtn.disabled = true;
  try {
    const tplRef = push(ref(database, "templates"));
    const template = {
      name: title, category, image: submissionImageUrl, prompt,
      createdAt: Date.now(), sourceSubmission: id, authorUid: sub?.uid || null, authorName: sub?.authorName || null
    };
    const updates = {
      [`templates/${tplRef.key}`]: template,
      [`submissions/${id}/title`]: title,
      [`submissions/${id}/category`]: category,
      [`submissions/${id}/prompt`]: prompt,
      [`submissions/${id}/image`]: submissionImageUrl,
      [`submissions/${id}/status`]: "approved",
      [`submissions/${id}/reviewedAt`]: Date.now(),
      [`submissions/${id}/templateId`]: tplRef.key
    };
    if (sub?.uid) updates[`user_submissions/${sub.uid}/${id}/status`] = "approved";
    await update(ref(database), updates);
    if (sub?.uid) {
      await sendNotifications([sub.uid], {
        type: "submission_approved", icon: "✅", title: "Your prompt was approved!",
        message: `"${title}" is now live in the gallery.`, route: "profile"
      });
    }
    await logChange("submission_approve", id, title);
    await logAudit(currentAdmin.uid, "submission_approve", id, { templateId: tplRef.key });
    closeSubmissionModal();
    showToast("Approved and published.");
    await Promise.all([loadSubmissions(), loadTemplates()]);
  } finally {
    subSavingInProgress = false;
    els.subApproveBtn.disabled = false;
  }
});

async function setSubmissionStatus(id, status) {
  const sub = submissionsCache[id];
  if (!sub || !window.confirm(`Mark "${sub.title || id}" as ${status}?`)) return;
  const updates = { [`submissions/${id}/status`]: status, [`submissions/${id}/reviewedAt`]: Date.now() };
  if (sub.uid) updates[`user_submissions/${sub.uid}/${id}/status`] = status;
  await update(ref(database), updates);
  await logChange(`submission_${status}`, id, sub.title || "");
  await logAudit(currentAdmin.uid, `submission_${status}`, id);
  showToast(`Submission ${status}.`);
  await loadSubmissions();
}

els.subRejectBtn.addEventListener("click", () => {
  if (!editingSubmissionId) return;
  const id = editingSubmissionId;
  closeSubmissionModal();
  setSubmissionStatus(id, "rejected");
});

async function moveSubmissionToTrash(id) {
  const sub = submissionsCache[id];
  if (!sub || !window.confirm(`Move "${sub.title || id}" to Trash?`)) return;
  const trashKey = `submission_${id}_${Date.now()}`;
  const updates = {
    [`trash/${trashKey}`]: { type: "submission", originalPath: `submissions/${id}`, item: sub, deletedAt: Date.now(), deletedBy: currentAdmin.uid },
    [`submissions/${id}`]: null
  };
  if (sub.uid) updates[`user_submissions/${sub.uid}/${id}`] = null;
  await update(ref(database), updates);
  await logChange("submission_trash", id, sub.title || "");
  showToast("Moved to Trash.");
  await Promise.all([loadSubmissions(), loadTrash()]);
}

/* =========================================
   FEEDBACK
   ========================================= */
async function loadFeedback() {
  const snap = await get(ref(database, "feedback"));
  feedbackCache = snap.exists() ? (snap.val() || {}) : {};
  renderFeedback();
}

function renderFeedback() {
  const rows = Object.entries(feedbackCache)
    .map(([id, v]) => ({ id, ...(v || {}) }))
    .filter((f) => matchesSearch([f.id, f.name, f.email, f.type, f.message]))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  els.feedbackCount.textContent = `${rows.length}`;
  if (!rows.length) {
    els.feedbackWrap.replaceChildren(createEmptyState("💬", "No feedback", "Nothing matches your current filter."));
    return;
  }

  const list = document.createElement("div");
  list.className = "feedback-list";
  for (const fb of rows) {
    const card = document.createElement("div");
    card.className = "fb-card";
    const head = document.createElement("div");
    head.className = "fb-head";
    head.innerHTML = `<div><div class="fb-name">${escapeText(fb.name || "Anonymous")}</div><div class="fb-email">${escapeText(fb.email || "")}</div></div>`;
    const badges = document.createElement("div");
    badges.className = "sub-meta-row";
    badges.innerHTML = `<span class="fb-type">${escapeText(fb.type || "general")}</span><span class="fb-status ${fb.status || "open"}">${escapeText(fb.status || "open")}</span>`;
    head.appendChild(badges);

    const msg = document.createElement("div");
    msg.className = "fb-message";
    msg.textContent = fb.message || "";

    const actions = document.createElement("div");
    actions.className = "fb-actions";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn-sm";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => openFeedbackEdit(fb.id));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn-sm danger";
    delBtn.textContent = "Move to Trash";
    delBtn.addEventListener("click", () => moveFeedbackToTrash(fb.id));
    actions.append(editBtn, delBtn);

    card.append(head, msg, actions);
    list.appendChild(card);
  }
  els.feedbackWrap.replaceChildren(list);
}

function escapeText(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function openFeedbackEdit(id) {
  const fb = feedbackCache[id];
  if (!fb) return;
  editingFeedbackId = id;
  els.feedbackAuthor.textContent = `${fb.name || "Anonymous"} · ${formatDate(fb.createdAt)}`;
  els.fbEditType.value = fb.type || "general";
  els.fbEditStatus.value = fb.status || "open";
  els.fbEditMessage.value = fb.message || "";
  els.feedbackModal.classList.add("open");
}

function closeFeedbackModal() {
  if (feedbackSaving) return;
  els.feedbackModal.classList.remove("open");
  editingFeedbackId = null;
}

els.feedbackModalClose.addEventListener("click", closeFeedbackModal);
els.fbCancelBtn.addEventListener("click", closeFeedbackModal);

els.feedbackForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!editingFeedbackId || feedbackSaving) return;
  feedbackSaving = true;
  try {
    await update(ref(database, `feedback/${editingFeedbackId}`), {
      type: els.fbEditType.value.trim(),
      status: els.fbEditStatus.value,
      message: els.fbEditMessage.value.trim()
    });
    await logChange("feedback_update", editingFeedbackId, els.fbEditStatus.value);
    closeFeedbackModal();
    showToast("Feedback updated.");
    await loadFeedback();
  } finally {
    feedbackSaving = false;
  }
});

async function moveFeedbackToTrash(id) {
  const fb = feedbackCache[id];
  if (!fb || !window.confirm("Move this feedback to Trash?")) return;
  const trashKey = `feedback_${id}_${Date.now()}`;
  await update(ref(database), {
    [`trash/${trashKey}`]: { type: "feedback", originalPath: `feedback/${id}`, item: fb, deletedAt: Date.now(), deletedBy: currentAdmin.uid },
    [`feedback/${id}`]: null
  });
  await logChange("feedback_trash", id, fb.name || "");
  closeFeedbackModal();
  showToast("Moved to Trash.");
  await Promise.all([loadFeedback(), loadTrash()]);
}

els.fbDeleteBtn.addEventListener("click", () => editingFeedbackId && moveFeedbackToTrash(editingFeedbackId));

/* =========================================
   USERS, VIEW-AS-USER, RESET LINK, BLOCK
   ========================================= */
function normalizeUser(uid, raw) {
  const d = raw || {};
  const p = d.profile || {};
  const email = p.email || d.email || "";
  const name = p.displayName || p.name || d.displayName || d.name || (email ? email.split("@")[0] : "User");
  const photo = p.photoURL || p.photo || d.photoURL || d.photo || "";
  const createdAt = p.createdAt || d.createdAt || d.joinedAt || 0;
  const lastLogin = p.lastLoginAt || d.lastLoginAt || d.lastSeenAt || d.updatedAt || 0;
  const plan = d.plan || p.plan || d.tier || "Free";
  const blocked = Boolean(blockedUsersCache[uid]?.blocked || d.blocked);
  return { uid, name, email, photo, createdAt, lastLogin, plan, blocked };
}

async function loadUsers() {
  const snap = await get(ref(database, "users"));
  usersCache = snap.exists() ? (snap.val() || {}) : {};
  renderUsersTable();
  renderRecipientPicker();
}

async function loadBlockedUsers() {
  const snap = await get(ref(database, "blocked_users"));
  blockedUsersCache = snap.exists() ? (snap.val() || {}) : {};
  renderUsersTable();
}

function renderUsersTable() {
  const rows = Object.entries(usersCache)
    .map(([uid, raw]) => normalizeUser(uid, raw))
    .filter((u) => matchesSearch([u.uid, u.name, u.email, u.plan, u.blocked ? "blocked" : "active"]))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  els.userCount.textContent = `${rows.length}`;
  if (!rows.length) {
    els.usersTbody.innerHTML = '<tr><td colspan="6" class="table-empty">No matching users.</td></tr>';
    return;
  }

  const frag = document.createDocumentFragment();
  for (const u of rows) {
    const tr = document.createElement("tr");

    const tdUser = document.createElement("td");
    const cell = document.createElement("div");
    cell.className = "user-cell";
    const av = document.createElement("div");
    av.className = "user-avatar";
    const photo = safeImageUrl(u.photo);
    if (photo) {
      const img = document.createElement("img");
      img.src = photo;
      img.alt = "";
      av.appendChild(img);
    } else {
      av.textContent = u.name.charAt(0).toUpperCase();
    }
    const meta = document.createElement("div");
    meta.innerHTML = `<div class="fb-name">${escapeText(u.name)}</div><div class="fb-email">${escapeText(u.email || u.uid)}</div>`;
    cell.append(av, meta);
    tdUser.appendChild(cell);

    const tdSigned = document.createElement("td");
    tdSigned.textContent = formatDate(u.createdAt);

    const tdLogin = document.createElement("td");
    tdLogin.textContent = formatDate(u.lastLogin);

    const tdPlan = document.createElement("td");
    tdPlan.innerHTML = `<span class="plan-pill">${escapeText(u.plan)}</span>`;

    const tdStatus = document.createElement("td");
    tdStatus.innerHTML = `<span class="status-pill ${u.blocked ? "blocked" : "active"}">${u.blocked ? "Blocked" : "Active"}</span>`;

    const tdActions = document.createElement("td");
    tdActions.className = "col-actions";

    const viewBtn = document.createElement("button");
    viewBtn.type = "button";
    viewBtn.className = "btn-sm primary";
    viewBtn.textContent = "View";
    viewBtn.addEventListener("click", () => openUserWorkspace(u.uid));

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "btn-sm";
    resetBtn.textContent = "Reset PW";
    resetBtn.disabled = !u.email;
    resetBtn.addEventListener("click", () => sendUserPasswordReset(u));

    const blockBtn = document.createElement("button");
    blockBtn.type = "button";
    blockBtn.className = `btn-sm ${u.blocked ? "success" : "danger"}`;
    blockBtn.textContent = u.blocked ? "Unblock" : "Block";
    blockBtn.addEventListener("click", () => openBlockModal(u));

    tdActions.append(viewBtn, resetBtn, blockBtn);
    tr.append(tdUser, tdSigned, tdLogin, tdPlan, tdStatus, tdActions);
    frag.appendChild(tr);
  }
  els.usersTbody.replaceChildren(frag);
}

async function sendUserPasswordReset(u) {
  if (!u?.email) return;
  if (!window.confirm(`Send a Firebase password reset email to ${u.email}?`)) return;
  try {
    await sendPasswordResetEmail(auth, u.email);
    await logChange("password_reset_sent", u.uid, u.email);
    await logAudit(currentAdmin.uid, "password_reset_sent", u.uid, { email: u.email });
    showToast(`Password reset email sent to ${u.email}.`);
  } catch (err) {
    showToast(err?.message || "Could not send reset email.", "error");
  }
}

async function openUserWorkspace(uid) {
  const u = normalizeUser(uid, usersCache[uid]);
  inspectingUid = uid;
  els.impersonateName.textContent = u.name;
  els.impersonateUid.textContent = uid;
  els.impersonateBanner.hidden = false;

  const stripTab = document.querySelector('.strip-pill[data-view="user-view"]');
  if (stripTab) stripTab.hidden = false;

  els.uvPlanBadge.textContent = u.plan;
  els.uvSubtitle.textContent = `${u.email || "No email"} · ${u.blocked ? "Blocked" : "Active"}`;
  els.uvJoined.textContent = formatDate(u.createdAt);
  els.uvLastLogin.textContent = formatDate(u.lastLogin);

  els.uvDetails.innerHTML = `
    <dt>UID</dt><dd><code>${escapeText(uid)}</code></dd>
    <dt>Name</dt><dd>${escapeText(u.name)}</dd>
    <dt>Email</dt><dd>${escapeText(u.email || "—")}</dd>
    <dt>Plan</dt><dd>${escapeText(u.plan)}</dd>
    <dt>Status</dt><dd>${u.blocked ? "Blocked" : "Active"}</dd>
  `;

  els.uvBlockBtn.textContent = u.blocked ? "Unblock Account" : "Block Account";

  const [subSnap, notifSnap] = await Promise.all([
    get(ref(database, `user_submissions/${uid}`)),
    get(ref(database, `notifications/${uid}`))
  ]);

  const subs = subSnap.exists() ? Object.entries(subSnap.val() || {}) : [];
  els.uvSubmissionsCount.textContent = String(subs.length);
  els.uvSubmissionsList.replaceChildren(
    ...(subs.length ? subs.map(([id, s]) => {
      const card = document.createElement("div");
      card.className = "log-card";
      card.innerHTML = `<div class="log-head"><span class="log-title">${escapeText(s?.title || id)}</span><span class="sub-badge ${s?.status || "pending"}">${escapeText(s?.status || "pending")}</span></div><div class="log-meta">${formatDate(s?.createdAt)}</div>`;
      return card;
    }) : [createEmptyState("📭", "No submissions", "This user hasn't submitted prompts yet.")])
  );

  const notifs = notifSnap.exists() ? Object.values(notifSnap.val() || {}).slice(-8).reverse() : [];
  els.uvActivityList.replaceChildren(
    ...(notifs.length ? notifs.map((n) => {
      const card = document.createElement("div");
      card.className = "log-card";
      card.innerHTML = `<div class="log-title">${escapeText(n?.title || n?.type || "Activity")}</div><div class="log-detail">${escapeText(n?.message || "")}</div><div class="log-meta">${formatDate(n?.createdAt)}</div>`;
      return card;
    }) : [createEmptyState("🕒", "No recent activity", "No notifications recorded for this user.")])
  );

  await logAudit(currentAdmin.uid, "view_as_user_open", uid);
  setActiveView("user-view");
}

els.exitImpersonateBtn.addEventListener("click", () => {
  inspectingUid = null;
  els.impersonateBanner.hidden = true;
  const stripTab = document.querySelector('.strip-pill[data-view="user-view"]');
  if (stripTab) stripTab.hidden = true;
  setActiveView("users");
});

els.uvResetBtn.addEventListener("click", () => {
  if (!inspectingUid) return;
  sendUserPasswordReset(normalizeUser(inspectingUid, usersCache[inspectingUid]));
});

els.uvBlockBtn.addEventListener("click", () => {
  if (!inspectingUid) return;
  openBlockModal(normalizeUser(inspectingUid, usersCache[inspectingUid]));
});

function openBlockModal(u) {
  blockingTarget = u;
  els.blockModalTitle.textContent = u.blocked ? "Unblock Account" : "Block Account";
  els.blockTargetLabel.textContent = `${u.name} (${u.email || u.uid})`;
  els.blockReasonInput.value = blockedUsersCache[u.uid]?.reason || "";
  els.blockModal.classList.add("open");
}

function closeBlockModal() {
  els.blockModal.classList.remove("open");
  blockingTarget = null;
}

els.blockModalClose.addEventListener("click", closeBlockModal);
els.blockCancelBtn.addEventListener("click", closeBlockModal);

els.blockForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!blockingTarget) return;
  const { uid, blocked } = blockingTarget;
  const reason = els.blockReasonInput.value.trim();
  const nextBlocked = !blocked;

  await update(ref(database), {
    [`blocked_users/${uid}`]: nextBlocked
      ? { blocked: true, reason, updatedAt: Date.now(), updatedBy: currentAdmin.uid }
      : null,
    [`users/${uid}/blocked`]: nextBlocked
  });
  await logChange(nextBlocked ? "user_block" : "user_unblock", uid, reason);
  await logAudit(currentAdmin.uid, nextBlocked ? "user_block" : "user_unblock", uid, { reason });
  closeBlockModal();
  showToast(nextBlocked ? "Account blocked." : "Account unblocked.");
  await loadBlockedUsers();
  if (inspectingUid === uid) openUserWorkspace(uid);
});

/* =========================================
   ANNOUNCEMENTS & RECIPIENT PICKER
   ========================================= */
document.querySelectorAll(".seg-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    recipientMode = btn.dataset.mode;
    document.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    els.recipientPanel.hidden = recipientMode !== "specific";
    renderRecipientPicker();
  });
});

els.recipientSearch.addEventListener("input", () => {
  recipientSearchTerm = els.recipientSearch.value.trim().toLowerCase();
  renderRecipientPicker();
});

els.recipientSelectAll.addEventListener("click", () => {
  Object.entries(usersCache).forEach(([uid, raw]) => {
    const u = normalizeUser(uid, raw);
    if (!recipientSearchTerm || `${u.name} ${u.email}`.toLowerCase().includes(recipientSearchTerm)) {
      selectedRecipientUids.add(uid);
    }
  });
  renderRecipientPicker();
});

els.recipientClear.addEventListener("click", () => {
  selectedRecipientUids.clear();
  renderRecipientPicker();
});

function renderRecipientPicker() {
  els.recipientCount.textContent = `${selectedRecipientUids.size} selected`;
  const rows = Object.entries(usersCache)
    .map(([uid, raw]) => normalizeUser(uid, raw))
    .filter((u) => !recipientSearchTerm || `${u.name} ${u.email}`.toLowerCase().includes(recipientSearchTerm));

  els.recipientList.replaceChildren(...rows.map((u) => {
    const row = document.createElement("label");
    row.className = "recipient-item";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = selectedRecipientUids.has(u.uid);
    cb.addEventListener("change", () => {
      if (cb.checked) selectedRecipientUids.add(u.uid);
      else selectedRecipientUids.delete(u.uid);
      els.recipientCount.textContent = `${selectedRecipientUids.size} selected`;
    });
    const span = document.createElement("span");
    span.textContent = `${u.name} (${u.email || u.uid})`;
    row.append(cb, span);
    return row;
  }));
}

els.announceForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (announceSending) return;
  const title = els.annTitle.value.trim();
  const message = els.annMessage.value.trim();
  const targets = recipientMode === "specific" ? Array.from(selectedRecipientUids) : null;
  if (targets && !targets.length) { showToast("Select at least one recipient.", "error"); return; }

  announceSending = true;
  try {
    const count = await sendNotifications(targets, {
      type: els.annType.value, title, message, icon: els.annIcon.value.trim() || null
    });
    await logChange("announcement_send", targets ? `${targets.length}_users` : "all_users", title);
    showToast(`Sent to ${count} user${count === 1 ? "" : "s"}.`);
    els.announceForm.reset();
    selectedRecipientUids.clear();
    renderRecipientPicker();
  } finally {
    announceSending = false;
  }
});

/* =========================================
   FEATURE TOGGLES (LIVE DASHBOARD EFFECT)
   ========================================= */
async function loadFeatures() {
  const snap = await get(ref(database, "app_config/features"));
  featuresCache = { ...DEFAULT_FEATURES, ...(snap.exists() ? (snap.val() || {}) : {}) };
  els.toggleChristmas.checked = Boolean(featuresCache.christmasTheme);
  els.toggleRamadan.checked = Boolean(featuresCache.ramadanTheme);
  els.toggleMaintenance.checked = Boolean(featuresCache.maintenanceMode);
  els.maintenanceMessageInput.value = featuresCache.maintenanceMessage || DEFAULT_FEATURES.maintenanceMessage;
}

function populateSeasonalCollection(season, raw = {}) {
  const defaults = DEFAULT_SEASONAL_COLLECTIONS[season];
  const prefix = season === "ramadan" ? "ramadan" : "christmas";
  const collection = raw?.starter || {};
  const itemIds = collection.items && typeof collection.items === "object"
    ? Object.keys(collection.items).filter((id) => collection.items[id] !== false)
    : defaults.items;

  els[`${prefix}CollectionTitle`].value = collection.name || defaults.name;
  els[`${prefix}CollectionDescription`].value = collection.description || defaults.description;
  els[`${prefix}CollectionId`].value = collection.id || defaults.id;
  els[`${prefix}CollectionImage`].value = collection.image || defaults.image;
  els[`${prefix}CollectionRedirect`].value = collection.redirectUrl || defaults.redirectUrl;
  seasonalTemplateSelections[season] = new Set(itemIds);
  updateSeasonalTemplateSummary(season);
}

function updateSeasonalTemplateSummary(season) {
  const prefix = season === "ramadan" ? "ramadan" : "christmas";
  const count = seasonalTemplateSelections[season].size;
  els[`${prefix}CollectionTemplatesSummary`].textContent =
    `${count} template${count === 1 ? "" : "s"} selected`;
}

function renderSeasonalTemplatePicker() {
  const query = els.seasonalTemplatePickerSearch.value.trim().toLowerCase();
  const rows = Object.entries(templatesCache)
    .filter(([, tpl]) => {
      const haystack = `${tpl?.name || ""} ${tpl?.category || ""}`.toLowerCase();
      return !query || haystack.includes(query);
    })
    .sort(([, a], [, b]) => String(a?.name || "").localeCompare(String(b?.name || "")));

  els.seasonalTemplatePickerList.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement("div");
    empty.className = "table-empty";
    empty.textContent = "No templates found.";
    els.seasonalTemplatePickerList.appendChild(empty);
  } else {
    rows.forEach(([id, tpl]) => {
      const label = document.createElement("label");
      label.className = "template-picker-row";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = seasonalTemplatePickerDraft.has(id);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) seasonalTemplatePickerDraft.add(id);
        else seasonalTemplatePickerDraft.delete(id);
        els.seasonalTemplatePickerCount.textContent =
          `${seasonalTemplatePickerDraft.size} selected`;
      });
      const copy = document.createElement("span");
      copy.className = "template-picker-copy";
      const name = document.createElement("span");
      name.className = "template-picker-name";
      name.textContent = tpl?.name || id;
      const meta = document.createElement("span");
      meta.className = "template-picker-meta";
      meta.textContent = `${tpl?.category || "uncategorized"} · ${id}`;
      copy.append(name, meta);
      label.append(checkbox, copy);
      els.seasonalTemplatePickerList.appendChild(label);
    });
  }
  els.seasonalTemplatePickerCount.textContent =
    `${seasonalTemplatePickerDraft.size} selected`;
}

function openSeasonalTemplatePicker(season) {
  seasonalTemplatePickerSeason = season;
  seasonalTemplatePickerDraft = new Set(seasonalTemplateSelections[season]);
  els.seasonalTemplatePickerTitle.textContent =
    `Choose ${season === "ramadan" ? "Ramadan" : "Christmas"} Templates`;
  els.seasonalTemplatePickerSearch.value = "";
  renderSeasonalTemplatePicker();
  els.seasonalTemplatePickerModal.classList.add("open");
}

function closeSeasonalTemplatePicker() {
  els.seasonalTemplatePickerModal.classList.remove("open");
  seasonalTemplatePickerSeason = null;
  seasonalTemplatePickerDraft = new Set();
}

async function loadSeasonalCollections() {
  const snap = await get(ref(database, "app_config/seasonal_collections"));
  const raw = snap.exists() ? (snap.val() || {}) : {};
  populateSeasonalCollection("ramadan", raw.ramadan);
  populateSeasonalCollection("christmas", raw.christmas);
}

async function saveSeasonalCollection(season) {
  const prefix = season === "ramadan" ? "ramadan" : "christmas";
  const ids = [...seasonalTemplateSelections[season]];
  const unknown = ids.filter((id) => !templatesCache[id]);
  if (unknown.length) {
    throw new Error(`Unknown template ID${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}`);
  }

  const payload = {
    id: els[`${prefix}CollectionId`].value.trim() || DEFAULT_SEASONAL_COLLECTIONS[season].id,
    key: "starter",
    season,
    name: els[`${prefix}CollectionTitle`].value.trim() || DEFAULT_SEASONAL_COLLECTIONS[season].name,
    description: els[`${prefix}CollectionDescription`].value.trim(),
    image: els[`${prefix}CollectionImage`].value.trim() || DEFAULT_SEASONAL_COLLECTIONS[season].image,
    redirectUrl: els[`${prefix}CollectionRedirect`].value.trim()
      || DEFAULT_SEASONAL_COLLECTIONS[season].redirectUrl,
    enabled: true,
    order: 1,
    items: Object.fromEntries(ids.map((id) => [id, true]))
  };

  const path = `app_config/seasonal_collections/${season}/starter`;
  await set(ref(database, path), payload);
  await logChange("seasonal_collection_update", path, JSON.stringify({
    season,
    id: payload.id,
    itemCount: ids.length
  }));
  await logAudit(currentAdmin.uid, "seasonal_collection_update", path, payload);
}

els.ramadanCollectionTemplatesBtn.addEventListener("click", () => openSeasonalTemplatePicker("ramadan"));
els.christmasCollectionTemplatesBtn.addEventListener("click", () => openSeasonalTemplatePicker("christmas"));
els.seasonalTemplatePickerSearch.addEventListener("input", renderSeasonalTemplatePicker);
els.seasonalTemplatePickerSelectAll.addEventListener("click", () => {
  Object.keys(templatesCache).forEach((id) => seasonalTemplatePickerDraft.add(id));
  renderSeasonalTemplatePicker();
});
els.seasonalTemplatePickerClear.addEventListener("click", () => {
  seasonalTemplatePickerDraft.clear();
  renderSeasonalTemplatePicker();
});
els.seasonalTemplatePickerApply.addEventListener("click", () => {
  if (!seasonalTemplatePickerSeason) return;
  seasonalTemplateSelections[seasonalTemplatePickerSeason] =
    new Set(seasonalTemplatePickerDraft);
  updateSeasonalTemplateSummary(seasonalTemplatePickerSeason);
  closeSeasonalTemplatePicker();
});
els.seasonalTemplatePickerClose.addEventListener("click", closeSeasonalTemplatePicker);
els.seasonalTemplatePickerCancel.addEventListener("click", closeSeasonalTemplatePicker);
els.seasonalTemplatePickerModal.addEventListener("click", (e) => {
  if (e.target === els.seasonalTemplatePickerModal) closeSeasonalTemplatePicker();
});

els.saveSeasonalCollectionsBtn.addEventListener("click", async () => {
  try {
    await Promise.all([
      saveSeasonalCollection("ramadan"),
      saveSeasonalCollection("christmas")
    ]);
    showToast("Seasonal collections saved and live on dashboard.");
  } catch (err) {
    console.error("[Admin] failed to save seasonal collections:", err);
    showToast(err?.message || "Failed to save seasonal collections.");
  }
});

els.saveFeaturesBtn.addEventListener("click", async () => {
  const next = {
    christmasTheme: Boolean(els.toggleChristmas.checked),
    ramadanTheme: Boolean(els.toggleRamadan.checked),
    maintenanceMode: Boolean(els.toggleMaintenance.checked),
    maintenanceMessage: els.maintenanceMessageInput.value.trim() || DEFAULT_FEATURES.maintenanceMessage,
    updatedAt: Date.now(),
    updatedBy: currentAdmin.uid
  };
  await set(ref(database, "app_config/features"), next);
  featuresCache = next;
  await logChange("features_update", "app_config/features", JSON.stringify({
    christmasTheme: next.christmasTheme,
    ramadanTheme: next.ramadanTheme,
    maintenanceMode: next.maintenanceMode
  }));
  await logAudit(currentAdmin.uid, "features_update", "app_config/features", next);
  showToast("Feature toggles saved and live on dashboard.");
});

/* =========================================
   ERRORS, CHANGE LOG, AUDIT LOG & TRASH
   ========================================= */
async function loadErrors() {
  const snap = await get(ref(database, "app_errors"));
  errorsCache = snap.exists() ? (snap.val() || {}) : {};
  renderErrors();
}

els.errorFilters.addEventListener("click", (e) => {
  const chip = e.target.closest(".filter-chip");
  if (!chip) return;
  errorFilter = chip.dataset.filter;
  els.errorFilters.querySelectorAll(".filter-chip").forEach((c) => c.classList.toggle("active", c === chip));
  renderErrors();
});

function renderErrors() {
  const all = Object.entries(errorsCache).map(([id, v]) => ({ id, ...(v || {}) }));
  const openCount = all.filter((e) => !e.resolved).length;
  const sideBadge = $("errorsBadgeSide");
  if (sideBadge) { sideBadge.textContent = String(openCount); sideBadge.hidden = openCount === 0; }

  const rows = all
    .filter((er) => errorFilter === "all" || (errorFilter === "resolved" ? Boolean(er.resolved) : !er.resolved))
    .filter((er) => matchesSearch([er.id, er.message, er.userEmail, er.uid, er.route]))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  els.errorsCount.textContent = `${rows.length}`;
  if (!rows.length) {
    els.errorsWrap.replaceChildren(createEmptyState("✅", "No errors", "Everything looks clean."));
    return;
  }

  const list = document.createElement("div");
  list.className = "feed-stack";
  for (const er of rows) {
    const card = document.createElement("div");
    card.className = "log-card";
    card.innerHTML = `
      <div class="log-head">
        <span class="log-title">${escapeText(er.message || "Unknown error")}</span>
        <span class="status-pill ${er.resolved ? "active" : "blocked"}">${er.resolved ? "Resolved" : "Open"}</span>
      </div>
      <div class="log-meta">User: ${escapeText(er.userEmail || er.uid || "anonymous")} · Route: ${escapeText(er.route || "—")} · ${formatDate(er.createdAt)}</div>
    `;
    if (!er.resolved) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-sm success";
      btn.style.marginTop = "10px";
      btn.textContent = "Resolve";
      btn.addEventListener("click", () => resolveError(er.id));
      card.appendChild(btn);
    }
    list.appendChild(card);
  }
  els.errorsWrap.replaceChildren(list);
}

async function resolveError(id) {
  await update(ref(database, `app_errors/${id}`), { resolved: true, resolvedAt: Date.now(), resolvedBy: currentAdmin.uid });
  await logChange("error_resolve", id);
  showToast("Error resolved.");
  await loadErrors();
}

els.resolveAllErrorsBtn.addEventListener("click", async () => {
  const openIds = Object.entries(errorsCache).filter(([, v]) => !v?.resolved).map(([id]) => id);
  if (!openIds.length || !window.confirm(`Resolve all ${openIds.length} open errors?`)) return;
  const updates = {};
  const now = Date.now();
  for (const id of openIds) {
    updates[`app_errors/${id}/resolved`] = true;
    updates[`app_errors/${id}/resolvedAt`] = now;
    updates[`app_errors/${id}/resolvedBy`] = currentAdmin.uid;
  }
  await update(ref(database), updates);
  await logChange("errors_resolve_all", `${openIds.length}_errors`);
  showToast(`Resolved ${openIds.length} errors.`);
  await loadErrors();
});

async function loadChangeLogs() {
  const snap = await get(ref(database, "admin_change_logs"));
  changeLogsCache = snap.exists() ? (snap.val() || {}) : {};
  renderChangeLogs();
}

function renderChangeLogs() {
  const rows = Object.entries(changeLogsCache)
    .map(([id, v]) => ({ id, ...(v || {}) }))
    .filter((c) => matchesSearch([c.action, c.target, c.details, c.actorEmail]))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 120);

  els.changesCount.textContent = `${rows.length}`;
  if (!rows.length) {
    els.changesWrap.replaceChildren(createEmptyState("🕒", "No changes logged", "Admin mutations appear here."));
    return;
  }
  els.changesWrap.replaceChildren(...rows.map((c) => {
    const card = document.createElement("div");
    card.className = "log-card";
    card.innerHTML = `<div class="log-head"><span class="log-title">${escapeText(c.action)}</span><span class="log-meta">${formatDate(c.createdAt)}</span></div><div class="log-detail">Target: ${escapeText(c.target || "—")} ${c.details ? `· ${escapeText(c.details)}` : ""}</div>`;
    return card;
  }));
}

async function loadAuditLogs() {
  const snap = await get(ref(database, "audit_logs"));
  auditLogsCache = snap.exists() ? (snap.val() || {}) : {};
  renderAuditLogs();
}

function renderAuditLogs() {
  const rows = Object.entries(auditLogsCache)
    .map(([id, v]) => ({ id, ...(v || {}) }))
    .filter((a) => matchesSearch([a.source, a.action, a.target, a.actorUid]))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 150);

  els.auditCount.textContent = `${rows.length}`;
  if (!rows.length) {
    els.auditWrap.replaceChildren(createEmptyState("🛡️", "No audit events", "App and admin audit events appear here."));
    return;
  }
  els.auditWrap.replaceChildren(...rows.map((a) => {
    const card = document.createElement("div");
    card.className = "log-card";
    card.innerHTML = `<div class="log-head"><span class="log-title">[${escapeText(a.source || "app")}] ${escapeText(a.action)}</span><span class="log-meta">${formatDate(a.createdAt)}</span></div><div class="log-detail">Actor: <code>${escapeText(a.actorUid || "—")}</code> · Target: ${escapeText(a.target || "—")}</div>`;
    return card;
  }));
}

async function loadTrash() {
  const snap = await get(ref(database, "trash"));
  trashCache = snap.exists() ? (snap.val() || {}) : {};
  renderTrash();
}

function renderTrash() {
  const rows = Object.entries(trashCache)
    .map(([id, v]) => ({ id, ...(v || {}) }))
    .filter((tr) => matchesSearch([tr.id, tr.type, tr.item?.name, tr.item?.title, tr.item?.message]))
    .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));

  els.trashCount.textContent = `${rows.length}`;
  if (!rows.length) {
    els.trashWrap.replaceChildren(createEmptyState("🗑️", "Trash is empty", "Deleted items can be restored here."));
    return;
  }

  const list = document.createElement("div");
  list.className = "feed-stack";
  for (const tr of rows) {
    const card = document.createElement("div");
    card.className = "log-card";
    const label = tr.item?.name || tr.item?.title || tr.item?.message || tr.id;
    card.innerHTML = `<div class="log-head"><span class="log-title">${escapeText(tr.type)}: ${escapeText(label)}</span><span class="log-meta">${formatDate(tr.deletedAt)}</span></div>`;

    const actions = document.createElement("div");
    actions.className = "sub-actions";
    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.className = "btn-sm success";
    restoreBtn.textContent = "Restore";
    restoreBtn.addEventListener("click", () => restoreFromTrash(tr.id));

    const purgeBtn = document.createElement("button");
    purgeBtn.type = "button";
    purgeBtn.className = "btn-sm danger";
    purgeBtn.textContent = "Delete Forever";
    purgeBtn.addEventListener("click", () => purgeTrashItem(tr.id));

    actions.append(restoreBtn, purgeBtn);
    card.appendChild(actions);
    list.appendChild(card);
  }
  els.trashWrap.replaceChildren(list);
}

async function restoreFromTrash(trashId) {
  const tr = trashCache[trashId];
  if (!tr?.originalPath || !tr?.item) return;
  const updates = { [`${tr.originalPath}`]: tr.item, [`trash/${trashId}`]: null };
  if (tr.type === "submission" && tr.item.uid) {
    const subKey = tr.originalPath.split("/")[1];
    updates[`user_submissions/${tr.item.uid}/${subKey}`] = {
      title: tr.item.title || "", category: tr.item.category || "", image: tr.item.image || "",
      status: tr.item.status || "pending", createdAt: tr.item.createdAt || Date.now()
    };
  }
  await update(ref(database), updates);
  await logChange("trash_restore", tr.originalPath, tr.type);
  await logAudit(currentAdmin.uid, "trash_restore", tr.originalPath);
  showToast("Item restored.");
  await Promise.all([loadTrash(), loadTemplates(), loadSubmissions(), loadFeedback()]);
}

async function purgeTrashItem(trashId) {
  if (!window.confirm("Permanently delete this item?")) return;
  await remove(ref(database, `trash/${trashId}`));
  await logChange("trash_purge", trashId);
  showToast("Permanently deleted.");
  await loadTrash();
}

/* =========================================
   ESC TO CLOSE MODALS
   ========================================= */
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  closeTemplateModal();
  closeSubmissionModal();
  closeFeedbackModal();
  closeBlockModal();
});