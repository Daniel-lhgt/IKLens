// One popup per visit: an unseen announcement first, otherwise a random new template.
import { ref, get, query, orderByChild, limitToLast } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { database } from "./firebase-config.js";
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

export async function maybeShowPopup() {
  try {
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
