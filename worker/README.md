# Thelia drawing reader (Cloudflare Worker)

The Kitchen (test) tab can read a kitchen elevation with Claude and draw a matching plan.
The site is public and static, so the Claude API key can't live in it. This tiny Worker holds
the key and forwards only drawing-reading requests (fixed model, fixed output limit, one drawing
per request, only from the allowed site, only with the passcode).

This folder is not part of the website: nothing in the planner loads it, and it holds no secrets.

## One-time setup

1. **Claude API key.** Sign in at https://platform.claude.com (a Console account, separate from claude.ai),
   add billing, and create an API key. Set a monthly spend limit under Limits.
2. **Cloudflare account.** Free plan is enough (100,000 requests a day).
3. **Create the Worker.** In the Cloudflare dashboard: Workers & Pages → Create → Worker,
   name it `thelia-drawing-reader`, then Edit code and paste `elevation-reader.js`. Deploy.
   (Or from this folder: `npx wrangler deploy`.)
4. **Settings → Variables and secrets** on the Worker:
   - `ANTHROPIC_API_KEY` (Secret): the key from step 1
   - `PASSCODE` (Secret): a passcode for staff
   - `ALLOWED_ORIGINS` (Text): `https://ehimmelstern.github.io`
5. Copy the Worker address (`https://thelia-drawing-reader.<account>.workers.dev`) into
   `READER_URL` at the top of the "start from a drawing" section in `kitchen-test.js`
   (or paste it into Connection settings in the planner).

## Cost

Each drawing is one Claude Opus 5.5 request: roughly 5,000 to 10,000 tokens in and
3,000 to 8,000 out, so about $0.05 to $0.20 per drawing at $4 / $20 per million tokens.
