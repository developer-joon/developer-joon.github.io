#!/usr/bin/env bash
# browser-extension/local-llm/ 을 사이트에서 내려받을 수 있는 zip으로 묶는다.
# 결과: downloads/breadlab-local-llm-extension.zip (Jekyll이 정적 파일로 그대로 배포)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/browser-extension/local-llm"
OUT_DIR="$ROOT/downloads"
OUT="$OUT_DIR/breadlab-local-llm-extension.zip"

mkdir -p "$OUT_DIR"
rm -f "$OUT"
# 압축을 풀면 local-llm/ 폴더 하나가 나오도록 상위 폴더에서 묶는다.
cd "$ROOT/browser-extension"
zip -r -X -q "$OUT" local-llm -x '*/.DS_Store'
echo "wrote $OUT ($(wc -c < "$OUT" | tr -d ' ') bytes)"
