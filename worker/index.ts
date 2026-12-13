/**
 * Cloudflare Worker for passportmapped.com.
 *
 * Static files (dist/) are served by Workers Static Assets; this script only
 * runs for /api/* (see run_worker_first in wrangler.jsonc). It is the
 * Cloudflare equivalent of server/analytics-server.mjs, storing events in D1
 * instead of JSONL files.
 *
 *   POST /api/events   record one analytics event (always 204)
 *   GET  /api/stats    current-month aggregates; needs
 *                      `Authorization: Bearer <STATS_TOKEN>` or ?token=…
 *                      (set with `npx wrangler secret put STATS_TOKEN`)
 */
interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  STATS_TOKEN?: string;
}

const MAX_BODY = 16384;
const str = (v: unknown, max = 512): string | null =>
  typeof v === 'string' ? v.slice(0, max) : null;

async function record(req: Request, body: string, env: Env): Promise<void> {
  if (body.length > MAX_BODY) return;
  let p: Record<string, unknown> = {};
  try { p = JSON.parse(body); } catch { return; }
  const event = str(p.event, 64);
  if (!event) return;
  const cf = (req as Request & { cf?: IncomingRequestCfProperties }).cf;
  await env.DB.prepare(
    `INSERT INTO events (ts, client_ts, ip, country, city, ua, event, props, session, path, referrer)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    new Date().toISOString(),
    str(p.ts, 40),
    req.headers.get('cf-connecting-ip'),
    req.headers.get('cf-ipcountry'),
    str(cf?.city, 120),
    str(req.headers.get('user-agent')),
    event,
    p.props && typeof p.props === 'object' ? JSON.stringify(p.props).slice(0, 4096) : null,
    str(p.session, 64),
    str(p.path, 512),
    str(p.referrer, 1024),
  ).run();
}

async function stats(env: Env): Promise<Response> {
  const month = new Date().toISOString().slice(0, 7);
  const since = `${month}-01`;
  const one = (sql: string) => env.DB.prepare(sql).bind(since).first<Record<string, number>>();
  const top = async (sql: string) => {
    const { results } = await env.DB.prepare(sql).bind(since).all<{ k: string; n: number }>();
    return Object.fromEntries(results.map((r) => [r.k, r.n]));
  };
  const totals = await one(
    `SELECT COUNT(*) AS events,
            SUM(event = 'pageview') AS pageviews,
            COUNT(DISTINCT session) AS uniqueSessions,
            COUNT(DISTINCT ip) AS uniqueIps
       FROM events WHERE ts >= ?`,
  );
  const byProp = (event: string, key: string) =>
    top(`SELECT json_extract(props, '$.${key}') AS k, COUNT(*) AS n FROM events
          WHERE ts >= ? AND event = '${event}' AND k IS NOT NULL
          GROUP BY k ORDER BY n DESC LIMIT 25`);
  const body = {
    month,
    ...totals,
    countriesClicked: await byProp('select_country', 'entity'),
    documentsViewed: await byProp('select_document', 'doc'),
    visitorIpCountries: await top(
      `SELECT country AS k, COUNT(*) AS n FROM events WHERE ts >= ? AND country IS NOT NULL
        GROUP BY k ORDER BY n DESC LIMIT 25`,
    ),
    views: await byProp('toggle_view', 'view'),
  };
  return Response.json(body, { headers: { 'cache-control': 'no-store' } });
}

function authorized(req: Request, env: Env): boolean {
  if (!env.STATS_TOKEN) return false;
  const url = new URL(req.url);
  const given =
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? url.searchParams.get('token');
  return given === env.STATS_TOKEN;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname === '/api/events' && req.method === 'POST') {
      const body = await req.text();
      ctx.waitUntil(record(req, body, env).catch((e) => console.error('event log failed:', e)));
      return new Response(null, { status: 204 });
    }
    if (pathname === '/api/stats' && req.method === 'GET') {
      if (!authorized(req, env)) return new Response('Unauthorized', { status: 401 });
      return stats(env);
    }
    if (pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
