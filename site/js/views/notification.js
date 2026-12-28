import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js";
import { ref, get, update, query, orderByChild, limitToLast } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { auth, database } from "../firebase-config.js";

const SKELETON_DELAY_MS = 140;
const readSeen = () => { try { return JSON.parse(localStorage.getItem("iklens_seen_bc")) || []; } catch { return []; } };
let viewController = null;
let unsubscribeAuth = null;

const go = (route, params = {}) => {
  if (window.IKLensRouter && typeof window.IKLensRouter.navigate === "function") {
    window.IKLensRouter.navigate(route, params);
  } else {
    window.dispatchEvent(new CustomEvent("navigate", { detail: { route, params } }));
  }
};

export function resolveNotificationTarget(notif = {}) {
  const type = String(notif.type || "").toLowerCase();
  const meta = notif.meta && typeof notif.meta === "object" ? notif.meta : {};

  if (notif.route && typeof notif.route === "string" && !(notif.route === "generate" && notif.targetId)) {
    return {
      route: notif.route,
      params: notif.params && typeof notif.params === "object" ? notif.params : {},
      sourceLabel: notif.sourceLabel || "Notification"
    };
  }

  if (type === "new_template" || type === "template_alert" || meta.templateId || notif.route === "generate") {
    const templateId = meta.templateId || notif.targetId || "";
    return {
      route: "generate",
      params: templateId ? { template: String(templateId) } : {},
      sourceLabel: meta.category ? `Template Alert · ${meta.category}` : "Template Alert"
    };
  }

  if (type === "submission_approved" || type === "submission_rejected" || type === "submission_update") {
    return {
      route: "profile",
      params: { focus: "submissions", submissionId: meta.submissionId || notif.targetId || "" },
      sourceLabel: "Submission Review"
    };
  }

  if (type === "collection_shared" || type === "collection_update" || meta.collectionId) {
    return {
      route: "collections",
      params: { id: String(meta.collectionId || notif.targetId || "") },
      sourceLabel: "Saved Collection"
    };
  }

  if (type === "feedback_reply" || type === "feedback_update") {
    return {
      route: "profile",
      params: { focus: "feedback" },
      sourceLabel: "Feedback Thread"
    };
  }

  if (typeof notif.url === "string" && /^https?:\/\//i.test(notif.url)) {
    return { externalUrl: notif.url, sourceLabel: notif.sourceLabel || "External Link" };
  }

  return { route: "profile", params: {}, sourceLabel: "Account" };
}

