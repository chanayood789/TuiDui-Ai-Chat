# TuiDui image worker

This Worker uses Cloudflare Workers AI **FLUX.2 Klein 4B** (`@cf/black-forest-labs/flux-2-klein-4b`) for text-to-image generation and single-reference image editing. It is completely separate from the existing Gemini, Groq, and Typhoon chat routing.

## Zero-cost safeguards & quota maths

- **Verify Workers Free BEFORE deploying or enabling:** confirm in the Cloudflare dashboard (**Workers & Pages -> Plans**) that the account is on **Workers Free**, not **Workers Paid**. Workers AI includes **10,000 free neurons/day** (resetting at **00:00 UTC / 07:00 Asia/Bangkok**). On **Workers Free**, requests fail when the free allocation is exhausted rather than billing. On **Workers Paid**, usage beyond 10,000 neurons/day is billed.
- Do not add a payment method, upgrade a plan, or enable paid inference.
- **Neuron pricing (FLUX.2 Klein 4B, 512x512 tiles rounded up):**
  - Output: `26.05` neurons per 512x512 tile. Default output `768x768` = `ceil(768/512) * ceil(768/512)` = `4` tiles = **104.20 neurons**.
  - Input reference image: `5.37` neurons per 512x512 tile. Every reference image is resized to `<= 511x511` (`< 512x512`) = `1` tile = **5.37 neurons**.
  - Total per edit (`768x768` output + 1 reference): **109.57 neurons**.
- **App-side daily caps (enforced atomically in Postgres before calling the Worker, fail-closed if the counter cannot be read):**
  - **Global daily cap:** `4,000` neurons/day (**40%** of 10,000, leaving **6,000 neurons/day** headroom for other Workers AI use on the account) — up to **38** generations or **36** edits per UTC day overall.
  - **Per-user daily cap:** `600` neurons/day — up to **5** generations (`521.00` neurons) or **5** edits (`547.85` neurons) per user per UTC day.
- **Unconfigured safety:** if `IMAGE_WORKER_URL` is unset or `IMAGE_WORKER_SECRET` is missing or shorter than 32 characters, create and edit messages fall through to the normal `main` bot path without calling the Worker.

## Authentication, replay protection & input limits

- The app and Worker share a private internal secret `IMAGE_WORKER_SECRET` (at least 32 characters). This is an internal service-authentication secret, not an AI provider API key. Never commit it.
- Requests are signed with **HMAC-SHA256** over `<timestamp>.<nonce>.POST./v1/image.<rawBody>` with a **30-second** clock-skew window.
- The Worker rejects malformed/missing auth headers, wrong `Content-Type`, and oversized payloads **before** reading the full body or running inference.
- **Replay protection (zero-cost):** each request includes a random `x-tuidui-nonce`. After HMAC verification, the Worker tracks seen nonces in an in-isolate `Map` (60s TTL) and best-effort `caches.default` (when deployed on a custom domain), returning `409 replayed_request` on reuse.
  - *Known remaining gap:* without a paid/external store (Durable Objects or KV), `*.workers.dev` does not share `caches.default` across isolates, so a captured signed request replayed to a different cold isolate within the 30-second window could slip through. The 30s window, app-side DB daily caps, and Workers Free hard limit still bound quota exposure.
- **Reference image validation:** the Next.js app resizes reference photos with `sharp` (respecting EXIF orientation, preserving aspect ratio, bounding decoded pixels to 25 MP, rejecting animated GIFs and unreadable files honestly) so every reference is strictly `< 512x512`. The Worker also validates binary magic bytes (PNG/JPEG/WebP only — never relabelling GIFs or unknown bytes), checks `mimeType` consistency, parses dimensions from the image header, and rejects any reference `>= 512x512` before calling Workers AI.
- **Output validation & timeout:** both the Worker and the app detect the real output format (PNG/JPEG/WebP) from magic bytes rather than hardcoding PNG. The app enforces a **25-second** timeout so replies stay within LINE's `replyToken` window instead of falling back to LINE push quota.

## Owner setup steps (in order — not performed by this PR)

1. **Confirm Workers Free:** open Cloudflare Dashboard -> **Workers & Pages -> Plans** and confirm the account is on **Workers Free** (no paid Workers/AI billing enabled).
2. **Generate a 32+ character internal secret** (e.g. `openssl rand -hex 32`) for `IMAGE_WORKER_SECRET`.
3. **Deploy the Worker** from `cloudflare/image-worker/`:
   ```bash
   npx wrangler deploy
   npx wrangler secret put IMAGE_WORKER_SECRET
   ```
4. **Configure Vercel environment variables** (Preview first, Production only after Preview verification):
   - `IMAGE_WORKER_URL` — either the bare Worker URL (`https://<worker>.workers.dev`) or with `/v1/image`.
   - `IMAGE_WORKER_SECRET` — the exact same secret set in step 3.
5. **Verify on Preview first:** test create and edit flows on Preview, confirm R2 storage and daily quota counters work, and only then enable on Production.
