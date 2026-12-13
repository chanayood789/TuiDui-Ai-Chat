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
- LINE images and files must be archived to R2 and inserted into the PostgreSQL `assets` vault automatically during webhook handling; never tell the user a file was saved if the R2 upload failed.
- Image follow-up state (`pending_images`) is only for short-lived analyze/reminder actions; it is not the vault. The permanent vault record must exist immediately after successful R2 upload.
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
3. Send an image to the LINE bot; verify it appears in `/app` → คลัง immediately without pressing a save button. Open its signed link.
4. Send a PDF; verify it is added to `/app` → คลัง and its signed link opens.
5. Confirm direct bucket access is private and modified/expired signatures are rejected.
6. Remove old BLOB_* environment variables after confirming old deployments are no longer needed.

## Validation
Run `npm test`, `npm run typecheck`, and `npm run build` in CI or a local checkout before treating the migration and automatic archive flow as production-verified. This connector session cannot run the repository build locally.
