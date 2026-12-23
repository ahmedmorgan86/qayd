// A keepwarm that cannot be skipped.
//
// The GitHub Actions workflow that used to do this ran three or four times a day instead of the 108
// its cron asked for (see docs/lessons/2026-12-23-a-cron-is-not-a-keepwarm.md), and the free Render
// instance slept between them. A Cloudflare Worker cron fires on the minute it is given.
//
// It reads /api/health and nothing else: no writes, no auth, no secret in the worker. The answer is
// logged so the Worker's own history is the evidence that the pings happened, which is the thing the
// GitHub run list could not be trusted for.
const TARGET = 'https://qayd-w27m.onrender.com/api/health';

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(ping('cron'));
  },
  // A plain GET so the worker can be opened in a browser to prove it is deployed and awake.
  async fetch(request, env, ctx) {
    const out = await ping('manual');
    return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json' } });
  },
};

async function ping(how) {
  const started = Date.now();
  try {
    const res = await fetch(`${TARGET}?warm=${Date.now()}`, {
      headers: { 'user-agent': 'qayd-keepwarm/1' },
      // A cold free instance takes about a minute to answer; the worker waits for it rather than
      // giving up and reporting a failure that is really just a cold start.
      signal: AbortSignal.timeout(75000),
    });
    const body = await res.text();
    let ok = false;
    try { ok = JSON.parse(body).ok === true; } catch { ok = false; }
    const out = { how, at: new Date().toISOString(), status: res.status, ok, ms: Date.now() - started };
    console.log(JSON.stringify(out));
    return out;
  } catch (error) {
    const out = { how, at: new Date().toISOString(), status: 0, ok: false, ms: Date.now() - started, error: String(error && error.message || error) };
    console.log(JSON.stringify(out));
    return out;
  }
}
