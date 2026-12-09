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
mkdir "$fixture/export" "$fixture/crash" "$fixture/compat" "$fixture/navigation"
cp tests/technical.md "$fixture/export/technical.md"
cp tests/compat-markdown.md "$fixture/compat/compat.md"
cp tests/navigation.md "$fixture/navigation/navigation.md"
python3 tests/verify-raster.py fixture "$fixture/raster"
printf '# 事故恢复验证\n\n原件留在磁盘。\n' > "$fixture/crash/original.md"
"$exe" tests/desktop-delivery.cjs "$fixture/export/technical.md" export
"$exe" tests/desktop-delivery.cjs "$fixture/compat/compat.md" compat
"$exe" tests/desktop-delivery.cjs "$fixture/navigation/navigation.md" navigation
"$exe" tests/desktop-delivery.cjs "$fixture/raster/raster.md" raster
python3 tests/verify-raster.py check 960 "$fixture/raster/结果.png" "$fixture/raster/结果.jpg"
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
