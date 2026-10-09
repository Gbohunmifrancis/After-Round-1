#!/usr/bin/env bash
# Rebuilds the whole kit (about 10 minutes, most of it the 300 dpi flyers). Pass filters to re-render only some
# templates, e.g. `tools/build.sh social/feed` (the 3D logo is then reused from .build).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d node_modules ] || npm install --no-audit --no-fund
if [ $# -eq 0 ]; then
  python3 tools/logo.py          # fonts → AR1 layout + vectors → 3D render → logo/ar1-3d-*.png
else
  python3 tools/fonts.py && python3 tools/mark.py >/dev/null
  [ -f .build/ar1-mark-tight.png ] || python3 tools/logo.py
fi
python3 tools/qr.py
node tools/render.mjs "$@"
python3 tools/qr.py --check social/whatsapp-*.jpg flyers/*-300dpi.png flyers/*digital*.jpg
python3 tools/contact_sheet.py
