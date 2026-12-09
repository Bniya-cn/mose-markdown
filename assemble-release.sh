#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ $# != 1 || ! -d "$1" ]]; then
    echo "Usage: ./assemble-release.sh EXISTING_OUTPUT_DIRECTORY" >&2
    exit 2
fi
out="$(cd "$1" && pwd)"
version="$(node -p 'require("./package.json").version')"
temp="$(mktemp -d "$PWD/build/release.XXXXXX")"
trap 'rm -rf "$temp"' EXIT

zipUtf8() {
    python3 - "$1" "$2" <<'PY'
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

source, destination = map(Path, sys.argv[1:])
with ZipFile(destination, "w", compression=ZIP_DEFLATED) as archive:
    for entry in sorted(source.rglob("*")):
        archive.write(entry, entry.relative_to(source.parent).as_posix())
PY
}

app="build/墨色.app"
mac="墨色 $version macOS"
source="墨色 $version 源码"
mkdir "$temp/$mac" "$temp/$source"
codesign --verify --strict "$app"
for asset in editor.js style.css index.html export.css export.html legacy-environment.js sequence-diagram-raphael-min.js export-image-layout.js conversion-formats.json search-runtime.cjs; do
    cmp "build/web/$asset" "$app/Contents/Resources/Web/$asset"
done
ditto "$app" "$temp/$mac/墨色.app"
cp 开始使用.md "$temp/$mac/"
cp tests/technical.md "$temp/$mac/技术示例.md"
cp tests/mixed.md "$temp/$mac/混合编辑示例.md"
cp tests/legacy-diagrams.md "$temp/$mac/旧图表示例.md"
cp tests/diagram-viewer.md "$temp/$mac/图表查看示例.md"
cp tests/compat-markdown.md "$temp/$mac/兼容写法示例.md"
cp tests/navigation.md "$temp/$mac/目录与上下标示例.md"
ditto tests/linked-documents "$temp/$mac/链接示例"
cp package.json package-lock.json build-web.sh build-app.sh assemble-release.sh package-windows.mjs third-party.mjs README.md 开始使用.md 替代范围与验收.md "$temp/$source/"
for code in src web desktop tests docs; do ditto "$code" "$temp/$source/$code"; done
cp .gitignore CHANGELOG.md "$temp/$source/"
macZip="墨色-$version-macOS-Apple芯片.zip"
srcZip="墨色-$version-源码.zip"
ditto -c -k --keepParent "$temp/$mac" "$temp/$macZip"
zipUtf8 "$temp/$source" "$temp/$srcZip"
for cpu in x64 arm64; do
    folder="Mose-win32-$cpu"
    win_bundle="build/windows/$folder"
    file "$win_bundle/Mose.exe"
    node --input-type=module -e '
      import {extractFile} from "@electron/asar";
      import {readFileSync} from "node:fs";
      import assert from "node:assert/strict";
      const asar=process.argv[1], version=process.argv[2];
      const manifest=JSON.parse(extractFile(asar,"package.json").toString());
      assert.equal(manifest.version,version);
      assert.equal(manifest.main,"main.cjs");
      for (const entry of ["web/editor.js","web/legacy-environment.js","web/sequence-diagram-raphael-min.js","web/export-image-layout.js","web/conversion-formats.json","web/index.html","web/style.css","web/export.css","web/export.html","web/fonts/KaTeX_Main-Regular.woff2"])
        assert.deepEqual(extractFile(asar,entry),readFileSync("build/"+entry),entry);
      for (const entry of ["main.cjs","workspace.cjs","document.cjs","preload.cjs","export.cjs","import.cjs","conversion.cjs","drafts.cjs","history.cjs","attachments.cjs"])
        assert.deepEqual(extractFile(asar,entry),readFileSync("desktop/"+entry),entry);
      assert.deepEqual(extractFile(asar,"search-engine.cjs"),readFileSync("build/web/search-runtime.cjs"));
    ' "$win_bundle/resources/app.asar" "$version"
    cp 开始使用.md "$win_bundle/"
    cp tests/technical.md "$win_bundle/技术示例.md"
    cp tests/mixed.md "$win_bundle/混合编辑示例.md"
    cp tests/legacy-diagrams.md "$win_bundle/旧图表示例.md"
    cp tests/diagram-viewer.md "$win_bundle/图表查看示例.md"
    cp tests/compat-markdown.md "$win_bundle/兼容写法示例.md"
    cp tests/navigation.md "$win_bundle/目录与上下标示例.md"
    ditto tests/linked-documents "$win_bundle/链接示例"
    zipUtf8 "$win_bundle" "$temp/墨色-$version-Windows-$cpu-便携.zip"
done
for deliverable in "$temp/"*.zip; do
    name="$(basename "$deliverable")"
    unzip -tq "$deliverable"
    if [[ -e "$out/$name" ]]; then
        echo "Refusing to replace existing archive: $out/$name" >&2
        exit 1
    fi
done
for deliverable in "$temp/"*.zip; do mv "$deliverable" "$out/"; done
