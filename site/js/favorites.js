// Favorites with a public counter (templates/<id>/favCount). The database rules make sure
// each user can only change the counter by +1/-1 together with their own favorite marker.
import { ref, get, update, increment } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { auth, database } from "./firebase-config.js";

export async function setFavorite(templateId, makeFav) {
  const user = auth.currentUser;
  if (!user) throw new Error("not-signed-in");
  const favPath = `favorites/${user.uid}/${templateId}`;
  const countPath = `templates/${templateId}/favCount`;
  const updates = { [favPath]: makeFav ? true : null };

  if (makeFav) {
    updates[countPath] = increment(1);
  } else {
    // Favorites made before counting existed have no matching +1, so only decrement a positive counter.
    let current = 0;
    try { current = (await get(ref(database, countPath))).val() || 0; } catch {}
    if (current >= 1) updates[countPath] = increment(-1);
  }

  await update(ref(database), updates);
}
