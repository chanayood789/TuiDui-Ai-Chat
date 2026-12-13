# TuiDui AI Chat — Handoff

Last updated: 2026-12-13

## Repository and deployment
- GitHub: https://github.com/chanayood789/TuiDui-Ai-Chat
- Branch: main
- Vercel project: tuidui-ai-chat (Hobby)
- Project ID: prj_C6I7IjvLMFthebSni20XP8GNDI3M

## Storage architecture
- Replaces application use of Vercel Blob with Cloudflare R2 S3-compatible uploads signed with AWS Signature V4.
- R2 objects remain private. App download URLs use HMAC-SHA256 and expire after 7 days.
- Incoming LINE images and files are staged temporarily in private Cloudflare R2 so they can survive serverless webhook requests. Staging is not a vault save.
- Do not create an `assets` vault record when media first arrives. Ask the user to choose เก็บเข้าคลัง or วิเคราะห์ first.
- Only เก็บเข้าคลัง creates a permanent vault record. When the user explicitly chooses or types เก็บเข้าคลัง / เก็บไว้ / บันทึก / เซฟ while media is pending, the bot must execute the save workflow itself; never tell the user to manually save or manage it in the app. วิเคราะห์ processes the staged media without adding it to the vault, then removes the temporary R2 object. Expired or replaced staged uploads are cleaned up where possible.
- Never claim a save succeeded if R2 staging or the later vault action failed. Do not volunteer the current weekday, date, or time; mention them only when asked or directly relevant.
- LINE replies must not include direct signed download URLs. Users open stored media from the app's คลัง (Vault).
- LINE replies contain no direct signed download URLs. Users open successfully saved media from the app's คลัง (Vault).
- The assistant's voice is male in every tone. Friendly/close use ครับ/นะครับ; bestie may use informal male slang but must not switch into feminine particles or mix tones in one response.
- Never invent links, video titles, view counts, or claim a URL is verified unless it was actually checked.
- Image follow-up state (`pending_images`) remains available for short-lived image analysis/reminder actions; it is not the permanent vault.
- Private download route: GET /api/files/[...path].
- The legacy @vercel/blob dependency remains in package manifests for now; application code no longer imports it. Remove later with a regenerated lockfile.

## Vercel environment variables
Set for Production and Preview: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME.
Also ensure APP_BASE_URL is the public production origin, and LINE_CHANNEL_SECRET or CRON_SECRET is set for signed URLs.
Never commit or paste secret values into chat.

## Cloudflare setup
- Bucket: tuidui-files (confirm exists in intended account/region).
- R2 API token: Object Read & Write, scoped only to this bucket.
- Keep public access disabled.

## Deploy and verify
1. Confirm all four R2 variables in Vercel Production and Preview.
2. Deploy main.
3. Send an image to the LINE bot; verify it is not in `/app` → คลัง yet, no direct URL is sent, and the bot offers เก็บเข้าคลัง / วิเคราะห์รูป. Choose each action in separate tests: save should add one vault item; analyze should not.
4. Send a PDF; verify it is not in `/app` → คลัง yet, no direct URL is sent, and the bot offers เก็บเข้าคลัง / วิเคราะห์ไฟล์. Save should add one vault item; analyze should not.
5. Confirm direct bucket access is private and modified/expired signatures are rejected.
6. Remove old BLOB_* environment variables after confirming old deployments are no longer needed.

## Validation
Run `npm test`, `npm run typecheck`, and `npm run build` in CI or a local checkout before treating the migration and automatic archive flow as production-verified. This connector session cannot run the repository build locally.
