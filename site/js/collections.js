// Collections: personal lists of templates that can be shared by a public link.
import { ref, get, update, push } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { auth, database } from "./firebase-config.js";

export const MAX_COLLECTIONS = 20;
export const MAX_ITEMS = 50;

const uidOrThrow = () => { const u = auth.currentUser; if (!u) throw new Error("not-signed-in"); return u; };

export function shareUrl(cid) {
  return `${location.origin}/c.html?id=${encodeURIComponent(cid)}`;
}

export async function listMyCollections() {
  const u = uidOrThrow();
  const idsSnap = await get(ref(database, `user_collections/${u.uid}`));
  if (!idsSnap.exists()) return [];
  const ids = Object.keys(idsSnap.val());
  const snaps = await Promise.all(ids.map((id) => get(ref(database, `collections/${id}`)).catch(() => null)));
  const out = [];
  snaps.forEach((s, i) => { if (s && s.exists()) out.push({ id: ids[i], ...s.val() }); });
  return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function getCollection(cid) {
  const s = await get(ref(database, `collections/${cid}`));
  return s.exists() ? { id: cid, ...s.val() } : null;
}

export async function createCollection(name, firstTemplateId) {
  const u = uidOrThrow();
  const clean = String(name || "").trim().slice(0, 60);
  if (!clean) throw new Error("Give your collection a name.");
  const id = push(ref(database, "collections")).key;
  const now = Date.now();
  const data = {
    ownerUid: u.uid,
    ownerName: (u.displayName || "IKLens user").slice(0, 80),
    name: clean, public: false, createdAt: now, updatedAt: now
  };
  if (firstTemplateId) data.items = { [firstTemplateId]: true };
  const day = Math.floor(now / 86400000);
  const used = (await get(ref(database, `collection_limits/${u.uid}`))).val();
  if (used?.day === day && used.count >= 5) throw new Error("You can create 5 collections a day.");
  await update(ref(database), { [`collections/${id}`]: data, [`user_collections/${u.uid}/${id}`]: true,
    [`collection_limits/${u.uid}`]: { day, count: used?.day === day ? used.count + 1 : 1, last: id } });
  return { id, ...data };
}

export async function addToCollection(cid, templateId) {
  await update(ref(database), { [`collections/${cid}/items/${templateId}`]: true, [`collections/${cid}/updatedAt`]: Date.now() });
}
export async function removeFromCollection(cid, templateId) {
  await update(ref(database), { [`collections/${cid}/items/${templateId}`]: null, [`collections/${cid}/updatedAt`]: Date.now() });
}
export async function setCollectionPublic(cid, isPublic) {
  await update(ref(database), { [`collections/${cid}/public`]: !!isPublic, [`collections/${cid}/updatedAt`]: Date.now() });
}
export async function renameCollection(cid, name) {
  const clean = String(name || "").trim().slice(0, 60);
  if (!clean) throw new Error("Name can't be empty.");
  await update(ref(database), { [`collections/${cid}/name`]: clean, [`collections/${cid}/updatedAt`]: Date.now() });
}
export async function deleteCollection(cid) {
  const u = uidOrThrow();
  await update(ref(database), { [`collections/${cid}`]: null, [`user_collections/${u.uid}/${cid}`]: null });
}

// Makes the collection public (if needed) and opens the share sheet / copies the link.
export async function shareCollection(c) {
  if (!c.public) await setCollectionPublic(c.id, true);
  const url = shareUrl(c.id);
  const data = { title: c.name, text: `Take a look at my "${c.name}" collection on IKLens. Fresh AI prompt ideas, ready for you to try today.`, url };
  if (navigator.share) { try { await navigator.share(data); return "shared"; } catch (e) { if (e && e.name === "AbortError") return "cancelled"; } }
  try { await navigator.clipboard.writeText(`${data.text} ${url}`); return "copied"; } catch { return "link:" + url; }
}