function formatRelativeTime(ts) {
  if (!ts) return "Just now";
  const diffSec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export async function openNotification(userId, notif) {
  if (!notif) return;
  if (notif.broadcast) { try { localStorage.setItem("iklens_seen_bc", JSON.stringify([...readSeen(), notif.id].slice(-100))); } catch {} notif.read = true; }
  if (userId && notif.id && !notif.read && !notif.broadcast) {
    try {
      await update(ref(database, `notifications/${userId}/${notif.id}`), {
        read: true
      });
      notif.read = true;
    } catch {}
  }

  const target = resolveNotificationTarget(notif);
  if (target.externalUrl) {
    window.open(target.externalUrl, "_blank", "noopener,noreferrer");
    return;
  }
  go(target.route, target.params);
}

export async function markAllNotificationsRead(userId) {
  if (!userId) return;
  const snap = await get(ref(database, `notifications/${userId}`));
  if (!snap.exists()) return;
  const updates = {};
  Object.entries(snap.val() || {}).forEach(([id, val]) => {
    if (val && typeof val === "object" && !val.read) {
      updates[`${id}/read`] = true;
    }
  });
  if (Object.keys(updates).length) {
    await update(ref(database, `notifications/${userId}`), updates);
  }
}

export async function renderNotificationsPanel(container, user, signal) {
  if (!container || !user) return;

  let shown = false;
  const timer = setTimeout(() => {
    if (signal?.aborted || !container.isConnected) return;
    shown = true;
    container.replaceChildren(
      ...Array.from({ length: 3 }, () => {
        const sk = document.createElement("div");
        sk.className = "notif-skeleton shimmer-card";
        sk.setAttribute("aria-hidden", "true");
        return sk;
      })
    );
  }, SKELETON_DELAY_MS);

  const cancelShimmer = () => {
    clearTimeout(timer);
    if (!shown) container.replaceChildren();
  };
  signal?.addEventListener("abort", cancelShimmer, { once: true });

  let rows = [];
  try {
    const snap = await get(ref(database, `notifications/${user.uid}`));
    if (signal?.aborted) return;
    if (snap.exists()) {
      rows = Object.entries(snap.val() || {})
        .map(([id, val]) => ({ id, ...(val && typeof val === "object" ? val : {}) }))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }
    const [all, follow] = await Promise.all([
      get(query(ref(database, "broadcasts"), orderByChild("createdAt"), limitToLast(20))),
      get(ref(database, `users/${user.uid}/profile/followedCategories`))
    ]);
    const seen = readSeen();
    all.forEach((c) => {
      const b = c.val();
      if (!b.category || follow.val()?.[b.category] !== false) rows.push({ ...b, id: c.key, broadcast: true, read: seen.includes(c.key) });
    });
    rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch {
    cancelShimmer();
    container.textContent = "Couldn't load notifications.";
    return;
  }
  cancelShimmer();

  const unreadCount = rows.filter((r) => !r.read).length;
  const badge = document.getElementById("stat-notifications");
  if (badge) badge.textContent = String(unreadCount);

  if (!rows.length) {
    const empty = document.createElement("div");
    empty.className = "notif-empty";
    empty.textContent = "No notifications yet. Template alerts and status updates will appear here with direct links.";
    container.replaceChildren(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  rows.slice(0, 20).forEach((notif) => {
    const target = resolveNotificationTarget(notif);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `notif-item ${notif.read ? "read" : "unread"}`;

    const dot = document.createElement("span");
    dot.className = "notif-dot";
    dot.setAttribute("aria-hidden", "true");

    const body = document.createElement("div");
    body.className = "notif-body";

    const top = document.createElement("div");
    top.className = "notif-top";

    const source = document.createElement("span");
    source.className = "notif-source";
    source.textContent = target.sourceLabel;

    const time = document.createElement("span");
    time.className = "notif-time";
    time.textContent = formatRelativeTime(notif.createdAt);

    top.append(source, time);

    const title = document.createElement("div");
    title.className = "notif-title";
    title.textContent = notif.title || "Update available";

    const msg = document.createElement("div");
    msg.className = "notif-msg";
    msg.textContent = notif.message || "Tap to view where this update came from.";

    body.append(top, title, msg);

    const arrow = document.createElement("span");
    arrow.className = "notif-arrow";
    arrow.textContent = "›";

    btn.append(dot, body, arrow);
    btn.addEventListener("click", async () => {
      btn.classList.remove("unread");
      btn.classList.add("read");
      await openNotification(user.uid, notif);
    }, { signal });

    frag.appendChild(btn);
  });

  container.replaceChildren(frag);
}

export default {
  title: "Notifications — IKLens",

  template: () => `
    <section class="notif-view" id="notifications-view" data-view="notifications">
      <div class="notif-head">
        <div>
          <h1 class="notif-title-main">Notifications</h1>
          <p class="notif-sub">Jump straight to the template, collection, or review behind each alert.</p>
        </div>
        <button type="button" id="notif-mark-all" class="notif-mark-btn">Mark all read</button>
      </div>
      <div id="notif-page-list" class="notif-list"></div>
    </section>
  `,

  styles: `
    .notif-view { width: 100%; max-width: 920px; margin: 0 auto; padding: 8px 0 40px; color: var(--dash-text-primary); }
    .notif-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; flex-wrap: wrap; margin-bottom: 18px; }
    .notif-title-main { font-size: clamp(1.45rem, 4vw, 2rem); font-weight: 800; letter-spacing: -0.025em; margin: 0; }
    .notif-sub { color: var(--dash-text-secondary); font-size: 0.92rem; margin: 6px 0 0; }
    .notif-mark-btn { padding: 9px 16px; border-radius: 999px; border: 1px solid rgba(0, 210, 255, 0.32); background: rgba(0, 210, 255, 0.1); color: #e6fbff; font: inherit; font-size: 0.84rem; font-weight: 700; cursor: pointer; }
    .notif-mark-btn:hover { background: rgba(0, 210, 255, 0.18); }
    .notif-list { display: flex; flex-direction: column; gap: 10px; }
    .notif-item { width: 100%; display: flex; align-items: center; gap: 12px; text-align: left; padding: 14px 16px; border-radius: 16px; border: 1px solid var(--dash-border); background: var(--dash-surface); color: var(--dash-text-primary); font: inherit; cursor: pointer; }
    .notif-item.unread { border-color: rgba(0, 210, 255, 0.38); background: rgba(0, 210, 255, 0.07); }
    .notif-dot { width: 9px; height: 9px; border-radius: 50%; background: var(--dash-cyan); flex: none; opacity: 0; }
    .notif-item.unread .notif-dot { opacity: 1; }
    .notif-body { flex: 1; min-width: 0; }
    .notif-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
    .notif-source { font-size: 0.72rem; font-weight: 700; color: var(--dash-cyan); background: rgba(0, 210, 255, 0.12); border: 1px solid rgba(0, 210, 255, 0.25); padding: 2px 8px; border-radius: 999px; }
    .notif-time { font-size: 0.76rem; color: var(--dash-text-muted); }
    .notif-title { font-weight: 700; font-size: 0.96rem; }
    .notif-msg { font-size: 0.86rem; color: var(--dash-text-secondary); margin-top: 2px; }
    .notif-arrow { color: var(--dash-text-muted); font-size: 1.25rem; }
    .notif-empty { padding: 36px 18px; text-align: center; color: var(--dash-text-secondary); border: 1px dashed var(--dash-border); border-radius: 18px; }
    .notif-skeleton { height: 82px; border-radius: 16px; }
    .shimmer-card { position: relative; overflow: hidden; border: 1px solid rgba(255, 255, 255, 0.06); background: rgba(16, 21, 33, 0.85); }
    .shimmer-card::after { content: ""; position: absolute; inset: 0; transform: translateX(-100%); background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.07), rgba(0, 210, 255, 0.06), transparent); animation: notifShimmer 1.5s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
    @keyframes notifShimmer { 100% { transform: translateX(100%); } }
  `,

  async init() {
    if (viewController) viewController.abort();
    viewController = new AbortController();
    if (unsubscribeAuth) { try { unsubscribeAuth(); } catch {} unsubscribeAuth = null; }

    const list = document.getElementById("notif-page-list");
    const markAllBtn = document.getElementById("notif-mark-all");
    if (!list) return;

    const mountForUser = (user) => {
      if (!user || viewController?.signal.aborted) {
        list.textContent = "Sign in to view your notifications.";
        return;
      }
      renderNotificationsPanel(list, user, viewController.signal);
      markAllBtn?.addEventListener("click", async () => {
        markAllBtn.disabled = true;
        try {
          await markAllNotificationsRead(user.uid);
          await renderNotificationsPanel(list, user, viewController.signal);
        } finally {
          markAllBtn.disabled = false;
        }
      }, { signal: viewController.signal });
    };

    if (auth.currentUser) {
      mountForUser(auth.currentUser);
      return;
    }

    unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (unsubscribeAuth) { try { unsubscribeAuth(); } catch {} unsubscribeAuth = null; }
      mountForUser(user);
    });
  },

  dispose() {
    if (unsubscribeAuth) { try { unsubscribeAuth(); } catch {} unsubscribeAuth = null; }
    if (viewController) { viewController.abort(); viewController = null; }
  }
};