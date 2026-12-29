// One popup per visit: an unseen announcement first, otherwise a random new template.
import { ref, get, query, orderByChild, limitToLast } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { auth, database } from "./firebase-config.js";
import { openModal } from "./modals.js";

const WEEK = 7 * 86400000;
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } };
const mark = (k, id) => { try { localStorage.setItem(k, JSON.stringify([...read(k), id].slice(-100))); } catch {} };

function body(src, alt) {
  const img = document.createElement("img");
  if (String(src).startsWith("https://res.cloudinary.com/")) img.src = src.replace("/upload/", "/upload/f_auto,q_auto,w_900/");
  else img.hidden = true;
  img.alt = alt;
  img.style.cssText = "display:block;width:100%;max-height:48dvh;object-fit:contain;border-radius:14px";
  return img;
}

async function latest(path, n) {
  const snap = await get(query(ref(database, path), orderByChild("createdAt"), limitToLast(n)));
  const out = [];
  snap.forEach((c) => { out.push({ id: c.key, ...c.val() }); });
  return out.reverse();
}

// WhatsApp invite: first visit on this device, or back after 30+ days away.
const CHANNEL = "https://whatsapp.com/channel/0029VbENTmP4CrfZI3SejV24";
function inviteToChannel() {
  const uid = auth.currentUser?.uid;
  if (!uid) return false;
  const key = `iklens_wa_${uid}`;
  let rec = null;
  try { rec = JSON.parse(localStorage.getItem(key)); } catch {}
  const save = (joined) => { try { localStorage.setItem(key, JSON.stringify({ seen: Date.now(), joined })); } catch {} };
  if (rec && (rec.joined || Date.now() - rec.seen < 30 * 86400000)) { save(rec.joined); return false; }

  const show = () => {
    // Wait for the welcome tips (or any other popup) to close first.
    if (!localStorage.getItem("iklens_tips_v1") || document.querySelector(".ikm-backdrop")) return setTimeout(show, 1000);
    save(false);
    const text = document.createElement("p");
    text.textContent = "Get new templates, tips and updates on our WhatsApp channel.";
    openModal({ title: "Join the IKLens community 💬", subtitle: "IKLens - AI Creative Studio", content: text, actions: [
      { label: "Maybe later" },
      { label: "Join on WhatsApp", primary: true, onClick: () => { save(true); window.open(CHANNEL, "_blank", "noopener"); } }
    ] });
  };
  setTimeout(show, 1000);
  return true;
}

export async function maybeShowPopup() {
  try {
    if (!sessionStorage.getItem("iklens_popup") && inviteToChannel()) {
      sessionStorage.setItem("iklens_popup", "1");
      return;
    }
    // Leave the first visit to the welcome tips.
    if (!localStorage.getItem("iklens_tips_v1") || sessionStorage.getItem("iklens_popup")) return;

    const seenA = read("iklens_seen_ann");
    const a = (await latest("announcements", 5).catch(() => []))
      .find((x) => !seenA.includes(x.id) && (!x.expiresAt || x.expiresAt > Date.now()));
    if (a) {
      sessionStorage.setItem("iklens_popup", "1");
      openModal({ title: a.title, subtitle: a.message, content: body(a.image, a.title),
        onClose: () => mark("iklens_seen_ann", a.id), actions: [{ label: "Got it", primary: true }] });
      return;
    }

    const seenT = read("iklens_seen_tpl");
    const fresh = (await latest("templates", 20))
      .filter((t) => t.createdAt > Date.now() - WEEK && !seenT.includes(t.id));
    if (!fresh.length) return;
    const t = fresh[Math.floor(Math.random() * fresh.length)];
    sessionStorage.setItem("iklens_popup", "1");
    mark("iklens_seen_tpl", t.id);
    openModal({ title: "New template", subtitle: t.name, content: body(t.image, t.name), actions: [
      { label: "Not now" },
      { label: "View template", primary: true, onClick: () => window.dispatchEvent(
        new CustomEvent("navigate", { detail: { route: "generate", params: { template: t.id } } })) }
    ] });
  } catch (e) { console.warn("[popups]", e); }
}
