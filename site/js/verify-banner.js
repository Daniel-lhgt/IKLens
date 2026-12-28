// Gentle "verify your email" banner (never blocks the app).
import { sendEmailVerification, reload } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js";
import { auth, database } from "./firebase-config.js";

export async function initVerifyBanner(user) {
  try {
    if (!user || user.emailVerified) return;
    // Accounts created before verification existed are exempt (listed by the admin).
    let exempt = false;
    try { exempt = (await get(ref(database, `verified_exempt/${user.uid}`))).val() === true; } catch {}
    if (exempt) return;

    const bar = document.createElement("div");
    bar.setAttribute("role", "status");
    bar.style.cssText = "position:relative;z-index:90;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;padding:10px 16px;font-size:.85rem;color:#fde68a;background:rgba(251,191,36,.12);border-bottom:1px solid rgba(251,191,36,.25);text-align:center";
    const msg = document.createElement("span");
    msg.textContent = "Please verify your email (" + user.email + ") to keep submitting, saving and sharing.";
    const mk = (label) => { const b = document.createElement("button"); b.type = "button"; b.textContent = label;
      b.style.cssText = "font:inherit;font-weight:700;color:#07090e;background:#fbbf24;border:0;border-radius:999px;padding:5px 12px;cursor:pointer"; return b; };
    const resend = mk("Resend email"); const check = mk("I've verified");
    resend.addEventListener("click", async () => {
      try { await sendEmailVerification(user); msg.textContent = "Verification email sent. Check your inbox (and spam)."; resend.disabled = true; }
      catch { msg.textContent = "Please wait a minute before requesting another email."; }
    });
    check.addEventListener("click", async () => {
      try { await reload(user); await user.getIdToken(true); if (user.emailVerified) { bar.remove(); } else { msg.textContent = "Not verified yet. Open the link in the email, then tap again."; } } catch {}
    });
    bar.append(msg, resend, check);
    const header = document.getElementById("dash-header");
    (header && header.parentNode ? header.parentNode : document.body).insertBefore(bar, header ? header.nextSibling : document.body.firstChild);
  } catch (e) { console.warn("[verify-banner]", e); }
}
