// Admin: publish and remove popup announcements.
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js";
import { ref, get, push, set, remove } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { auth, database } from "../js/firebase-config.js";
import { openModal } from "../js/modals.js";

async function upload(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw new Error("Use a JPG, PNG or WEBP up to 5 MB.");
  const res = await fetch("/.netlify/functions/cloudinary-sign", { method: "POST",
    headers: { Authorization: `Bearer ${await auth.currentUser.getIdToken()}` } });
  if (!res.ok) throw new Error("Secure upload isn't available.");
  const s = await res.json();
  const fd = new FormData();
  fd.append("file", file); fd.append("api_key", s.apiKey);
  ["timestamp", "signature", "folder", "allowed_formats", "transformation"].forEach((k) => fd.append(k, s[k]));
  const up = await fetch(`https://api.cloudinary.com/v1_1/${s.cloudName}/image/upload`, { method: "POST", body: fd });
  const data = await up.json();
  if (!up.ok) throw new Error("Image upload failed.");
  return data.secure_url;
}

function field(tag, label, props = {}) {
  const wrap = document.createElement("label");
  wrap.style.cssText = "display:flex;flex-direction:column;gap:4px;font-size:.85rem;margin-bottom:10px";
  const input = Object.assign(document.createElement(tag), props);
  input.style.cssText = "font:inherit;padding:10px;border-radius:10px;background:#161c28;color:#f3f5f9;border:1px solid #334";
  wrap.append(label, input);
  return [wrap, input];
}

async function open() {
  const box = document.createElement("div");
  const [w1, title] = field("input", "Title", { maxLength: 100 });
  const [w2, message] = field("textarea", "Message", { maxLength: 500, rows: 3 });
  const [w3, file] = field("input", "Image", { type: "file", accept: "image/jpeg,image/png,image/webp" });
  const [w4, end] = field("input", "End date (optional)", { type: "date" });
  const status = document.createElement("p"); status.setAttribute("role", "status");
  const list = document.createElement("div");
  box.append(w1, w2, w3, w4, status, list);

  openModal({ title: "Popup announcement", content: box, actions: [
    { label: "Close" },
    { label: "Publish", primary: true, keepOpen: true, onClick: async () => {
      if (status.dataset.busy) return;
      const t = title.value.trim(), m = message.value.trim(), f = file.files[0];
      const expiresAt = end.value ? new Date(`${end.value}T23:59:59`).getTime() : null;
      if (!t || !m || !f) { status.textContent = "Add a title, message and image."; return; }
      if (expiresAt && expiresAt < Date.now()) { status.textContent = "End date is in the past."; return; }
      status.dataset.busy = "1"; status.textContent = "Publishing…";
      try {
        const image = await upload(f);
        await set(push(ref(database, "announcements")), { title: t, message: m, image, createdAt: Date.now(), expiresAt });
        status.textContent = "Published.";
        title.value = message.value = file.value = end.value = "";
        await paint();
      } catch (e) { status.textContent = e.message || "Couldn't publish."; }
      delete status.dataset.busy;
    } }
  ] });

  async function paint() {
    const snap = await get(ref(database, "announcements"));
    list.replaceChildren();
    snap.forEach((c) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = `Delete “${c.val().title}”`;
      b.addEventListener("click", async () => {
        if (!confirm(b.textContent + "?")) return;
        try { await remove(c.ref); await paint(); } catch { status.textContent = "Couldn't delete."; }
      });
      list.prepend(b);
    });
  }
  paint().catch(() => { status.textContent = "Couldn't load announcements."; });
}

onAuthStateChanged(auth, async (user) => {
  if (!user || (await get(ref(database, `admins/${user.uid}`))).val() !== true) return;
  const b = document.createElement("button");
  b.type = "button"; b.textContent = "📣 Popup announcement";
  b.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:100;border:0;border-radius:999px;padding:12px 18px;font:inherit;font-weight:700;color:#fff;background:linear-gradient(135deg,#8a2be2,#00d2ff);cursor:pointer";
  b.addEventListener("click", open);
  document.body.appendChild(b);
});
