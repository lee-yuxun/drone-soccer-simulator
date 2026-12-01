#!/bin/bash
set -e

cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  printf '%s\n' '請先安裝 Node.js LTS，再重新開啟本程式。' 'https://nodejs.org/en/download'
  exit 1
fi

if ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 20 || (major === 20 && minor >= 11) ? 0 : 1)'; then
  printf '%s\n' '請更新到 Node.js LTS，再重新開啟本程式。' 'https://nodejs.org/en/download'
  exit 1
fi

if ! node -e 'Promise.all([import("three"), import("ws"), import("qrcode-generator")]).catch(() => process.exit(1))'; then
  printf '%s\n' '正在安裝房主程式所需的套件。'
  npm ci
fi

printf '%s\n' '啟動區網房主。比賽期間請保持此視窗開啟。'
exec npm run lan
