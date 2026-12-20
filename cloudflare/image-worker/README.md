# TuiDui image worker

This Worker uses Cloudflare Workers AI **FLUX.2 Klein 4B** for text-to-image generation and single-reference image editing. It is deliberately separate from the existing Gemini, Groq, and Typhoon chat routing.

## Safety and cost constraints

- Do not deploy until the Cloudflare account is confirmed to be on the **Workers Free** plan. Workers AI has a daily free allocation; on Workers Free, requests fail when the account limit is reached. On Workers Paid, usage beyond the free allocation can be billed.
- Do not add a payment method, upgrade a plan, or enable paid inference to make this work.
- The Worker rejects unsigned requests and accepts HMAC-SHA256 signatures with a 60-second clock window.
- The app and Worker need the same private value named `IMAGE_WORKER_SECRET` (at least 32 characters). This is an internal service-authentication secret, not an AI/model API key. Never commit it.
- The Worker has strict request and prompt size limits and never logs prompt contents or image data.
- The FLUX.2 Klein model accepts up to four reference images, each smaller than 512x512. This first bridge accepts one reference image; callers must supply a correctly sized image. Image resizing is not silently attempted.

## Deployment (not performed by this change)

1. Confirm the account remains on Workers Free and review the current Workers AI allocation/pricing.
2. From this directory, deploy with Wrangler and bind the built-in AI binding:
   `npx wrangler deploy`
3. Set the private Worker secret using `npx wrangler secret put IMAGE_WORKER_SECRET`.
4. Configure the same secret and the Worker URL in the Vercel project environment before enabling the app integration.
5. Do not run a live inference test until the free-plan status and daily quota are confirmed.

The source is intentionally not deployed by the PR. No AI inference or billing-changing operation is performed by this repository change.
