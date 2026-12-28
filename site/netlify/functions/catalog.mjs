// Public template catalog, cached on the CDN so visitors don't each download it from Firebase.
export default async () => {
  const r = await fetch("https://iklens-9354a-default-rtdb.firebaseio.com/templates.json", { signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!r?.ok) return new Response('{"error":"unavailable"}', { status: 502, headers: { "Cache-Control": "no-store" } });
  return new Response(await r.text(), { headers: {
    "Content-Type": "application/json",
    "Cache-Control": "public, max-age=60",
    "Netlify-CDN-Cache-Control": "public, durable, s-maxage=120, stale-while-revalidate=600"
  } });
};
export const config = { path: "/api/catalog" };
