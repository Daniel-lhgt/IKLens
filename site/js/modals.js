// Small accessible modal helper (bottom sheet on phones, centered card on desktop).
let current = null;

function ensureCss() {
  if (document.getElementById("iklens-modal-css")) return;
  const s = document.createElement("style");
  s.id = "iklens-modal-css";
  s.textContent = `
  .ikm-backdrop{position:fixed;inset:0;z-index:5000;display:flex;align-items:flex-end;justify-content:center;
    background:rgba(3,5,10,.72);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);animation:ikmFade .2s ease-out}
  .ikm-card{width:100%;max-width:460px;max-height:88dvh;overflow:auto;background:#0f131c;color:#f3f5f9;
    border:1px solid rgba(255,255,255,.1);border-radius:22px 22px 0 0;padding:22px 20px calc(20px + env(safe-area-inset-bottom,0px));
    box-shadow:0 -10px 40px rgba(0,0,0,.5);animation:ikmUp .28s cubic-bezier(.16,1,.3,1)}
  @media(min-width:640px){.ikm-backdrop{align-items:center;padding:20px}.ikm-card{border-radius:22px;padding:26px}}
  .ikm-title{font-size:1.2rem;font-weight:800;margin:0 0 6px;letter-spacing:-.01em}
  .ikm-sub{color:#94a3b8;font-size:.9rem;margin:0 0 16px;line-height:1.45}
  .ikm-actions{display:flex;gap:10px;margin-top:18px;flex-wrap:wrap}
  .ikm-actions button{flex:1 1 140px;font:inherit;font-weight:700;font-size:.92rem;padding:12px 16px;border-radius:12px;cursor:pointer;
    border:1px solid rgba(255,255,255,.12);background:transparent;color:#f3f5f9}
  .ikm-actions button.primary{border:0;color:#fff;background:linear-gradient(135deg,#8a2be2,#00d2ff)}
  .ikm-actions button:focus-visible,.ikm-x:focus-visible{outline:2px solid #00d2ff;outline-offset:2px}
  .ikm-x{position:absolute;top:10px;right:12px;width:34px;height:34px;border:0;border-radius:50%;background:transparent;color:#94a3b8;font-size:1.1rem;cursor:pointer}
  .ikm-card{position:relative}
  @keyframes ikmFade{from{opacity:0}to{opacity:1}}
  @keyframes ikmUp{from{transform:translateY(24px);opacity:0}to{transform:none;opacity:1}}
  @media(prefers-reduced-motion:reduce){.ikm-backdrop,.ikm-card{animation:none}}`;
  document.head.appendChild(s);
}

export function closeModal() {
  if (!current) return;
  const { backdrop, onKey, lastFocus, onClose } = current;
  document.removeEventListener("keydown", onKey);
  backdrop.remove();
  document.body.style.overflow = "";
  current = null;
  try { lastFocus && lastFocus.focus && lastFocus.focus(); } catch {}
  try { onClose && onClose(); } catch {}
}

// openModal({ title, subtitle, content: Node, actions: [{label, primary, onClick, keepOpen}], onClose })
export function openModal({ title, subtitle, content, actions = [], onClose } = {}) {
  closeModal();
  ensureCss();
  const backdrop = document.createElement("div");
  backdrop.className = "ikm-backdrop";
  const card = document.createElement("div");
  card.className = "ikm-card";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");

  const x = document.createElement("button");
  x.type = "button"; x.className = "ikm-x"; x.setAttribute("aria-label", "Close"); x.textContent = "✕";
  x.addEventListener("click", closeModal);
  card.appendChild(x);

  if (title) { const h = document.createElement("h2"); h.className = "ikm-title"; h.textContent = title; card.appendChild(h); card.setAttribute("aria-label", title); }
  if (subtitle) { const p = document.createElement("p"); p.className = "ikm-sub"; p.textContent = subtitle; card.appendChild(p); }
  if (content) card.appendChild(content);

  if (actions.length) {
    const row = document.createElement("div");
    row.className = "ikm-actions";
    actions.forEach((a) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = a.label;
      if (a.primary) b.className = "primary";
      b.addEventListener("click", async () => {
        if (a.onClick) await a.onClick();
        if (!a.keepOpen) closeModal();
      });
      row.appendChild(b);
    });
    card.appendChild(row);
  }

  backdrop.appendChild(card);
  backdrop.addEventListener("mousedown", (e) => { if (e.target === backdrop) closeModal(); });
  const onKey = (e) => {
    if (e.key === "Escape") return closeModal();
    if (e.key !== "Tab") return;
    const f = [...card.querySelectorAll("button,input,textarea,select,a[href]")].filter((n) => !n.disabled);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && (i === -1 || i === f.length - 1)) { e.preventDefault(); f[0].focus(); }
  };
  document.addEventListener("keydown", onKey);
  document.body.appendChild(backdrop);
  document.body.style.overflow = "hidden";
  current = { backdrop, onKey, lastFocus: document.activeElement, onClose };
  (card.querySelector(".ikm-actions .primary") || card.querySelector("button, input"))?.focus();
  return { close: closeModal, card };
}
