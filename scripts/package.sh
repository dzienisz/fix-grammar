#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VERSION="$(node -p "require('./manifest.json').version")"
OUT_DIR="$ROOT/dist"
OUT_ZIP="$OUT_DIR/fix-grammar-${VERSION}.zip"

mkdir -p "$OUT_DIR"
rm -f "$OUT_ZIP"

FILES=(
  manifest.json
  background.js
  providers.js
  content.js
  content.css
  popup.html
  popup.css
  popup.js
  icons/icon16.png
  icons/icon48.png
  icons/icon128.png
)

for f in "${FILES[@]}"; do
  if [[ ! -f "$f" ]]; then
    echo "Missing required file: $f" >&2
    exit 1
  fi
done

zip -q -r "$OUT_ZIP" "${FILES[@]}"

echo "Packaged $OUT_ZIP:"
unzip -l "$OUT_ZIP"
