// Forward online requests to the buildcar-online Worker (bound as ONLINE in the Pages project).
export function onRequest({ request, env }) {
  if (!env.ONLINE) return new Response(JSON.stringify({ error: 'Online play is not set up' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  return env.ONLINE.fetch(request);
}
