# Operations, monitoring, backups, and recovery

## Health check

- `GET /api/health` performs a real read-only PostgreSQL probe.
- It reports configuration readiness for LINE, Cron, AI, search, and encrypted backups. A configured key is not a guarantee that the upstream service is reachable.
- HTTP 503 means the database probe failed. HTTP 200 with `status: "degraded"` means the database is reachable but one or more optional integrations are not configured.

## Operations dashboard API

Open `/admin/ops`, enter `MONITORING_PASSWORD` in the password field, then load the dashboard. The underlying `GET /api/admin/ops` also accepts `Authorization: Bearer $MONITORING_PASSWORD`. It returns the last 50 operational events, counts for the last hour, the latest Cron run, and integration readiness. Never put the Cron secret in a URL or browser query string.

Cron execution records contain only aggregate counts, duration, and status. They do not store LINE user IDs, message text, API keys, or tokens. Records older than 30 days are pruned. AI provider/model/search-source records continue to be emitted as structured Vercel runtime logs with scope `tuidui.ai`.

## Scheduled action retries

A scheduled YouTube lookup retries after 1, 5, 15, and 30 minutes, then stops after the fifth failed attempt and sends a failure notice. A successful lookup is saved before LINE delivery; if LINE push fails, the cached result is retried without paying for another AI/search request. This uses the existing external Cron call to `/api/cron/reminders` every minute; no Vercel Cron schedule change is required.

The authenticated app API `GET /api/app/reminders` lists active reminders and scheduled actions. Existing `POST /api/app/reminders/[id]` with action `delete` cancels one.

## Encrypted daily PostgreSQL backups

The existing one-minute reminder Cron opportunistically creates at most one backup per Bangkok calendar day. It snapshots the application tables in a consistent read-only transaction, compresses the snapshot, encrypts it with AES-256-GCM using a separately configured key, and stores it in the existing private Cloudflare R2 bucket under `tuidui/backups/`. Backups older than 14 days are pruned. The backup ledger retries a failed backup no more than four times per day, at least 15 minutes apart.

Required environment variables:

- Existing R2 settings: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`.
- New independent secret: `BACKUP_ENCRYPTION_KEY`. Generate it with `openssl rand -hex 32` and add the same value to Vercel Production environment variables. Do not reuse `CRON_SECRET`, commit it, or send it in chat.

The backup feature stays disabled until the new key and all R2 settings are present. Check `GET /api/health` for the backup readiness flag and `GET /api/admin/ops` for `backup:daily` events.

## Restore

1. Pause the external Cron job and stop application writes while restoring.
2. Retrieve the required `.tdb.enc` object from the private R2 bucket. Do not make the bucket or object public.
3. Download the restore script from the repository and install the project dependencies.
4. Set `DATABASE_URL` to the intended restore target, set the exact `BACKUP_ENCRYPTION_KEY` used when the backup was created, and explicitly confirm the destructive restore.

```bash
CONFIRM_DATABASE_RESTORE=YES \
DATABASE_URL='postgresql://...' \
BACKUP_ENCRYPTION_KEY='...' \
npm run backup:restore -- /path/to/YYYY-MM-DD.tdb.enc
```

The restore command authenticates/decrypts the file before opening a transaction, then replaces the application tables atomically. If validation or insertion fails, it rolls back. After restore, verify `/api/health`, app data, and private R2 file availability before restarting the external Cron job.

The backup includes PostgreSQL records but not the binary objects stored separately in R2. Keep R2 object backups/retention enabled as well; database recovery alone cannot recreate deleted file objects. The encryption key must be kept separately from the backup bucket. If that key is lost, the encrypted database backups cannot be decrypted.


## Cron freshness watchdog

The Operations dashboard computes the age of the most recent recorded Cron execution. It reports:

- `healthy` when the latest recorded Cron execution is no more than 180 seconds old.
- `stale` when it is older than 180 seconds, which usually means the external one-minute scheduler is delayed, stopped, or unable to complete a request.
- `unknown` before the first Cron execution or when its timestamp is invalid.

This is a dashboard-side detector, not an independent notification channel. It cannot alert while the dashboard/database is unavailable. For automatic alerts, configure an independent uptime monitor against the authenticated Cron endpoint or a dedicated heartbeat endpoint; do not expose `CRON_SECRET` in a URL. Keep the external scheduler configured to POST every minute and monitor its own delivery history as a second signal.

## PostgreSQL TLS troubleshooting

The application removes `sslmode` from the connection URL and applies the explicit `PGSSL_REJECT_UNAUTHORIZED` policy. The default is to encrypt the connection without rejecting an untrusted/self-signed certificate for compatibility with providers that use private CA chains. Set `PGSSL_REJECT_UNAUTHORIZED=true` only when the database provider's CA chain is trusted by the Node.js runtime. Do not set it to true merely as a security hardening guess: a private/self-signed CA will cause `SELF_SIGNED_CERT_IN_CHAIN` connection failures. Prefer installing/trusting the provider CA when the provider supplies one. After changing this setting, verify both `/api/health/ready` and a real authenticated application operation.

## R2 upload and restore verification

A successful database backup does not back up R2 binary objects. Maintain an independent R2 object-retention/replication policy and periodically restore a sample object into a non-production bucket. Verify its byte length and SHA-256 digest against the source before declaring the restore test successful. Never make the production bucket public to simplify backup or restore checks.
