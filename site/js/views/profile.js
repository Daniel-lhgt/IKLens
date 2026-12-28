import { getCatalog } from "../catalog.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js";
import { ref, get, push, set, update } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { auth, database } from "../firebase-config.js";

const USER_CACHE_KEY = "iklens_user_cache_v1";
const SKELETON_DELAY_MS = 140;

const FOLLOW_CATEGORIES = [
  ["male", "Male"],
  ["female", "Female"],
  ["kids", "Kids"],
  ["couple", "Couples"],
  ["flyer", "Flyers"]
];

let currentUser = null;
let currentProfile = {};
let unsubscribeAuth = null;
let controller = null;

const firstString = (...vals) => vals.find((v) => typeof v === "string" && v.trim())?.trim() || "";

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
    plus: ["M12 5v14", "M5 12h14"],
    edit: ["M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7", "M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"],
    copy: ["M9 9h11v11H9z", "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"],
    check: ["M20 6L9 17l-5-5"],
    sparkles: ["M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z", "M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z"],
    heart: ["M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"],
    bell: ["M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9", "M13.73 21a2 2 0 0 1-3.46 0"],
    send: ["M22 2L11 13", "M22 2l-7 20-4-9-9-4 20-7z"],
    info: ["M12 16v-4", "M12 8h.01", "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z"],
    doc: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M16 13H8", "M16 17H8"],
    shield: ["M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"],
    chevron: ["M9 18l6-6-6-6"],
    logout: ["M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "M16 17l5-5-5-5", "M21 12H9"],
    image: ["M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"]
  };

  (paths[type] || []).forEach((d) => {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  });
  return svg;
}

function getInitial(name) {
  const clean = String(name || "").trim();
  if (!clean) return "U";
  const source = clean.includes("@") ? clean.split("@")[0].trim() : clean;
  const m = source.match(/[A-Za-z]/);
  return m ? m[0].toUpperCase() : "U";
}

