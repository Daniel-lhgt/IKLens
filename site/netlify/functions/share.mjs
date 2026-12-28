// Share pages with link previews: /s/t/<templateId> and /s/c/<collectionId>
// Social apps don't run JavaScript, so the preview tags are written here on the server.
const DB = "https://iklens-9354a-default-rtdb.firebaseio.com";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Reads public data only; the database rules still apply (private collections are refused).
async function read(path) {
  try {
    const r = await fetch(`${DB}/${path}.json`, { signal: AbortSignal.timeout(4000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

// 1200x630 card: the whole picture, centred on a blurred copy of itself.
const card = (url) => (typeof url === "string" && url.startsWith("https://res.cloudinary.com/"))
  ? url.replace("/image/upload/", "/image/upload/c_pad,b_blurred:400,w_1200,h_630,f_jpg,q_auto/")
  : "";

export default async (req) => {
  const { origin, pathname } = new URL(req.url);
  const [, , type, id = ""] = pathname.split("/");
  const valid = /^[-\w]{1,128}$/.test(id);

  let title = "IKLens - Copy-ready AI prompts";
  let desc = "Pick a prompt, copy it, and paste it into your favorite AI image tool.";
  let image = "", target = "/", found = false;

  if (valid && type === "t") {
    const t = await read(`templates/${id}`);
    if (t) {
      found = true;
      title = `${t.name} | IKLens`;
      desc = `"${t.name}" is a ready-to-use AI image prompt on IKLens.`;
      image = card(t.image);
      target = `/dashboard.html#/generate?template=${id}`;
    }
  } else if (valid && type === "c") {
    target = `/c.html?id=${id}`;
    const c = await read(`collections/${id}`);
    if (c && c.public === true) {
      found = true;
      const ids = Object.keys(c.items || {});
      const first = ids.length ? await read(`templates/${ids[0]}`) : null;
      title = `${c.name} | IKLens collection`;
      desc = `${ids.length} AI image prompt${ids.length === 1 ? "" : "s"} collected by ${c.ownerName || "an IKLens user"}.`;
      image = card(first?.image);
    }
  }

  const img = image || `${origin}/images/og-image.jpg`;
  const self = origin + pathname;
  // Collections have their own public page, so visitors go straight there.
  const forward = type === "c" && valid ? `<script>location.replace(${JSON.stringify(target)})</script>` : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:site_name" content="IKLens">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(self)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(title)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(img)}">
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#07090e;color:#f3f5f9;font-family:system-ui,sans-serif;text-align:center}
main{width:min(92vw,460px);padding:24px 0}
img{width:100%;border-radius:18px}
h1{font-size:1.4rem;overflow-wrap:anywhere}
p{color:#94a3b8}
a{display:inline-block;margin-top:8px;padding:12px 22px;border-radius:12px;background:linear-gradient(135deg,#8a2be2,#00d2ff);color:#fff;font-weight:700;text-decoration:none}
</style>
</head>
<body>
<main>
<img src="${esc(img)}" alt="">
<h1>${esc(found ? title : "This link is not available")}</h1>
<p>${esc(found ? desc : "It may be private or removed.")}</p>
<a href="${esc(found ? target : "/")}">${found ? "Open in IKLens" : "Visit IKLens"}</a>
</main>
${forward}
</body>
</html>`;

  return new Response(html, {
    status: found ? 200 : 404,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" }
  });
};

export const config = { path: ["/s/t/:id", "/s/c/:id"] };
