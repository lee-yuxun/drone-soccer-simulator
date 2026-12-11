#!/bin/bash
set -e
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! command -v npm >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  printf '%s\n' '請先安裝 Node.js 22 或以上，再重新開啟。'
  exit 1
fi
if ! node -e 'Promise.all([import("three"),import("ws"),import("qrcode-generator")]).catch(()=>process.exit(1))'; then
  npm ci --no-audit --no-fund
fi
exec node scripts/local-workstation.mjs admin
