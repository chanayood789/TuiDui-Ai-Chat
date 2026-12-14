#!/usr/bin/env bash
set -euo pipefail

BASE_URL="https://tuidui-ai-chat.vercel.app"

echo "Checking production homepage..."
curl --fail --silent --show-error --location --max-time 25 "$BASE_URL/" -o /dev/null

echo "Checking production health endpoint..."
health="$(curl --fail --silent --show-error --location --max-time 25 "$BASE_URL/api/health")"
node -e 'const data = JSON.parse(process.argv[1]); if (data.ok !== true || data.service !== "tuidui") { console.error("Unexpected health response:", data); process.exit(1); }' "$health"

echo "Watchdog checks passed."
