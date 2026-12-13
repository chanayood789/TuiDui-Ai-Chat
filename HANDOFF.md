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
- LINE images and files are uploaded to private Cloudflare R2 and indexed in the PostgreSQL `assets` vault after a successful upload. Never claim a save succeeded if the R2 upload failed.
- LINE replies must not include direct signed download URLs. Users open stored media from the app's คลัง (Vault).
- After receiving an image or file, ask what to do and offer postback choices to keep it in the vault or analyze it. Do not automatically run AI analysis on received files; run analysis only after the user chooses it.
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
3. Send an image to the LINE bot; verify it appears in `/app` → คลัง, the bot sends no direct URL, and the reply offers เก็บเข้าคลัง / วิเคราะห์รูป.
4. Send a PDF; verify it is added to `/app` → คลัง, the bot sends no direct URL, and analysis runs only after selecting วิเคราะห์ไฟล์.
5. Confirm direct bucket access is private and modified/expired signatures are rejected.
6. Remove old BLOB_* environment variables after confirming old deployments are no longer needed.

## Validation
Run `npm test`, `npm run typecheck`, and `npm run build` in CI or a local checkout before treating the migration and automatic archive flow as production-verified. This connector session cannot run the repository build locally.
