#!/usr/bin/env bash
# Build the three synthetic demo publishers into publishers/<name>/dist and validate them.
# State and county are built from PDF (rendered from their Markdown); the city from Markdown.
# Pass 1 builds all three with cross-rulebook references left "declared"; pass 2 rebuilds
# with every peer bundle present, so those references are checked and become "resolved".
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="$ROOT/publisher/.venv/bin/python"
RT="$ROOT/publisher/.venv/bin/ruletrail"
cd "$ROOT/publishers"
"$PY" "$ROOT/scripts/render_demo_pdf.py" state/source.md state/source.pdf
"$PY" "$ROOT/scripts/render_demo_pdf.py" county/source.md county/source.pdf
build() { # name input pass_flag
  "$RT" build "$1/$2" --config "$1/publisher.yaml" --output "$1/dist" --force $3
}
for pass in 1 2; do
  flag=$([ "$pass" = 1 ] && echo "--allow-missing-peers" || echo "")
  echo "== pass $pass"
  build state source.pdf "$flag"
  build county source.pdf "$flag"
  build city source.md "$flag"
done
for name in state county city; do
  echo "== validate $name"
  "$RT" validate "$name/dist"
done
