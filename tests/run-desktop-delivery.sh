#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
./build-web.sh
node package-windows.mjs --stage
exe="$(node -p 'require("electron")')"
fixture="$(mktemp -d "$PWD/build/electron-delivery.XXXXXX")"
child=""
cleanup() {
    if [[ -n "$child" ]]; then kill "$child" 2>/dev/null || true; fi
    rm -rf "$fixture"
}
trap cleanup EXIT
mkdir "$fixture/export" "$fixture/crash"
cp tests/technical.md "$fixture/export/technical.md"
printf '# 事故恢复验证\n\n原件留在磁盘。\n' > "$fixture/crash/original.md"
"$exe" tests/desktop-delivery.cjs "$fixture/export/technical.md" export
"$exe" tests/desktop-delivery.cjs "$fixture/crash/original.md" stage > "$fixture/stage.log" 2>&1 &
child=$!
for i in $(seq 1 160); do
    if [[ -f "$fixture/crash/ready" ]]; then break; fi
    if ! kill -0 "$child" 2>/dev/null; then cat "$fixture/stage.log"; exit 1; fi
    sleep .1
done
cat "$fixture/stage.log"
test -f "$fixture/crash/ready"
kill -KILL "$child"
wait "$child" 2>/dev/null || true
child=""
"$exe" tests/desktop-delivery.cjs "$fixture/crash/original.md" reopen
