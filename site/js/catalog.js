import { ref, get } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { database } from "./firebase-config.js";

let cache = null, at = 0;
const wrap = (v) => ({ exists: () => !!v, val: () => v });

export async function getCatalog() {
  if (cache && Date.now() - at < 60000) return cache;
  try {
    const r = await fetch("/api/catalog");
    if (!r.ok) throw new Error("catalog");
    cache = wrap(await r.json());
  } catch {
    cache = await get(ref(database, "templates"));
  }
  at = Date.now();
  return cache;
}
