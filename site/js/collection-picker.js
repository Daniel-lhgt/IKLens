// "Save to collection" popup used from the template page.
import { listMyCollections, createCollection, addToCollection, removeFromCollection, MAX_COLLECTIONS, MAX_ITEMS } from "./collections.js";
import { openModal } from "./modals.js";

export async function openCollectionPicker(templateId, onToast = () => {}) {
  const box = document.createElement("div");
  const list = document.createElement("div");
  list.style.cssText = "display:flex;flex-direction:column;gap:8px;max-height:40dvh;overflow:auto;margin-bottom:12px";
  list.textContent = "Loading…";
  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:8px";
  const input = document.createElement("input");
  input.placeholder = "New collection name"; input.maxLength = 60; input.setAttribute("aria-label", "New collection name");
  input.style.cssText = "flex:1;min-width:0;background:#161c28;border:1px solid rgba(255,255,255,.12);border-radius:12px;color:#f3f5f9;font:inherit;padding:11px 12px";
  const add = document.createElement("button");
  add.type = "button"; add.textContent = "Create";
  add.style.cssText = "border:0;border-radius:12px;padding:0 16px;font:inherit;font-weight:700;color:#fff;background:linear-gradient(135deg,#8a2be2,#00d2ff);cursor:pointer";
  row.append(input, add);
  box.append(list, row);

  let cols = [];
  function paint() {
    list.replaceChildren();
    if (!cols.length) { const p = document.createElement("div"); p.textContent = "No collections yet. Create your first one below."; p.style.cssText = "color:#94a3b8;font-size:.9rem"; list.appendChild(p); return; }
    cols.forEach((c) => {
      const has = !!(c.items && c.items[templateId]);
      const b = document.createElement("button");
      b.type = "button";
      b.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;text-align:left;font:inherit;color:#f3f5f9;background:#161c28;border:1px solid " + (has ? "rgba(0,210,255,.5)" : "rgba(255,255,255,.1)") + ";border-radius:12px;padding:12px 14px;cursor:pointer";
      const n = document.createElement("span"); n.textContent = c.name; n.style.cssText = "font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
      const s = document.createElement("span"); s.textContent = has ? "Saved ✓" : "Add"; s.style.cssText = "font-size:.8rem;color:" + (has ? "#00d2ff" : "#94a3b8") + ";flex:none";
      b.append(n, s);
      b.addEventListener("click", async () => {
        try {
          if (has) { await removeFromCollection(c.id, templateId); delete c.items[templateId]; onToast("Removed from " + c.name); }
          else {
            if (Object.keys(c.items || {}).length >= MAX_ITEMS) { onToast(`A collection holds up to ${MAX_ITEMS} prompts.`); return; }
            await addToCollection(c.id, templateId); c.items = { ...(c.items || {}), [templateId]: true }; onToast("Saved to " + c.name);
          }
          paint();
        } catch { onToast("Couldn't update that collection."); }
      });
      list.appendChild(b);
    });
  }

  add.addEventListener("click", async () => {
    if (cols.length >= MAX_COLLECTIONS) { onToast(`You can have up to ${MAX_COLLECTIONS} collections.`); return; }
    try {
      add.disabled = true;
      const c = await createCollection(input.value, templateId);
      cols.unshift(c); input.value = ""; onToast("Saved to " + c.name); paint();
    } catch (e) { onToast(e && e.message ? e.message : "Couldn't create the collection."); }
    finally { add.disabled = false; }
  });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") add.click(); });

  openModal({ title: "Save to collection", subtitle: "Group prompts and share them with a link.", content: box,
    actions: [{ label: "Done", primary: true }] });
  try { cols = await listMyCollections(); } catch { list.textContent = "Couldn't load your collections."; return; }
  paint();
}