function paintAvatar(photoURL, name) {
  const el = document.getElementById("profile-avatar");
  if (!el) return;
  const initial = getInitial(name);
  el.textContent = initial;
  el.style.backgroundImage = "";
  const url = typeof photoURL === "string" ? photoURL.trim() : "";
  if (!url || !/^https?:\/\//i.test(url)) return;
  const tester = new Image();
  tester.onload = () => {
    el.textContent = "";
    el.style.backgroundImage = `url("${encodeURI(url).replace(/"/g, "%22")}")`;
  };
  tester.src = url;
}

function cacheUserName(name) {
  try {
    const raw = localStorage.getItem(USER_CACHE_KEY);
    const prev = raw ? JSON.parse(raw) : {};
    localStorage.setItem(USER_CACHE_KEY, JSON.stringify({ ...(prev && typeof prev === "object" ? prev : {}), name }));
  } catch {}
}

function showNotice(msg, type = "success") {
  const n = document.getElementById("feedback-notice");
  if (!n) return;
  n.textContent = msg;
  n.className = `profile-notice ${type}`;
  n.hidden = false;
  clearTimeout(showNotice._t);
  showNotice._t = setTimeout(() => { n.hidden = true; }, 5000);
}

function setStat(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = String(val);
}

function scheduleShimmer(container, cls, count, signal) {
  let shown = false;
  const timer = setTimeout(() => {
    if (signal?.aborted || !container?.isConnected) return;
    shown = true;
    container.replaceChildren();
    for (let i = 0; i < count; i++) {
      const sk = document.createElement("div");
      sk.className = `${cls} shimmer-card`;
      sk.setAttribute("aria-hidden", "true");
      container.appendChild(sk);
    }
  }, SKELETON_DELAY_MS);

  const cancel = () => {
    clearTimeout(timer);
    if (!shown && container) container.replaceChildren();
  };
  signal?.addEventListener("abort", cancel, { once: true });
  return cancel;
}

async function loadProfile(user, signal) {
  const nameEl = document.getElementById("profile-name");
  const emailEl = document.getElementById("profile-email");
  const genderEl = document.getElementById("profile-gender");
  if (!user) {
    if (nameEl) nameEl.textContent = "Guest";
    return;
  }

  const authName = user.displayName || (user.email ? user.email.split("@")[0] : "") || "User";
  if (nameEl) nameEl.textContent = authName;
  if (emailEl) emailEl.textContent = user.email || "";
  paintAvatar(user.photoURL || "", authName);

  const host = document.getElementById("edit-save-btn")?.parentElement;
  if (host && !document.getElementById("delete-account-btn")) {
    const del = document.createElement("button");
    del.id = "delete-account-btn"; del.type = "button"; del.textContent = "Delete my account";
    del.style.cssText = "margin-top:16px;background:none;border:1px solid #ef4444;color:#ef4444;border-radius:12px;padding:10px 14px;cursor:pointer";
    del.addEventListener("click", async () => {
      if (window.prompt("This cannot be undone. Type DELETE to confirm.") !== "DELETE") return;
      del.disabled = true;
      try {
        const r = await fetch("https://iklens.onrender.com/api/account", { method: "DELETE", headers: { Authorization: `Bearer ${await user.getIdToken(true)}` } });
        if (r.status === 401) throw new Error("Log out, sign in again, then retry.");
        if (!r.ok) throw new Error("Couldn't delete the account. Email iklens.support@gmail.com.");
        localStorage.clear();
        window.location.replace("index.html");
      } catch (e) { del.disabled = false; window.alert(e.message); }
    });
    host.after(del);
  }

  try {
    const snap = await get(ref(database, `users/${user.uid}/profile`));
    if (signal?.aborted) return;
    if (snap.exists()) {
      const p = snap.val() || {};
      currentProfile = p;
      const finalName = firstString(p.name, p.fullName, p.displayName, authName);
      if (nameEl) nameEl.textContent = finalName;
      if (genderEl) genderEl.textContent = p.gender || "Not specified";
      paintAvatar(firstString(p.photoURL, user.photoURL), finalName);
      cacheUserName(finalName);
    }
  } catch {}
}

async function loadSubmissions(user, signal) {
  const list = document.getElementById("submissions-list");
  if (!list) return;
  const cancelShimmer = scheduleShimmer(list, "sub-skeleton", 2, signal);

  try {
    const snap = await get(ref(database, `user_submissions/${user.uid}`));
    if (signal?.aborted) return;
    cancelShimmer();

    if (!snap.exists()) {
      setStat("stat-submissions", 0);
      return;
    }

    const subs = Object.values(snap.val() || {}).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    setStat("stat-submissions", subs.length);
    if (!subs.length) return;

    list.replaceChildren();
    subs.forEach((s) => {
      const div = document.createElement("div");
      div.className = "sub-item";

      const img = document.createElement("img");
      img.className = "sub-img";
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      if (/^https?:\/\//i.test(String(s.image || ""))) img.src = s.image;
      img.addEventListener("error", () => { img.style.visibility = "hidden"; }, { once: true });

      const info = document.createElement("div");
      info.className = "sub-info";

      const title = document.createElement("div");
      title.className = "sub-title";
      title.textContent = s.title || "Untitled";

      const safeStatus = String(s.status || "pending").toLowerCase().replace(/[^a-z_-]/g, "");
      const status = document.createElement("div");
      status.className = `sub-status status-${safeStatus}`;
      status.textContent = safeStatus.toUpperCase();

      info.append(title, status);
      div.append(img, info);
      list.appendChild(div);
    });
  } catch {
    cancelShimmer();
  }
}

async function setupFollowedCategories(user, signal) {
  const wrap = document.getElementById("follow-chips");
  const saveBtn = document.getElementById("follow-save");
  const status = document.getElementById("follow-status");
  if (!wrap || !saveBtn || !user) return;

  const state = {};
  FOLLOW_CATEGORIES.forEach(([key]) => { state[key] = true; });

  try {
    const snap = await get(ref(database, `users/${user.uid}/profile/followedCategories`));
    if (signal?.aborted) return;
    if (snap.exists() && typeof snap.val() === "object") {
      const saved = snap.val();
      FOLLOW_CATEGORIES.forEach(([key]) => { state[key] = saved[key] !== false; });
    }
  } catch {}

  const paint = () => {
    let activeCount = 0;
    wrap.querySelectorAll("[data-cat]").forEach((btn) => {
      const on = !!state[btn.dataset.cat];
      if (on) activeCount += 1;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    setStat("stat-alerts", activeCount);
  };
  paint();

  wrap.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cat]");
    if (!btn) return;
    state[btn.dataset.cat] = !state[btn.dataset.cat];
    if (status) status.textContent = "";
    paint();
  }, { signal });

  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    if (status) status.textContent = "Saving…";
    try {
      await update(ref(database, `users/${user.uid}/profile`), {
        followedCategories: { ...state },
        updatedAt: Date.now()
      });
      if (status) status.textContent = "Saved. Alerts match your selected categories.";
    } catch {
      if (status) status.textContent = "Couldn't save. Please try again.";
    } finally {
      saveBtn.disabled = false;
    }
  }, { signal });
}

