// Signs Cloudinary uploads for signed-in IKLens users only.
// Needs these Netlify environment variables:  CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET
// (optional: CLOUDINARY_CLOUD_NAME, FIREBASE_API_KEY)
const crypto = require("crypto");

const FIREBASE_API_KEY = process.env.FIREBASE_API_KEY || "AIzaSyALa_PGUuqqo6dndDrsq5wTkkvuPjjggok";
const CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME || "ejuli8vw";
const FOLDER = "iklens-submissions";

// Best-effort throttle per account (resets when the function instance recycles).
const hits = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_HITS = 15;

const reply = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body)
});

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return reply(405, { error: "POST only" });

  const secret = process.env.CLOUDINARY_API_SECRET;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  if (!secret || !apiKey) return reply(503, { error: "not-configured" });

  const header = event.headers.authorization || event.headers.Authorization || "";
  const idToken = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!idToken) return reply(401, { error: "Sign in required" });

  let uid, verified = false;
  try {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_API_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken })
    });
    if (!res.ok) return reply(401, { error: "Invalid session" });
    const data = await res.json();
    uid = data.users && data.users[0] && data.users[0].localId;
    verified = data.users?.[0]?.emailVerified === true;
  } catch {
    return reply(502, { error: "Could not verify your session" });
  }
  if (!uid) return reply(401, { error: "Invalid session" });

  const now = Date.now();
  try {
    const read = async (path) => {
      const r = await fetch(`https://iklens-9354a-default-rtdb.firebaseio.com/${path}.json?auth=${idToken}`);
      if (!r.ok) throw new Error("read failed");
      return r.json();
    };
    if ((await read(`admins/${uid}`)) !== true) {
      if (!verified && (await read(`verified_exempt/${uid}`)) !== true) return reply(403, { error: "Verify your email before uploading." });
      const [used, plan] = await Promise.all([read(`submission_limits/${uid}`), read(`entitlements/${uid}/plan`)]);
      if (used && used.day === Math.floor(now / 86400000) && used.count >= (plan === "pro" ? 10 : 5)) return reply(429, { error: "Daily submission limit reached." });
    }
  } catch {
    return reply(502, { error: "Could not check your account." });
  }
  const recent = (hits.get(uid) || []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_HITS) return reply(429, { error: "Too many uploads. Try again in a few minutes." });
  recent.push(now);
  hits.set(uid, recent);

  const params = {
    allowed_formats: "jpg,png,webp",
    folder: FOLDER,
    timestamp: Math.floor(now / 1000),
    transformation: "c_limit,h_1600,w_1600"
  };
  const toSign = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");
  const signature = crypto.createHash("sha1").update(toSign + secret).digest("hex");

  return reply(200, { cloudName: CLOUD_NAME, apiKey, signature, ...params });
};
