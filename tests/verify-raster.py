from pathlib import Path
import subprocess
import sys

mode, *paths = sys.argv[1:]
colors = ('#d62036', '#20974d', '#174be0')
if mode == 'fixture':
    root = Path(paths[0])
    root.mkdir(parents=True, exist_ok=True)
    text = '# 从想法到成稿\n\n![首段标记](./raster-top.png)\n\n'
    text += Path('tests/technical.md').read_text(encoding='utf-8').split('\n', 2)[2]
    text += '\n## 内容核对\n\n| 格式 | 用途 |\n| :--- | :--- |\n| PNG | 留存 |\n| JPG | 分享 |\n'
    for index in range(1, 27):
        if index == 14:
            text += '\n![中段标记](./raster-middle.png)\n'
        text += f'\n## 附录 {index:02}\n\n' + '这是一段用于检查长图内容的文字。墨色应保留整篇文档里的排版。' * 7 + '\n'
    (root / 'raster.md').write_text(text, encoding='utf-8')
    for label, color in zip(('top', 'middle', 'bottom'), colors):
        subprocess.run(['magick', '-size', '88x36', 'xc:' + color, str(root / f'raster-{label}.png')], check=True)
else:
    assert mode == 'check'
    expected_width, *paths = paths
    for image in paths:
        width, height = map(int, subprocess.check_output(['magick', 'identify', '-format', '%w %h', image]).split())
        assert width == int(expected_width) and 2160 < height <= 16000, (image, width, height)
        rgb = subprocess.check_output(['magick', image, '-depth', '8', 'rgb:-'])
        assert len(rgb) == width * height * 3
        bands = []
        for color in colors:
            expected = bytes.fromhex(color[1:])
            rows = []
            for y in range(height):
                # The source images are 88x36 near the left edge of the document.
                row = rgb[(width*y+50)*3:(width*y+175)*3]
                if sum(all(abs(row[x+j] - expected[j]) < 22 for j in range(3))
                       for x in range(0, len(row), 3)) > 42:
                    rows.append(y)
            assert 28 <= len(rows) <= 44 and rows[-1] - rows[0] < 44, (image, color, rows[:10], len(rows))
            bands.append(rows[len(rows)//2] / height)
        assert 0 < bands[0] < .10 and .35 < bands[1] < .7 and .90 < bands[2] < .999, (image, bands)
        assert rgb[:3] == b'\xff\xff\xff' and rgb[-3:] == b'\xff\xff\xff', (image, 'white canvas')
        print(f'PASS {image}: {width}×{height}; ordered top, middle and unsaved bottom markers; white canvas')
