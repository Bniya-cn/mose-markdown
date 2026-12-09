#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
./build-web.sh
app="build/墨色.app"
sources=(src/main.swift src/Moshu.swift src/Workspace.swift src/Export.swift src/Import.swift src/Conversion.swift src/Drafts.swift src/History.swift src/Attachments.swift)
flags=()
if [[ "${1:-}" == "--smoke" ]]; then
    app="build/墨色验收.app"
    sources+=(tests/Smoke.swift)
    flags+=(-D SMOKE_TEST)
fi
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/Web" build/Moshu.iconset
cp src/Info.plist "$app/Contents/Info.plist"
if [[ "${1:-}" == "--smoke" ]]; then
    /usr/libexec/PlistBuddy -c 'Set :CFBundleIdentifier local.moshu.markdown.smoke' "$app/Contents/Info.plist"
fi
ditto build/web "$app/Contents/Resources/Web"
ditto src/Resources "$app/Contents/Resources"
node third-party.mjs > "$app/Contents/Resources/THIRD-PARTY.txt"
if [[ ! -f build/Moshu.icns || src/icon.svg -nt build/Moshu.icns ]]; then
    magick -background none src/icon.svg build/icon.png
    for size in 16 32 128 256 512; do
        sips -z "$size" "$size" build/icon.png --out "build/Moshu.iconset/icon_${size}x${size}.png" >/dev/null
        sips -z "$((size * 2))" "$((size * 2))" build/icon.png --out "build/Moshu.iconset/icon_${size}x${size}@2x.png" >/dev/null
    done
    iconutil -c icns build/Moshu.iconset -o build/Moshu.icns
fi
cp build/Moshu.icns "$app/Contents/Resources/"
swiftc -swift-version 5 -O -target arm64-apple-macos13.0 ${flags[@]+"${flags[@]}"} "${sources[@]}" -o "$app/Contents/MacOS/Moshu"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
echo "$app"
