import posixpath
import sys
from zipfile import ZipFile
from xml.etree import ElementTree as ET

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
M = "http://schemas.openxmlformats.org/officeDocument/2006/math"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
A = "http://schemas.openxmlformats.org/drawingml/2006/main"
ns = {"w": W, "m": M, "r": R, "a": A}

with ZipFile(sys.argv[1]) as archive:
    assert archive.testzip() is None
    root = ET.fromstring(archive.read("word/document.xml"))
    text = "".join(root.itertext())
    notes = ET.fromstring(archive.read("word/footnotes.xml"))
    relationships = ET.fromstring(archive.read("word/_rels/document.xml.rels"))
    ids = {entry.attrib["Id"]: entry.attrib for entry in relationships}

    headings = {e.get(f"{{{W}}}val") for e in root.findall(".//w:pStyle", ns)}
    assert {"Heading1", "Heading2"} <= headings
    assert root.find(".//w:tbl/w:tr/w:tc", ns) is not None
    assert any(e.get(f"{{{W}}}val") == "right" for e in root.findall(".//w:tbl//w:jc", ns))
    assert root.find(".//w:numPr/w:ilvl[@w:val='1']", ns) is not None
    assert "☒" in text and "☐" in text
    assert "原始 Markdown · 保留原文" not in text
    assert "[x] 阅读样稿" not in text and "图片未嵌入" not in text
    assert root.find(".//m:f", ns) is not None and root.find(".//m:rad", ns) is not None
    assert root.find(".//m:sSubSup/m:sub", ns) is not None and root.find(".//m:sSup/m:sup", ns) is not None
    assert root.find(".//w:footnoteReference", ns) is not None
    assert "仅包含本机操作。" in "".join(notes.itertext())
    assert root.find(".//w:hyperlink[@w:anchor]", ns) is not None
    assert root.find(".//w:bookmarkStart", ns) is not None
    assert "https://example.invalid/spec" in {item["Target"] for item in ids.values()
                                             if item["Type"].endswith("/hyperlink")}
    assert sys.argv[2] in text
    assert root.find(".//w:altChunk", ns) is None
    images = root.findall(".//a:blip[@r:embed]", ns)
    assert len(images) == 2
    assert any("".join(paragraph.itertext()) == "工作区示意图" and paragraph.find(".//w:drawing", ns) is None
               for paragraph in root.findall(".//w:p", ns))
    for image in images:
        entry = ids[image.attrib[f"{{{R}}}embed"]]
        assert entry["Type"].endswith("/image") and entry.get("TargetMode") != "External"
        data = archive.read(posixpath.normpath(posixpath.join("word", entry["Target"])))
        assert data.startswith(b"\x89PNG\r\n\x1a\n") and len(data) > 100
    print("PASS editable headings, table, list levels, footnotes, links, math and two embedded images")

if len(sys.argv) > 3:
    with ZipFile(sys.argv[3]) as archive:
        root = ET.fromstring(archive.read("word/document.xml"))
        highlights = [
            run for run in root.findall(".//w:r", ns) if run.find("w:rPr/w:highlight[@w:val='yellow']", ns) is not None
        ]
        text = "".join(root.itertext())
        assert ["".join(run.itertext()) for run in highlights] == ["这一段"]
        assert all(label in text for label in ("说明", "提示", "重要", "警告", "谨慎", "已校对再切回正文"))
        assert "[!NOTE]" not in text and "==代码示例==" in text
    print("PASS Word export preserves editable callouts and yellow highlighting")

if len(sys.argv) > 4:
    with ZipFile(sys.argv[4]) as archive:
        root = ET.fromstring(archive.read("word/document.xml"))
        targets = {node.get(f"{{{W}}}name") for node in root.findall(".//w:bookmarkStart", ns)}
        links = [node.get(f"{{{W}}}anchor") for node in root.findall(".//w:hyperlink[@w:anchor]", ns)]
        assert len(targets) == 4 and len(links) == 8 and set(links) == targets
        assert root.find(".//w:rPr/w:vertAlign[@w:val='subscript']", ns) is not None
        assert root.find(".//w:rPr/w:vertAlign[@w:val='superscript']", ns) is not None
    print("PASS Word TOCs link to all four heading bookmarks and preserve both script formats")
