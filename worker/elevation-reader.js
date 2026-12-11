// Thelia drawing reader: a small Cloudflare Worker that passes the Kitchen (test) planner's
// "Start from a drawing" requests to the Claude API, so the API key never sits in the public site.
//
// Secrets / settings (set in the Cloudflare dashboard or with `wrangler secret put`):
//   ANTHROPIC_API_KEY  the Claude API key (secret)
//   PASSCODE           shared passcode staff type into the planner (secret, optional but recommended)
//   ALLOWED_ORIGINS    comma-separated sites allowed to call it, e.g. https://ehimmelstern.github.io
//
// It only forwards drawing-reading requests: the model and output limit are fixed here,
// and anything else in the request is dropped.

const MODEL = 'claude-opus-5-5';
const MAX_TOKENS = 16000;
const MAX_BYTES = 32 * 1024 * 1024;

function cors(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin);
  return {
    ok,
    headers: ok ? {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, x-thelia-passcode',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    } : { Vary: 'Origin' },
  };
}
const json = (status, body, headers) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const fail = (status, message, headers) => json(status, { error: { message } }, headers);

export default {
  async fetch(request, env) {
    const c = cors(request.headers.get('Origin') || '', env);
    if (request.method === 'OPTIONS') return new Response(null, { status: c.ok ? 204 : 403, headers: c.headers });
    if (!c.ok) return fail(403, 'This site is not allowed to use the drawing reader.', c.headers);
    if (request.method !== 'POST') return fail(405, 'Use POST.', c.headers);
    if (env.PASSCODE && request.headers.get('x-thelia-passcode') !== env.PASSCODE) return fail(401, 'Wrong passcode.', c.headers);
    if (+(request.headers.get('content-length') || 0) > MAX_BYTES) return fail(413, 'The file is too large.', c.headers);

    let body;
    try { body = await request.json(); } catch (e) { return fail(400, 'The request was not valid JSON.', c.headers); }
    if (!Array.isArray(body.messages) || body.messages.length !== 1) return fail(400, 'Send one drawing per request.', c.headers);

    const upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': '2026-10-21',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system: typeof body.system === 'string' ? body.system : undefined,
        output_config: body.output_config,
        messages: body.messages,
      }),
    });
    return new Response(upstream.body, { status: upstream.status, headers: { 'content-type': 'application/json', ...c.headers } });
  },
};