async function loadFavorites(user, signal) {
  const grid = document.getElementById("favorites-grid");
  if (!grid) return;
  const cancelShimmer = scheduleShimmer(grid, "fav-skeleton", 4, signal);

  try {
    const favSnap = await get(ref(database, `favorites/${user.uid}`));
    if (signal?.aborted) return;
    cancelShimmer();

    if (!favSnap.exists()) {
      setStat("stat-favorites", 0);
      return;
    }
    const favIds = Object.keys(favSnap.val() || {});
    setStat("stat-favorites", favIds.length);
    if (!favIds.length) return;

    const tplSnap = await getCatalog();
    if (signal?.aborted) return;
    if (!tplSnap.exists()) return;
    const templates = tplSnap.val() || {};

    const cards = [];
    favIds.forEach((id) => {
      const t = templates[id];
      if (!t) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fav-card";
      btn.setAttribute("aria-label", `Open ${t.name || "saved template"}`);
      const img = document.createElement("img");
      img.loading = "lazy";
      img.decoding = "async";
      img.alt = "";
      if (/^https?:\/\//i.test(String(t.image || ""))) img.src = t.image;
      btn.appendChild(img);
      btn.addEventListener("click", () => go("generate", { template: id }), { signal });
      cards.push(btn);
    });

    if (cards.length) {
      grid.replaceChildren(...cards);
      setStat("stat-favorites", cards.length);
    }
  } catch {
    cancelShimmer();
  }
}

function toggleEditDrawer(open) {
  const drawer = document.getElementById("profile-edit-drawer");
  if (!drawer) return;
  drawer.hidden = !open;
  if (open) {
    const nameInput = document.getElementById("edit-display-name");
    const genderSelect = document.getElementById("edit-gender");
    const photoInput = document.getElementById("edit-photo-url");
    if (nameInput) nameInput.value = firstString(currentProfile.name, currentProfile.fullName, currentProfile.displayName, currentUser?.displayName);
    if (genderSelect) genderSelect.value = currentProfile.gender || "";
    if (photoInput) photoInput.value = firstString(currentProfile.photoURL, currentUser?.photoURL);
    nameInput?.focus();
  }
}

function bindEvents() {
  const form = document.getElementById("feedback-form");
  const logoutBtn = document.getElementById("profile-logout");
  const editToggle = document.getElementById("profile-edit-btn");
  const editCancel = document.getElementById("edit-cancel-btn");
  const editForm = document.getElementById("profile-edit-form");
  const copyEmailBtn = document.getElementById("copy-email-btn");
  const { signal } = controller;

  editToggle?.addEventListener("click", () => toggleEditDrawer(true), { signal });
  editCancel?.addEventListener("click", () => toggleEditDrawer(false), { signal });

  copyEmailBtn?.addEventListener("click", async () => {
    const email = currentUser?.email || "";
    if (!email) return;
    try {
      await navigator.clipboard?.writeText(email);
      copyEmailBtn.classList.add("copied");
      setTimeout(() => copyEmailBtn.classList.remove("copied"), 1600);
    } catch {}
  }, { signal });

  editForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) return;
    const fullName = (document.getElementById("edit-display-name")?.value || "").trim();
    const gender = (document.getElementById("edit-gender")?.value || "").trim();
    const photoURL = (document.getElementById("edit-photo-url")?.value || "").trim();
    if (!fullName) return;

    const saveBtn = document.getElementById("edit-save-btn");
    if (saveBtn) saveBtn.disabled = true;

    try {
      const payload = {
        name: fullName,
        gender,
        photoURL: /^https?:\/\//i.test(photoURL) ? photoURL : "",
        updatedAt: Date.now()
      };
      await update(ref(database, `users/${currentUser.uid}/profile`), payload);
      currentProfile = { ...currentProfile, ...payload };
      await loadProfile(currentUser, signal);
      toggleEditDrawer(false);
      showNotice("Profile updated.", "success");
    } catch {
      showNotice("Couldn't update profile.", "error");
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }, { signal });

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) return;
    const type = document.getElementById("feedback-type")?.value || "";
    const msg = (document.getElementById("feedback-message")?.value || "").trim();
    if (!type || msg.length < 10) {
      showNotice("Enter at least 10 characters.", "error");
      return;
    }

    const btn = document.getElementById("feedback-submit");
    if (btn) {
      btn.disabled = true;
      btn.querySelector("span").textContent = "Submitting…";
    }

    try {
      const pushRef = push(ref(database, "feedback"));
      const day = Math.floor(Date.now() / 86400000);
      const used = (await get(ref(database, `feedback_limits/${currentUser.uid}`))).val();
      await update(ref(database), {
        [`feedback/${pushRef.key}`]: {
        userId: currentUser.uid,
        name: firstString(currentProfile.fullName, currentProfile.displayName, currentUser.displayName, "User"),
        email: currentUser.email,
        type,
        message: msg,
        status: "new",
        createdAt: Date.now()
        },
        [`feedback_limits/${currentUser.uid}`]: { day, count: used?.day === day ? used.count + 1 : 1, last: pushRef.key }
      });
      showNotice("Thank you! Feedback submitted.", "success");
      form.reset();
    } catch {
      showNotice("Failed to submit. Please try again.", "error");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.querySelector("span").textContent = "Submit Feedback";
      }
    }
  }, { signal });

  logoutBtn?.addEventListener("click", async () => {
    await signOut(auth);
    window.location.replace("login.html");
  }, { signal });
}

