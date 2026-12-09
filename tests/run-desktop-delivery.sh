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
node --test tests/theme-css.mjs
node --test tests/search-engine.cjs
node --test tests/attachments.cjs
mkdir "$fixture/attachments"
printf '# 本地图片\n\n现有正文。\n' > "$fixture/attachments/原稿.md"
magick -size 24x24 xc:'#456e59' "$fixture/attachments/截图.png"
"$exe" tests/desktop-attachments.cjs "$fixture/attachments/原稿.md"
mkdir -p "$fixture/search/手册"
printf '\357\273\277# 发布笔记\r\n\r\n原始版本。\r\n' > "$fixture/search/发布笔记.md"
printf '# 嵌套笔记\n\n😀 深层命中\n' > "$fixture/search/手册/源笔记.md"
"$exe" tests/desktop-search-history.cjs "$fixture/search/发布笔记.md"
mkdir "$fixture/theme"
cp tests/technical.md tests/appearance.css "$fixture/theme/"
"$exe" tests/desktop-delivery.cjs "$fixture/theme/technical.md" theme
"$exe" tests/desktop-delivery.cjs "$fixture/theme/technical.md" theme-reopen
if command -v pandoc >/dev/null 2>&1; then
    mkdir -p "$fixture/conversion/imports"
    cp tests/technical.md "$fixture/conversion/原笔记.md"
    pandoc --sandbox --from=html --to=docx tests/conversion.html --output="$fixture/conversion/需要迁移.docx"
    pandoc --sandbox --from=html --to=odt tests/conversion.html --output="$fixture/conversion/另一个旧稿.odt"
    printf 'invalid epub' > "$fixture/conversion/无效.epub"
    node --test tests/conversion.cjs
    "$exe" tests/desktop-conversion.cjs "$fixture/conversion/原笔记.md"
else
    echo 'SKIP optional document conversion: Pandoc is not installed'
fi
