#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
./build-app.sh --smoke
temp="$(mktemp -d "$PWD/build/smoke.XXXXXX")"
trap 'rm -rf "$temp"' EXIT
python3 - "$temp" <<'PY'
from pathlib import Path
from shutil import copytree
import sys
dest = Path(sys.argv[1])
sample = Path('tests/roundtrip.md').read_bytes().replace(b'\n', b'\r\n')
(dest / 'original.md').write_bytes(b'\xef\xbb\xbf' + sample)
(dest / '手册').mkdir()
(dest / '手册' / '入门.md').write_text('# 打开工作区的入门文件\n', encoding='utf-8')
(dest / '.隐藏.md').write_text('# 隐藏\n', encoding='utf-8')
(dest / 'source.md').write_bytes(Path('tests/metadata-only.md').read_bytes())
(dest / 'mixed.md').write_bytes(b'\xef\xbb\xbf' + Path('tests/mixed.md').read_bytes().replace(b'\n', b'\r\n'))
copytree('tests/linked-documents', dest / 'links')
(dest / 'technical.md').write_bytes(Path('tests/technical.md').read_bytes())
(dest / 'appearance.css').write_bytes(Path('tests/appearance.css').read_bytes())
(dest / 'word-export.md').write_bytes(b'\xef\xbb\xbf' + Path('tests/word-export.md').read_bytes().replace(b'\n', b'\r\n'))
(dest / 'legacy.md').write_bytes(b'\xef\xbb\xbf' + Path('tests/legacy-diagrams.md').read_bytes().replace(b'\n', b'\r\n'))
(dest / 'compat.md').write_bytes(b'\xef\xbb\xbf' + Path('tests/compat-markdown.md').read_bytes().replace(b'\n', b'\r\n'))
(dest / 'navigation.md').write_bytes(b'\xef\xbb\xbf' + Path('tests/navigation.md').read_bytes().replace(b'\n', b'\r\n'))
text = Path('tests/technical.md').read_text()
text += '\n## 本地图\n\n![离线插图](./同目录%20图片.png)\n'
text += '\n## 格式核对\n\n| 格式 | 用途 |\n| --- | --- |\n| EPUB | 离线阅读 |\n| ODT | 继续编辑 |\n'
for i in range(1, 28):
    text += f'\n## 附录 {i:02}\n\n' + '这是一段用于验证分页与中途内容完整性的临时文稿。墨色应将此段完整排版。' * 6 + '\n'
text += '\n## 最后一页哨兵\n\n末页内容必须保留。\n'
(dest / 'export.md').write_text(text)
(dest / 'images.md').write_text('# 本地图片\n\n![图](./同目录%20图片.png)\n\n![远程图](https://example.invalid/image.png)\n', encoding='utf-8')
(dest / 'attachments.md').write_text('# 图片附件\n\n保留正文。\n', encoding='utf-8')
PY
magick -size 24x24 xc:'#456e59' "$temp/同目录 图片.png"
python3 tests/verify-raster.py fixture "$temp"
status=0
MOSE_DRAFT_TEST_DIR="$temp/drafts" MOSE_HISTORY_TEST_DIR="$temp/history" MOSE_APPEARANCE_TEST_DIR="$temp/appearance" build/墨色验收.app/Contents/MacOS/Moshu --smoke-test "$temp" -AppleLanguages '(en-US)' || status=$?
if [[ "$status" == 0 ]]; then
    python3 tests/verify-word.py "$temp/Word导出实测.docx" '这句来自尚未保存的修改。' "$temp/兼容写法.docx" "$temp/目录验收.docx" || status=$?
fi
if [[ "$status" == 0 ]]; then
    python3 tests/verify-raster.py check 960 "$temp/PNG长图实测.png" "$temp/JPG长图实测.jpg" || status=$?
fi

if [[ -n "${MOSE_EXPORT_TEST_ARTIFACTS:-}" ]]; then
    mkdir -p "$MOSE_EXPORT_TEST_ARTIFACTS"
    for item in "$temp/离线验证.html" "$temp/离线验证.pdf" "$temp/旧图表离线示例.html" "$temp/Word导出实测.docx"; do
        if [[ -f "$item" ]]; then cp "$item" "$MOSE_EXPORT_TEST_ARTIFACTS/"; fi
    done
    for item in "$temp/PNG长图实测.png" "$temp/JPG长图实测.jpg"; do
        if [[ -f "$item" ]]; then cp "$item" "$MOSE_EXPORT_TEST_ARTIFACTS/"; fi
    done
    if [[ -f "$temp/兼容写法.html" ]]; then cp "$temp/兼容写法.html" "$MOSE_EXPORT_TEST_ARTIFACTS/"; fi
    if [[ -f "$temp/目录验收.html" ]]; then cp "$temp/目录验收.html" "$MOSE_EXPORT_TEST_ARTIFACTS/"; fi
    if [[ -f "$temp/本地图片实测.html" ]]; then cp "$temp/本地图片实测.html" "$MOSE_EXPORT_TEST_ARTIFACTS/"; fi
    for item in "$temp/主题实测.html" "$temp/主题实测.png" "$temp/主题实测.pdf"; do
        if [[ -f "$item" ]]; then cp "$item" "$MOSE_EXPORT_TEST_ARTIFACTS/"; fi
    done
    if [[ -d "$temp/格式转换" ]]; then ditto "$temp/格式转换" "$MOSE_EXPORT_TEST_ARTIFACTS/格式转换"; fi
    if [[ -d "$temp/Word导出实测 - Word 导入" ]]; then
        ditto "$temp/Word导出实测 - Word 导入" "$MOSE_EXPORT_TEST_ARTIFACTS/Word导出实测 - Word 导入"
    fi
fi
exit "$status"