export default {
  title: "Profile — IKLens",

  template: () => `
    <section class="profile-container" id="profile-view" data-view="profile">

      <!-- HERO IDENTITY CARD -->
      <section class="profile-card">
        <div class="profile-card-left">
          <div class="avatar-wrapper">
            <div id="profile-avatar" class="avatar">U</div>
          </div>
          <div class="profile-header">
            <div class="profile-name-row">
              <h2 id="profile-name" class="profile-name">Loading…</h2>
              <button type="button" id="profile-edit-btn" class="profile-edit-btn" aria-label="Edit profile">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                </svg>
                <span>Edit</span>
              </button>
            </div>
            <div class="profile-email-row">
              <p id="profile-email" class="profile-email">Please wait</p>
              <button type="button" id="copy-email-btn" class="profile-icon-chip" aria-label="Copy email">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <rect x="9" y="9" width="13" height="13" rx="2"></rect>
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                </svg>
              </button>
            </div>
            <span id="profile-gender" class="profile-badge">Not specified</span>
          </div>
        </div>

        <div class="profile-stats-row">
          <div class="stat-item"><span class="stat-label">Submissions</span><span class="stat-value" id="stat-submissions">0</span></div>
          <div class="stat-item"><span class="stat-label">Favorites</span><span class="stat-value" id="stat-favorites">0</span></div>
          <div class="stat-item"><span class="stat-label">Alerts</span><span class="stat-value" id="stat-alerts">5</span></div>
        </div>

        <div id="profile-edit-drawer" class="profile-edit-drawer" hidden>
          <form id="profile-edit-form" class="profile-edit-form">
            <div class="profile-edit-grid">
              <div class="profile-form-group">
                <label for="edit-display-name" class="profile-form-label">Display name</label>
                <input id="edit-display-name" type="text" class="profile-form-control" maxlength="60" required />
              </div>
              <div class="profile-form-group">
                <label for="edit-gender" class="profile-form-label">Gender</label>
                <select id="edit-gender" class="profile-form-control">
                  <option value="">Not specified</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            <div class="profile-form-group">
              <label for="edit-photo-url" class="profile-form-label">Avatar URL (optional)</label>
              <input id="edit-photo-url" type="url" class="profile-form-control" placeholder="https://…" />
            </div>
            <div class="profile-edit-actions">
              <button type="button" id="edit-cancel-btn" class="profile-ghost-btn">Cancel</button>
              <button type="submit" id="edit-save-btn" class="profile-primary-btn compact">Save profile</button>
            </div>
          </form>
        </div>
      </section>

      <!-- MAIN + SIDEBAR GRID -->
      <div class="profile-layout-grid">

        <div class="profile-main-col">

          <section class="content-card">
            <div class="section-heading section-heading-row">
              <div class="section-title-group">
                <span class="section-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z"></path>
                  </svg>
                </span>
                <div>
                  <h2 class="section-title">My Submissions</h2>
                  <p class="section-subtitle">Prompts you've submitted for review.</p>
                </div>
              </div>
              <a href="#/submit" data-route="submit" class="section-action-btn">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14"></path>
                </svg>
                <span>New</span>
              </a>
            </div>

            <div id="submissions-list" class="submission-list">
              <div class="empty-state-cta">
                <div class="empty-state-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z"></path>
                  </svg>
                </div>
                <p class="empty-state-title">No submissions yet</p>
                <p class="empty-state-desc">Share your first prompt with the community for review.</p>
                <a href="#/submit" data-route="submit" class="empty-state-btn">Submit your first prompt</a>
              </div>
            </div>
          </section>

          <section class="content-card">
            <div class="section-heading section-heading-row">
              <div class="section-title-group">
                <span class="section-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"></path>
                  </svg>
                </span>
                <div>
                  <h2 class="section-title">My Favorites</h2>
                  <p class="section-subtitle">Quick access to saved templates.</p>
                </div>
              </div>
              <a href="#/collections" data-route="collections" class="section-action-btn">
                <span>Collections</span>
              </a>
            </div>
            <div id="favorites-grid" class="fav-grid">
              <p class="empty-text">No favorites yet.</p>
            </div>
          </section>

          <section class="content-card">
            <div class="section-heading">
              <div class="section-title-group">
                <span class="section-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
                    <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
                  </svg>
                </span>
                <div>
                  <h2 class="section-title">Template Alerts</h2>
                  <p class="section-subtitle">Get notified when new templates drop in these categories.</p>
                </div>
              </div>
            </div>
            <div id="follow-chips" class="follow-chips">
              ${FOLLOW_CATEGORIES.map(([key, label]) => `<button type="button" class="follow-chip" data-cat="${key}" aria-pressed="true">${label}</button>`).join("")}
            </div>
            <button type="button" id="follow-save" class="profile-primary-btn follow-save"><span>Save alerts</span></button>
            <p id="follow-status" class="follow-status" role="status" aria-live="polite"></p>
          </section>

          <section class="content-card">
            <div class="section-heading">
              <div class="section-title-group">
                <span class="section-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M22 2L11 13"></path>
                    <path d="M22 2l-7 20-4-9-9-4 20-7z"></path>
                  </svg>
                </span>
                <div>
                  <h2 class="section-title">Send Feedback</h2>
                  <p class="section-subtitle">Help shape upcoming IKLens tools.</p>
                </div>
              </div>
            </div>

            <form id="feedback-form" class="feedback-form">
              <div class="profile-form-group">
                <label for="feedback-type" class="profile-form-label">Feedback type</label>
                <select id="feedback-type" class="profile-form-control" required>
                  <option value="">Select a category…</option>
                  <option value="suggestion">Suggestion</option>
                  <option value="bug_report">Bug report</option>
                  <option value="complaint">Complaint</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div class="profile-form-group">
                <label for="feedback-message" class="profile-form-label">Your message</label>
                <textarea id="feedback-message" class="profile-form-control feedback-textarea" placeholder="Tell us what you think…" maxlength="2000" required></textarea>
              </div>
              <button type="submit" id="feedback-submit" class="profile-primary-btn">
                <span id="feedback-btn-text">Submit Feedback</span>
              </button>
              <div id="feedback-notice" class="profile-notice" role="status" aria-live="polite" hidden></div>
            </form>
          </section>

        </div>

        <div class="profile-side-col">

          <section class="content-card">
            <div class="section-heading">
              <h2 class="section-title">Information</h2>
            </div>
            <nav class="info-links">
              <a href="pages/about.html" class="info-link">
                <svg class="link-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4M12 8h.01"></path></svg>
                <span class="link-text">About IKLens</span>
                <span class="link-arrow">›</span>
              </a>
              <a href="pages/terms.html" class="info-link">
                <svg class="link-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><path d="M14 2v6h6M16 13H8M16 17H8"></path></svg>
                <span class="link-text">Terms of Service</span>
                <span class="link-arrow">›</span>
              </a>
              <a href="pages/privacy.html" class="info-link">
                <svg class="link-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>
                <span class="link-text">Privacy Policy</span>
                <span class="link-arrow">›</span>
              </a>
            </nav>
          </section>

          <section class="logout-section">
            <div class="logout-description">
              <h3>Leaving IKLens?</h3>
              <p>You can sign back in whenever you want.</p>
            </div>
            <button type="button" id="profile-logout" class="logout-btn">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
                <path d="M16 17l5-5-5-5"></path>
                <path d="M21 12H9"></path>
              </svg>
              <span id="logout-btn-text">Log Out</span>
            </button>
          </section>

        </div>
      </div>
    </section>
  `,

  styles: `
    .profile-container {
      width: 100%;
      max-width: 1120px;
      margin: 0 auto;
      padding: 8px 0 38px;
      display: flex;
      flex-direction: column;
      gap: 20px;
      color: var(--dash-text-primary);
    }

    .profile-card, .content-card, .logout-section {
      background: var(--dash-surface);
      border: 1px solid var(--dash-border);
      border-radius: 22px;
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      box-shadow: 0 16px 36px rgba(0, 0, 0, 0.34);
    }

    .profile-card {
      position: relative;
      padding: 28px 22px 24px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 22px;
      overflow: hidden;
      background:
        radial-gradient(circle at 0% 0%, rgba(0, 210, 255, 0.14), transparent 52%),
        radial-gradient(circle at 100% 100%, rgba(138, 43, 226, 0.16), transparent 52%),
        var(--dash-surface);
    }

    .profile-card-left {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 18px;
      text-align: center;
    }

    .avatar-wrapper {
      width: 104px;
      height: 104px;
      border-radius: 50%;
      padding: 3px;
      background: var(--dash-gradient);
      box-shadow: 0 0 28px rgba(0, 210, 255, 0.24), 0 0 34px rgba(138, 43, 226, 0.26);
    }

    .avatar {
      width: 100%;
      height: 100%;
      border-radius: 50%;
      background-color: #090d16;
      background-size: cover;
      background-position: center;
      color: #e6fbff;
      font-size: 2.3rem;
      font-weight: 800;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .profile-header { display: flex; flex-direction: column; align-items: center; gap: 8px; }
    .profile-name-row { display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: center; }
    .profile-name { font-size: 1.4rem; font-weight: 800; letter-spacing: -0.02em; }

    .profile-edit-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 6px 12px;
      border-radius: 999px;
      border: 1px solid rgba(0, 210, 255, 0.3);
      background: rgba(0, 210, 255, 0.09);
      color: #e6fbff;
      font: inherit;
      font-size: 0.78rem;
      font-weight: 700;
      cursor: pointer;
    }
    .profile-edit-btn svg { width: 13px; height: 13px; color: var(--dash-cyan); }
    .profile-edit-btn:hover { background: rgba(0, 210, 255, 0.18); }

    .profile-email-row { display: inline-flex; align-items: center; gap: 6px; }
    .profile-email { color: var(--dash-text-secondary); font-size: 0.9rem; }
    .profile-icon-chip {
      width: 28px; height: 28px; border-radius: 8px;
      border: 1px solid var(--dash-border); background: rgba(255, 255, 255, 0.04);
      color: var(--dash-text-secondary); display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer;
    }
    .profile-icon-chip svg { width: 13px; height: 13px; }
    .profile-icon-chip.copied { color: #34d399; border-color: rgba(52, 211, 153, 0.45); }

    .profile-badge {
      padding: 5px 13px;
      border-radius: 999px;
      background: rgba(138, 43, 226, 0.16);
      border: 1px solid rgba(138, 43, 226, 0.32);
      color: #d8b4fe;
      font-size: 0.78rem;
      font-weight: 600;
    }

    .profile-stats-row {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
      width: 100%;
      padding-top: 18px;
      border-top: 1px solid var(--dash-border);
    }
    .stat-item { text-align: center; }
    .stat-label { display: block; margin-bottom: 4px; color: var(--dash-text-muted); font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 700; }
    .stat-value { font-size: 1.05rem; font-weight: 800; color: var(--dash-text-primary); }

    /* Edit Drawer */
    .profile-edit-drawer {
      width: 100%;
      padding-top: 18px;
      border-top: 1px solid var(--dash-border);
    }
    .profile-edit-form { display: flex; flex-direction: column; gap: 14px; }
    .profile-edit-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
    .profile-edit-actions { display: flex; justify-content: flex-end; gap: 10px; flex-wrap: wrap; }

    /* Layout Grid */
    .profile-layout-grid { display: grid; grid-template-columns: 1fr; gap: 20px; }
    .profile-main-col, .profile-side-col { display: flex; flex-direction: column; gap: 20px; min-width: 0; }

    /* Cards */
    .content-card { padding: 22px; }
    .section-heading { margin-bottom: 18px; }
    .section-heading-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .section-title-group { display: flex; align-items: center; gap: 12px; }
    .section-icon {
      width: 34px; height: 34px; border-radius: 11px; flex: none;
      display: inline-flex; align-items: center; justify-content: center;
      color: var(--dash-cyan); background: rgba(0, 210, 255, 0.11);
      border: 1px solid rgba(0, 210, 255, 0.25);
    }
    .section-icon svg { width: 16px; height: 16px; }
    .section-title { font-size: 1.1rem; font-weight: 700; }
    .section-subtitle { margin-top: 3px; color: var(--dash-text-muted); font-size: 0.84rem; }
    .empty-text { color: var(--dash-text-muted); font-size: 0.9rem; }

    .section-action-btn {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 7px 14px; border-radius: 999px;
      background: rgba(0, 210, 255, 0.1); border: 1px solid rgba(0, 210, 255, 0.28);
      color: #e6fbff; font-size: 0.8rem; font-weight: 700; text-decoration: none;
    }
    .section-action-btn svg { width: 14px; height: 14px; }
    .section-action-btn:hover { background: rgba(0, 210, 255, 0.18); }

    .empty-state-cta {
      grid-column: 1 / -1; text-align: center; padding: 30px 18px;
      border: 1px dashed var(--dash-border); border-radius: 16px;
    }
    .empty-state-icon {
      width: 44px; height: 44px; margin: 0 auto 10px; border-radius: 14px;
      display: flex; align-items: center; justify-content: center;
      color: #c084fc; background: rgba(138, 43, 226, 0.14);
    }
    .empty-state-icon svg { width: 20px; height: 20px; }
    .empty-state-title { font-size: 0.96rem; font-weight: 700; margin-bottom: 5px; }
    .empty-state-desc { font-size: 0.85rem; color: var(--dash-text-muted); max-width: 340px; margin: 0 auto 16px; line-height: 1.5; }
    .empty-state-btn {
      display: inline-flex; align-items: center; justify-content: center;
      padding: 10px 20px; min-height: 42px; border-radius: 999px;
      background: var(--dash-gradient); color: #fff; font-size: 0.86rem; font-weight: 700; text-decoration: none;
    }

    /* Submissions */
    .submission-list { display: grid; grid-template-columns: 1fr; gap: 12px; }
    .sub-item {
      display: flex; align-items: center; gap: 14px; padding: 12px;
      background: rgba(9, 13, 22, 0.72); border-radius: 14px; border: 1px solid var(--dash-border);
    }
    .sub-img { width: 48px; height: 60px; border-radius: 10px; object-fit: cover; background: #05070c; flex: none; }
    .sub-info { flex: 1; min-width: 0; }
    .sub-title { font-size: 0.94rem; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sub-status { font-size: 0.68rem; font-weight: 800; padding: 3px 8px; border-radius: 6px; display: inline-block; margin-top: 6px; }
    .status-pending { background: rgba(251, 191, 36, 0.16); color: #fbbf24; }
    .status-approved { background: rgba(52, 211, 153, 0.16); color: #34d399; }
    .status-rejected { background: rgba(248, 113, 113, 0.16); color: #f87171; }

    /* Favorites */
    .fav-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 12px; }
    .fav-card {
      padding: 0; border: 1px solid var(--dash-border); aspect-ratio: 4 / 5;
      border-radius: 14px; overflow: hidden; cursor: pointer; background: rgba(9, 13, 22, 0.72);
      transition: transform 0.2s ease, border-color 0.2s ease;
    }
    .fav-card img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .fav-card:hover { transform: translateY(-2px); border-color: rgba(0, 210, 255, 0.4); }

    /* Alerts */
    .follow-chips { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 16px; }
    .follow-chip {
      padding: 8px 16px; border-radius: 999px; cursor: pointer;
      background: rgba(255, 255, 255, 0.03); border: 1px solid var(--dash-border);
      color: var(--dash-text-secondary); font: inherit; font-size: 0.88rem; font-weight: 600;
    }
    .follow-chip.on {
      border-color: rgba(0, 210, 255, 0.5);
      color: #e6fbff;
      background: rgba(0, 210, 255, 0.14);
    }
    .follow-save { width: auto; padding-inline: 24px; }
    .follow-status { margin-top: 12px; font-size: 0.88rem; color: var(--dash-text-secondary); min-height: 1.2em; }

    /* Feedback */
    .feedback-form, .profile-form-group { display: flex; flex-direction: column; gap: 8px; }
    .feedback-form { gap: 16px; }
    .profile-form-label { color: var(--dash-text-secondary); font-size: 0.84rem; font-weight: 600; }
    .profile-form-control {
      width: 100%; padding: 12px 14px; border: 1px solid var(--dash-border);
      border-radius: 14px; background: rgba(9, 13, 22, 0.78); color: var(--dash-text-primary);
      font: inherit; font-size: 0.92rem; outline: none;
    }
    .profile-form-control:focus { border-color: rgba(0, 210, 255, 0.5); box-shadow: 0 0 0 3px rgba(0, 210, 255, 0.12); }
    .feedback-textarea { min-height: 130px; resize: vertical; line-height: 1.5; }

    .profile-primary-btn {
      width: 100%; min-height: 46px; padding: 12px 18px;
      display: inline-flex; justify-content: center; align-items: center;
      border-radius: 999px; background: var(--dash-gradient); color: #fff;
      border: 0; font: inherit; font-weight: 700; cursor: pointer;
      box-shadow: 0 8px 24px rgba(0, 210, 255, 0.2), 0 4px 16px rgba(138, 43, 226, 0.3);
    }
    .profile-primary-btn.compact { width: auto; padding-inline: 22px; }
    .profile-primary-btn:disabled { opacity: 0.6; cursor: not-allowed; }

    .profile-ghost-btn {
      min-height: 46px; padding: 0 20px; border-radius: 999px;
      border: 1px solid var(--dash-border); background: transparent;
      color: var(--dash-text-secondary); font: inherit; font-weight: 600; cursor: pointer;
    }

    .profile-notice { padding: 12px 16px; border-radius: 12px; font-size: 0.88rem; font-weight: 600; }
    .profile-notice.success { background: rgba(52, 211, 153, 0.12); color: #34d399; border: 1px solid rgba(52, 211, 153, 0.25); }
    .profile-notice.error { background: rgba(248, 113, 113, 0.12); color: #f87171; border: 1px solid rgba(248, 113, 113, 0.25); }

    /* Info & Logout */
    .info-links { display: flex; flex-direction: column; gap: 4px; }
    .info-link {
      display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 10px 12px;
      border-radius: 12px; color: var(--dash-text-primary); text-decoration: none;
    }
    .info-link:hover { background: rgba(255, 255, 255, 0.04); }
    .link-icon { width: 17px; height: 17px; color: var(--dash-cyan); flex: none; }
    .link-text { flex: 1; font-size: 0.9rem; font-weight: 600; }
    .link-arrow { color: var(--dash-text-muted); font-size: 1.15rem; }

    .logout-section { padding: 22px; border-color: rgba(248, 113, 113, 0.24); text-align: center; }
    .logout-description h3 { font-size: 1.05rem; font-weight: 700; }
    .logout-description p { margin-top: 6px; color: var(--dash-text-muted); font-size: 0.85rem; margin-bottom: 18px; }
    .logout-btn {
      width: 100%; min-height: 46px; border-radius: 999px;
      border: 1px solid rgba(248, 113, 113, 0.4); background: rgba(248, 113, 113, 0.09);
      color: #ff9292; display: inline-flex; justify-content: center; align-items: center;
      gap: 9px; font: inherit; font-weight: 700; font-size: 0.94rem; cursor: pointer;
    }
    .logout-btn svg { width: 17px; height: 17px; }
    .logout-btn:hover { background: rgba(248, 113, 113, 0.17); }

    /* Shimmer */
    .sub-skeleton { height: 84px; border-radius: 14px; }
    .fav-skeleton { aspect-ratio: 4 / 5; border-radius: 14px; }
    .shimmer-card { position: relative; overflow: hidden; border: 1px solid rgba(255, 255, 255, 0.06); background: rgba(16, 21, 33, 0.85); }
    .shimmer-card::after {
      content: ""; position: absolute; inset: 0; transform: translateX(-100%);
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.07), rgba(0, 210, 255, 0.06), transparent);
      animation: profShimmer 1.5s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    }
    @keyframes profShimmer { 100% { transform: translateX(100%); } }

    @media (min-width: 768px) {
      .profile-card { flex-direction: row; flex-wrap: wrap; justify-content: space-between; padding: 30px 34px; }
      .profile-card-left { flex-direction: row; text-align: left; gap: 22px; }
      .profile-header { align-items: flex-start; }
      .profile-name-row { justify-content: flex-start; }
      .profile-stats-row {
        border-top: none; border-left: 1px solid var(--dash-border);
        padding-top: 0; padding-left: 32px; width: auto; gap: 36px;
      }
      .profile-layout-grid { grid-template-columns: 1.6fr 1fr; align-items: start; }
      .submission-list { grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); }
    }

    @media (prefers-reduced-motion: reduce) {
      .shimmer-card::after { animation: none; }
    }
  `,

  async init(params = {}) {
    if (controller) controller.abort();
    controller = new AbortController();
    const { signal } = controller;

    if (unsubscribeAuth) { try { unsubscribeAuth(); } catch {} unsubscribeAuth = null; }

    bindEvents();

    unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (!user || signal.aborted) return;
      currentUser = user;
      loadProfile(user, signal);
      loadSubmissions(user, signal).then(() => {
        if (signal.aborted) return;
        if (params.focus === "submissions") {
          document.getElementById("submissions-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
      loadFavorites(user, signal);
      setupFollowedCategories(user, signal);
    });
  },

  dispose() {
    if (unsubscribeAuth) { try { unsubscribeAuth(); } catch {} unsubscribeAuth = null; }
    if (controller) { controller.abort(); controller = null; }
    currentUser = null;
    currentProfile = {};
  }
};