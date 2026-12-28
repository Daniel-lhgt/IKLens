// One-time welcome tips (shown once per device).
import { openModal } from "./modals.js";
const KEY = "iklens_tips_v1";

export function maybeShowTips() {
  try { if (localStorage.getItem(KEY)) return; } catch { return; }
  setTimeout(() => {
    const list = document.createElement("div");
    list.style.cssText = "display:flex;flex-direction:column;gap:12px";
    [["✍️", "Submit your own prompts", "Send a prompt for review. If approved it goes live for everyone."],
     ["📚", "Create collections", "Save your favorite prompts into lists you can organise."],
     ["🔗", "Share with friends", "Share a collection by link on any app. Friends can view it without signing up."]]
    .forEach(([icon, t, d]) => {
      const r = document.createElement("div"); r.style.cssText = "display:flex;gap:12px;align-items:flex-start";
      const i = document.createElement("div"); i.textContent = icon; i.style.cssText = "font-size:1.4rem;line-height:1.2";
      const b = document.createElement("div");
      const a = document.createElement("div"); a.textContent = t; a.style.cssText = "font-weight:700";
      const c = document.createElement("div"); c.textContent = d; c.style.cssText = "color:#94a3b8;font-size:.88rem;line-height:1.4;margin-top:2px";
      b.append(a, c); r.append(i, b); list.appendChild(r);
    });
    const done = () => { try { localStorage.setItem(KEY, "1"); } catch {} };
    openModal({
      title: "Welcome to IKLens 👋", subtitle: "A few things you can do here:", content: list, onClose: done,
      actions: [
        { label: "Maybe later" },
        { label: "Submit a prompt", primary: true, onClick: () => { done(); window.dispatchEvent(new CustomEvent("navigate", { detail: { route: "submit", params: {} } })); } }
      ]
    });
  }, 2500);
}
