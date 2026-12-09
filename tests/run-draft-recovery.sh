#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app="$PWD/build/墨色验收.app/Contents/MacOS/Moshu"
if [[ ! -x "$app" ]]; then ./build-app.sh --smoke; fi
fixture="$(mktemp -d "$PWD/build/crash.XXXXXX")"
child=""
cleanup() {
    if [[ -n "$child" ]]; then kill "$child" 2>/dev/null || true; fi
    rm -rf "$fixture"
}
trap cleanup EXIT
printf '# 事故恢复验证\n\n原件留在磁盘。\n' > "$fixture/source.md"
MOSE_DRAFT_TEST_DIR="$fixture/drafts" MOSE_HISTORY_TEST_DIR="$fixture/history" "$app" --draft-stage "$fixture" > "$fixture/stage.log" 2>&1 &
child=$!
for i in $(seq 1 160); do
    if [[ -f "$fixture/ready" ]]; then break; fi
    if ! kill -0 "$child" 2>/dev/null; then cat "$fixture/stage.log"; exit 1; fi
    sleep .1
done
cat "$fixture/stage.log"
test -f "$fixture/ready"
kill -KILL "$child"
wait "$child" 2>/dev/null || true
child=""
MOSE_DRAFT_TEST_DIR="$fixture/drafts" MOSE_HISTORY_TEST_DIR="$fixture/history" "$app" --draft-reopen "$fixture"
