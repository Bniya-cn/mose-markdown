import AppKit
import PDFKit

@MainActor
extension AppDelegate {
    func runSmokeTest(at root: URL) {
        Task { @MainActor in
            do {
                try await runChecks(at: root)
                print("PASS native document and bundled editor smoke test")
                exit(0)
            } catch {
                fputs("FAIL \(error.localizedDescription)\n", stderr)
                exit(1)
            }
        }
    }

    func runDraftProcess(at root: URL, restoring: Bool) {
        Task { @MainActor in
            do {
                let url = root.appendingPathComponent("source.md")
                let original = "# 事故恢复验证\n\n原件留在磁盘。\n"
                let revised = original + "\n只存在于未保存草稿中的工作。\n"
                let (model, window) = try await openTestDocument(url)
                if !restoring {
                    try await check(window, """
                        window.moshu.mode();
                        const field = document.querySelector('#markdown');
                        field.value = text;
                        field.dispatchEvent(new Event('input', { bubbles: true }));
                        return window.moshu.text() === text;
                        """, "native renderer posts the unsaved edit", arguments: ["text": revised])
                    let deadline = ContinuousClock().now.advanced(by: .seconds(5))
                    while DraftStore.application.read(model.draftID)?.text != revised && ContinuousClock().now < deadline {
                        try await Task.sleep(for: .milliseconds(40))
                    }
                    try require(DraftStore.application.read(model.draftID)?.text == revised, "checkpoint is on disk before kill")
                    try Data("ready".utf8).write(to: root.appendingPathComponent("ready"), options: .atomic)
                    return
                }

                try await check(window, """
                    return window.moshu.text() === text && !document.querySelector('#recovery-badge').hidden;
                    """, "fresh app offers recovery without replacing the disk document", arguments: ["text": original])
                try await check(window, """
                    document.querySelector('#recovery-badge').click();
                    document.querySelector('#recovery-items li button')?.click();
                    return !document.querySelector('#recovery-dialog').open;
                    """, "recovery entry opens a separate document")
                let deadline = ContinuousClock().now.advanced(by: .seconds(5))
                var recovered: MoshuDocument?
                while recovered == nil && ContinuousClock().now < deadline {
                    recovered = NSDocumentController.shared.documents.compactMap { $0 as? MoshuDocument }.first {
                        $0.recovered != nil && $0.markdown == revised
                    }
                    if recovered == nil { try await Task.sleep(for: .milliseconds(30)) }
                }
                guard let recovered else { throw CocoaError(.fileReadNoSuchFile) }
                try require(recovered.fileURL == nil && recovered.isDocumentEdited, "recovered copy is unsaved and has no original save target")
                let copy = root.appendingPathComponent("recovered.md")
                try await saveTestDocument(recovered, to: copy, operation: .saveAsOperation)
                let originalDisk = try String(contentsOf: url, encoding: .utf8)
                let newDisk = try String(contentsOf: copy, encoding: .utf8)
                try require(originalDisk == original && newDisk == revised && DraftStore.application.all().isEmpty,
                            "saving restored copy leaves the original unchanged and clears the checkpoint")
                exit(0)
            } catch {
                fputs("FAIL \(error.localizedDescription)\n", stderr)
                exit(1)
            }
        }
    }

    private func runChecks(at root: URL) async throws {
        try require(Bundle.main.developmentLocalization == "zh-Hans" &&
                    Bundle.main.preferredLocalizations.first == "zh-Hans",
                    "the application selects Simplified Chinese localization")
        let documentController = NSDocumentController.shared
        try require(documentController is MoseDocumentController, "the shared controller installs the localized open panel")
        let draft = MoshuDocument()
        try require(draft.defaultDraftName() == "未命名", "new native documents have a Chinese draft name")
        let savePanel = NSSavePanel()
        try require(draft.prepareSavePanel(savePanel) && savePanel.prompt == "保存" &&
                    savePanel.nameFieldLabel == "文件名：" && savePanel.title == "保存 Markdown",
                    "native save panel shows the Chinese title, action and filename field")
        let openPanel = NSOpenPanel()
        documentController.beginOpenPanel(openPanel, forTypes: nil) { _ in }
        try require(openPanel.prompt == "打开" && openPanel.title == "打开 Markdown",
                    "native open panel shows the Chinese title and action")
        openPanel.cancel(nil)

        let url = root.appendingPathComponent("original.md")
        let original = try Data(contentsOf: url)
        let (model, window) = try await openTestDocument(url)
        try await check(window, "return !!document.querySelector('.native .tiptap h1') && document.querySelectorAll('.native [data-native]').length === 2",
                        "bundled page loaded from disk and native toolbar visible")
        try await check(window, "return document.querySelector('#source').hidden && document.querySelector('.tiptap strong')?.textContent === '粗体'",
                        "UTF-8 Markdown with BOM and CRLF opens as editable rich text")
        let cleanCopy = root.appendingPathComponent("copy.md")
        try await saveTestDocument(model, to: cleanCopy, operation: .saveToOperation)
        let cleanBytes = try Data(contentsOf: cleanCopy)
        try require(cleanBytes == original, "unchanged save preserves exact original bytes")
        try await check(window, "document.querySelectorAll('.tiptap input[type=checkbox]')[1].click(); return window.moshu.text().includes('- [x] 写一页笔记')",
                        "the packaged editor converts the checked task to Markdown")
        try await saveTestDocument(model, to: url, operation: .saveOperation)
        let persisted = try Data(contentsOf: url)
        let expected = Data([0xEF, 0xBB, 0xBF]) + Data(
            String(decoding: original.dropFirst(3), as: UTF8.self)
                .replacingOccurrences(of: "- [ ] 写一页笔记", with: "- [x] 写一页笔记").utf8
        )
        try require(persisted == expected, "saved file changes only the checked item and retains BOM/CRLF")
        try require(!model.isDocumentEdited, "a successful save clears the native modified state")
        let timeline = try HistoryStore.application.versions(for: url)
        try require(timeline.count == 2 && timeline.first?.bytes == original && timeline.last?.bytes == expected,
                    "native history records original and saved CRLF/BOM bytes without changing the file")
        window.showHistory()
        try await check(window, """
            document.querySelector('#history-list button:nth-child(2)')?.click();
            return document.querySelector('#history-dialog').open;
            """, "history dialog is available from the native file menu")
        try await check(window, """
            const timeout = performance.now() + 2500;
            while (document.querySelector('#history-preview').hidden && performance.now() < timeout) {
              await new Promise(resolve => setTimeout(resolve, 30));
            }
            const result = document.querySelector('#history-old').textContent.includes('- [ ] 写一页笔记')
              && document.querySelector('#history-current').textContent.includes('- [x] 写一页笔记');
            document.querySelector('#history-close').click();
            return result;
            """, "native history preview shows the older version beside live text")
        model.close()

        let (_, reopened) = try await openTestDocument(url)
        try await check(reopened, "return document.querySelectorAll('.tiptap input[type=checkbox]:checked').length === 2",
                        "reopening disk data restores both checked tasks")

        let sourceURL = root.appendingPathComponent("source.md")
        let before = try String(contentsOf: sourceURL, encoding: .utf8)
        let (sourceModel, sourceWindow) = try await openTestDocument(sourceURL)
        try await check(sourceWindow, "return !document.querySelector('#source').hidden && document.querySelector('#markdown').value.includes('title: 只有元数据')",
                        "metadata-only Markdown enters source mode with YAML intact")
        let after = before + "\n这行来自本地验收。\n"
        try await check(sourceWindow, """
            const source = document.querySelector('#markdown');
            source.value = text;
            source.dispatchEvent(new Event('input', { bubbles: true }));
            return window.moshu.text() === text;
            """, "native editor receives the changed source text", arguments: ["text": after])
        let missingTarget = root.appendingPathComponent("missing-directory/new.md")
        var failed = false
        do {
            try await saveTestDocument(sourceModel, to: missingTarget, operation: .saveToOperation)
        } catch {
            failed = true
        }
        let untouched = try String(contentsOf: sourceURL, encoding: .utf8)
        try require(failed && sourceModel.isDocumentEdited && untouched == before,
                    "failed write keeps the edit dirty and original file untouched")
        try await saveTestDocument(sourceModel, to: sourceURL, operation: .saveOperation)
        let savedSource = try String(contentsOf: sourceURL, encoding: .utf8)
        try require(savedSource == after, "retry saves unsupported Markdown byte-for-byte with the new line")

        let conflictURL = root.appendingPathComponent("conflict.md")
        let origin = "# 保存冲突\n\n原内容。\n"
        try Data(origin.utf8).write(to: conflictURL)
        let (conflictModel, conflictWindow) = try await openTestDocument(conflictURL)
        let localEdit = origin + "\n保留墨色里的草稿。\n"
        try await check(conflictWindow, """
            window.moshu.mode();
            const field = document.querySelector('#markdown');
            field.value = local;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            return window.moshu.text() === local;
            """, "prepare independent editor and on-disk versions", arguments: ["local": localEdit])
        let localDate = try conflictURL.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
        let externalEdit = Data("# 保存冲突\n\n另一个编辑器修改了这份文件。\n".utf8)
        try externalEdit.write(to: conflictURL)
        if let localDate { try FileManager.default.setAttributes([.modificationDate: localDate], ofItemAtPath: conflictURL.path) }
        var conflictReported = false
        do {
            try await saveTestDocument(conflictModel, to: conflictURL, operation: .saveOperation)
        } catch {
            conflictReported = error.localizedDescription.contains("另存为")
        }
        let preserved = try Data(contentsOf: conflictURL)
        try require(conflictReported && preserved == externalEdit && conflictModel.isDocumentEdited,
                    "external byte changes block a save and keep both versions even when the file timestamp is preserved")
        let copyURL = root.appendingPathComponent("conflict-copy.md")
        try await saveTestDocument(conflictModel, to: copyURL, operation: .saveAsOperation)
        let savedCopy = try Data(contentsOf: copyURL)
        try require(savedCopy == Data(localEdit.utf8), "Save As recovers the unsaved editing after a file conflict")

        let mixedURL = root.appendingPathComponent("mixed.md")
        let mixedBefore = try Data(contentsOf: mixedURL)
        let (mixedModel, mixedWindow) = try await openTestDocument(mixedURL)
        try await check(mixedWindow, """
            return document.querySelector('.tiptap').isContentEditable
              && document.querySelectorAll('.tiptap table tr').length === 3
              && document.querySelectorAll('.tiptap table tr:last-child td').length === 4
              && document.querySelector('.tiptap table code')?.textContent === 'id'
              && document.querySelectorAll('.retained-markdown').length === 5
              && !document.querySelector('.tiptap .appendix');
            """, "mixed file supports rich editing and keeps five source-only regions inert")
        try await check(mixedWindow, """
            const refs = Array.from(document.querySelectorAll('.source-reference a[data-external-reference]'));
            const second = document.querySelector('#mose-note-ref-1-2');
            if (!second) return false;
            second.click();
            const target = document.querySelector('#mose-note-1');
            const opened = target.open && target.querySelector('.footnote-body strong').textContent === '内部记录'
              && target.querySelector('.footnote-body').textContent.includes('第二行缩进必须原样保留。');
            target.querySelector('.footnote-back').click();
            return opened && refs.length === 3 && refs[0].querySelector('strong')?.textContent === '规范'
              && document.activeElement === second && refs.every(a => a.href === 'https://example.invalid/spec');
            """, "full, collapsed and shortcut references render and a repeated footnote returns to its exact marker")
        let referencesHTML = root.appendingPathComponent("引用与脚注.html")
        try await mixedWindow.writeExport(.html, to: referencesHTML)
        let exportedReferences = try String(contentsOf: referencesHTML, encoding: .utf8)
        try require(exportedReferences.contains("href=\"#mose-note-1\"")
                    && exportedReferences.contains("id=\"mose-note-1\"")
                    && exportedReferences.contains("href=\"https://example.invalid/spec\"")
                    && exportedReferences.contains("<strong>内部记录</strong>"),
                    "standalone HTML keeps working footnote anchors and reference targets")
        try await check(mixedWindow, """
            document.querySelector('.tiptap input[type=checkbox]:not(:checked)').click();
            return window.moshu.text().includes('- [x] 复查发布时间');
            """, "a task can be edited next to retained Markdown")
        try await saveTestDocument(mixedModel, to: mixedURL, operation: .saveOperation)
        let mixedExpected = Data([0xEF, 0xBB, 0xBF]) + Data(
            String(decoding: mixedBefore.dropFirst(3), as: UTF8.self)
                .replacingOccurrences(of: "- [ ] 复查发布时间", with: "- [x] 复查发布时间").utf8
        )
        let mixedActual = try Data(contentsOf: mixedURL)
        try require(mixedActual == mixedExpected,
                    "mixed save preserves YAML, footnotes, references, HTML, table spelling, CRLF and BOM byte-for-byte")
        mixedModel.close()
        let (_, mixedReopened) = try await openTestDocument(mixedURL)
        try await check(mixedReopened, """
            return document.querySelector('.tiptap input[type=checkbox]:checked')
              && document.querySelectorAll('.retained-markdown').length === 5
              && document.querySelectorAll('a[href="#mose-note-1"]').length === 2
              && window.moshu.text().includes('[spec]: https://example.invalid/spec');
            """, "reopened mixed file keeps both the visual change and the preserved source")
 
        let workspaceURL = root.appendingPathComponent("手册/入门.md")
        let (_, activeWorkspace) = try await openTestDocument(mixedURL)
        activeWorkspace.indexWorkspace(root)
        let bound = ContinuousClock().now.advanced(by: .seconds(5))
        while activeWorkspace.workspace == nil && ContinuousClock().now < bound {
            try await Task.sleep(for: .milliseconds(30))
        }
        guard let snapshot = activeWorkspace.workspace,
              let entry = snapshot.files.first(where: { $0.relative == "手册/入门.md" }) else {
            throw NSError(domain: "MoshuSmoke", code: 4, userInfo: [NSLocalizedDescriptionKey: "workspace snapshot omitted the nested document"])
        }
        try require(!snapshot.files.contains(where: { $0.relative == ".隐藏.md" }), "native folder index excludes hidden documents")
        try await check(activeWorkspace, """
            window.moshu.findOpen();
            const query = document.querySelector('#find-query');
            query.value = '发布';
            query.dispatchEvent(new Event('input'));
            document.querySelector('#find-replacement').value = '上线';
            document.querySelector('#find-all').click();
            return window.moshu.text().includes('上线流程') && window.moshu.text().includes('[^note]: 来源：**内部记录**。');
            """, "native rich replace-all updates supported text and keeps the footnote definition")
        try await check(activeWorkspace, """
            window.moshu.workspaceContentSearch();
            const field = document.querySelector('#quick-query');
            document.querySelector('#quick-regex').click();
            field.value = '上线[流]程';
            field.dispatchEvent(new Event('input'));
            const timeout = performance.now() + 4000;
            while (!document.querySelector('.quick-hit') && performance.now() < timeout) {
                await new Promise(resolve => setTimeout(resolve, 35));
            }
            const found = document.querySelector('.quick-hit mark')?.textContent === '上线流程';
            document.querySelector('#quick-close').click();
            return found;
            """, "native workspace regex search sees unsaved current-window edits")
        activeWorkspace.openWorkspaceFile(entry.id, hit: ["line": 1, "column": 2, "match": "打开工作区"])
        let openedByWorkspace = ContinuousClock().now.advanced(by: .seconds(5))
        var nested: MoshuDocument?
        while nested == nil && ContinuousClock().now < openedByWorkspace {
            nested = NSDocumentController.shared.documents.compactMap { $0 as? MoshuDocument }.first {
                $0.fileURL?.resolvingSymlinksInPath().path == workspaceURL.resolvingSymlinksInPath().path
            }
            if nested == nil { try await Task.sleep(for: .milliseconds(30)) }
        }
        try require(nested?.markdown == "# 打开工作区的入门文件\n", "native file entry opens the nested Markdown document")
        if let targetWindow = nested?.windowControllers.first as? EditorWindow {
            let deadline = ContinuousClock().now.advanced(by: .seconds(4))
            while !targetWindow.ready && ContinuousClock().now < deadline { try await Task.sleep(for: .milliseconds(30)) }
            try require(targetWindow.ready, "destination editor mount completes before inspecting the selection")
            try await check(targetWindow, """
                const deadline = performance.now() + 3500;
                while ((typeof window.moshu === 'undefined' || document.querySelector('#source').hidden) && performance.now() < deadline) {
                    await new Promise(resolve => setTimeout(resolve, 30));
                }
                const field = document.querySelector('#markdown');
                return field.value.slice(field.selectionStart, field.selectionEnd) === '打开工作区';
                """, "opening a native workspace hit selects the exact source match in the destination window")
        }
        try await check(activeWorkspace, "return window.moshu.text().includes('上线流程')",
                        "opening a second workspace document leaves unsaved edits intact")
        let originalWorkspaceBytes = try Data(contentsOf: mixedURL)
        try require(originalWorkspaceBytes == mixedExpected, "switching workspace documents does not implicitly save edits")

        let linksURL = root.appendingPathComponent("links/阅读入口.md")
        let linkedURL = root.appendingPathComponent("links/手册/交付 清单.md")
        let originalLinks = try Data(contentsOf: linksURL)
        let (originModel, originWindow) = try await openTestDocument(linksURL)
        try await check(originWindow, """
            const links = Array.from(document.querySelectorAll('.tiptap a[href]'));
            if (links.length !== 4 || !links.some(a => a.textContent === 'Wiki 链接')) return false;
            window.moshu.mode();
            const field = document.querySelector('#markdown');
            field.value += '\\n未保存的导航说明。\\n';
            field.dispatchEvent(new Event('input', { bubbles: true }));
            window.webkit.messageHandlers.documentBridge.postMessage({
              action: 'openLinkedMarkdown', path: '手册/交付%20清单.md', fragment: '%E9%AA%8C%E6%94%B6-2'
            });
            return true;
            """, "native editor resolves inline, reference and Wiki links from a saved document")
        let linkedPath = linkedURL.resolvingSymlinksInPath().path
        let linkDeadline = ContinuousClock().now.advanced(by: .seconds(6))
        var linkedWindow: EditorWindow?
        while ContinuousClock().now < linkDeadline {
            linkedWindow = NSDocumentController.shared.documents.first {
                $0.fileURL?.resolvingSymlinksInPath().path == linkedPath
            }?.windowControllers.first as? EditorWindow
            if linkedWindow?.ready == true { break }
            try await Task.sleep(for: .milliseconds(30))
        }
        guard let linkedWindow, linkedWindow.ready else {
            throw CocoaError(.fileReadNoSuchFile)
        }
        try await check(linkedWindow, """
            const outline = () => Array.from(document.querySelectorAll('.outline-link'));
            const deadline = performance.now() + 3500;
            while (outline().findIndex(item => item.getAttribute('aria-current') === 'true') !== 2
                   && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 30));
            const selected = outline().findIndex(item => item.getAttribute('aria-current') === 'true');
            const heading = document.querySelector('.tiptap h1')?.textContent;
            if (selected !== 2 || heading !== '交付清单') {
                throw new Error(JSON.stringify({ selected, heading, visible: document.visibilityState,
                    outline: outline().map(item => item.textContent),
                    notice: document.querySelector('#link-notice').textContent }));
            }
            return true;
            """, "cross-file link opens a second window at the requested duplicate heading")
        let diskAfterLink = try Data(contentsOf: linksURL)
        try require(originModel.markdown.contains("未保存的导航说明。") && diskAfterLink == originalLinks,
                    "following a local file link keeps the source document edits unsaved")
        try await check(linkedWindow, """
            if (document.querySelector('#source').hidden) window.moshu.mode();
            const field = document.querySelector('#markdown');
            const found = window.moshu.revealHeading('%E9%AA%8C%E6%94%B6-2');
            const selected = field.value.slice(field.selectionStart, field.selectionEnd);
            const rest = field.value.slice(field.selectionEnd, field.selectionEnd + 30);
            if (!found || selected !== '## 验收' || !rest.includes('第二次验收')) {
                throw new Error(JSON.stringify({ found, selected, rest, start: field.selectionStart, end: field.selectionEnd,
                    source: field.value.slice(0,120), markdown: window.moshu.text().slice(0,120),
                    mode: document.querySelector('#source-mode').getAttribute('aria-pressed'),
                    notice: document.querySelector('#link-notice').textContent }));
            }
            return true;
            """, "source mode selects the duplicate heading even if the target is already open")

        let (_, imageWindow) = try await openTestDocument(root.appendingPathComponent("images.md"))
        try await check(imageWindow, """
            if (document.querySelector('#rich').hidden) window.moshu.mode();
            const img = document.querySelector('figure img');
            if (!img) return false;
            if (!img.complete) await new Promise(resolve => {
                img.addEventListener('load', resolve, { once: true });
                img.addEventListener('error', resolve, { once: true });
                setTimeout(resolve, 3000);
            });
            return img.naturalWidth > 0 && document.querySelectorAll('figure img').length === 1
                && document.querySelectorAll('figure[data-unavailable]').length === 1;
            """, "relative local image resolves and remote image remains unloaded")

        let attachmentURL = root.appendingPathComponent("attachments.md")
        let attachmentBefore = try Data(contentsOf: attachmentURL)
        let attachmentFixture = try Data(contentsOf: root.appendingPathComponent("同目录 图片.png"))
        let (attachmentModel, attachmentWindow) = try await openTestDocument(attachmentURL)
        try await check(attachmentWindow, """
            const file = new File([Uint8Array.from(atob(encoded), c => c.charCodeAt(0))], '截图.png', { type: 'image/png' });
            const clipboard = new DataTransfer();
            clipboard.items.add(file);
            document.querySelector('.tiptap').dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }));
            const limit = performance.now() + 4500;
            while (!document.querySelector('figure img')?.naturalWidth && performance.now() < limit) {
              await new Promise(resolve => setTimeout(resolve, 35));
            }
            return document.querySelector('figure img')?.naturalWidth === 24
                && /assets\\/mose-[a-f0-9]{32}\\.png/.test(window.moshu.text())
                && window.moshu.text().includes('保留正文。');
            """, "native paste stores the image locally, inserts a relative link and renders the saved bytes",
                    arguments: ["encoded": attachmentFixture.base64EncodedString()])
        let attachmentNames = try FileManager.default.contentsOfDirectory(atPath: root.appendingPathComponent("assets").path)
        guard let imageAsset = attachmentNames.first(where: { $0.hasPrefix("mose-") }) else { throw CocoaError(.fileReadNoSuchFile) }
        let archive = root.appendingPathComponent("图片归档", isDirectory: true)
        try FileManager.default.createDirectory(at: archive, withIntermediateDirectories: false)
        let attachedCopy = archive.appendingPathComponent("带图的副本.md")
        try await saveTestDocument(attachmentModel, to: attachedCopy, operation: .saveAsOperation)
        let movedAsset = try Data(contentsOf: archive.appendingPathComponent("assets/" + imageAsset))
        let copiedMarkdown = try String(contentsOf: attachedCopy, encoding: .utf8)
        let sourceUnedited = try Data(contentsOf: attachmentURL)
        try require(movedAsset == attachmentFixture && copiedMarkdown.contains("assets/" + imageAsset) && sourceUnedited == attachmentBefore,
                    "native Save As carries managed images to the other directory without changing the original")
        let imageHTML = root.appendingPathComponent("本地图片实测.html")
        try await attachmentWindow.writeExport(.html, to: imageHTML)
        try require(try String(contentsOf: imageHTML, encoding: .utf8).contains("data:image/png;base64," + attachmentFixture.base64EncodedString()),
                    "native standalone HTML embeds the inserted image")

        let technicalURL = root.appendingPathComponent("technical.md")
        let originalTechnical = try String(contentsOf: technicalURL, encoding: .utf8)
        let (technicalModel, technicalWindow) = try await openTestDocument(technicalURL)
        try await check(technicalWindow, """
            const until = performance.now() + 4500;
            while (!document.querySelector('.diagram-preview svg') && performance.now() < until) {
              await new Promise(resolve => setTimeout(resolve, 30));
            }
            return document.querySelectorAll('.mose-math .katex').length === 3
              && !!document.querySelector('.diagram-preview svg') && document.querySelector('#sidebar').hidden
              && document.querySelector('#format').hidden;
            """, "bundled WebKit renders KaTeX and Mermaid while leaving the writing UI uncluttered")
        try await check(technicalWindow, """
            const button = document.querySelector('.diagram-open:not([hidden])');
            button.click();
            const image = document.querySelector('#diagram-image');
            const dialog = document.querySelector('#diagram-dialog');
            await image.decode();
            const initial = image.getBoundingClientRect().width;
            document.querySelector('#diagram-in').click();
            const zoomed = image.getBoundingClientRect().width;
            document.querySelector('#diagram-fit').click();
            const fitted = Math.abs(image.getBoundingClientRect().width - initial) < 1;
            document.querySelector('#diagram-close').click();
            return initial > 0 && zoomed > initial && fitted && !dialog.open && window.moshu.text() === text;
            """, "native WKWebView renders an independent SVG diagram, zooms, refits and preserves Markdown",
                        arguments: ["text": originalTechnical])
        try await check(technicalWindow, """
            const heading = document.querySelector('.tiptap h1');
            const toolbar = document.querySelector('.toolbar');
            const zoom = document.querySelector('#document-zoom');
            const start = heading.getBoundingClientRect().height;
            const shell = toolbar.getBoundingClientRect().height;
            zoom.value = '150';
            zoom.dispatchEvent(new Event('change'));
            const larger = heading.getBoundingClientRect().height;
            const shellSteady = toolbar.getBoundingClientRect().height === shell;
            window.moshu.lineJump();
            document.querySelector('#line-number').value = '5';
            document.querySelector('#line-form button[type=submit]').click();
            const source = document.querySelector('#markdown');
            const line = source.value.slice(0, source.selectionStart).split('\\n').length;
            const sourceZoomed = getComputedStyle(document.querySelector('#source')).zoom === '1.5';
            window.moshu.documentZoom(0);
            window.moshu.mode();
            return larger > start * 1.45 && shellSteady && sourceZoomed && line === 5
              && Number(zoom.value) === 100 && window.moshu.text() === text;
            """, "native document zoom scales content and source without scaling chrome or changing Markdown",
                        arguments: ["text": originalTechnical])
        let newTechnical = originalTechnical.replacingOccurrences(of: "$E = mc^2$", with: "$E = 2mc^2$")
        try await check(technicalWindow, """
            window.moshu.mode();
            const field = document.querySelector('#markdown');
            field.value = text;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            window.moshu.mode();
            return document.querySelector('.mose-math-inline math').textContent.includes('2mc')
              && window.moshu.text() === text;
            """, "source edits still render and retain math and diagram syntax", arguments: ["text": newTechnical])
        try await saveTestDocument(technicalModel, to: technicalURL, operation: .saveOperation)
        let actualTechnical = try String(contentsOf: technicalURL, encoding: .utf8)
        try require(actualTechnical == newTechnical, "technical document persists plain Markdown without generated HTML or SVG")
        technicalModel.close()
        let (_, technicalReopened) = try await openTestDocument(technicalURL)
        try await check(technicalReopened, """
            return document.querySelector('.mose-math-inline math').textContent.includes('2mc')
              && window.moshu.text().includes('flowchart LR');
            """, "reopened technical document restores edited math and original diagram source")

        let wordURL = root.appendingPathComponent("word-export.md")
        let originalWord = try Data(contentsOf: wordURL)
        let (wordModel, wordWindow) = try await openTestDocument(wordURL)
        try await check(wordWindow, """
            if (document.querySelector('#source').hidden) window.moshu.mode();
            const field = document.querySelector('#markdown');
            field.value += '\\n这句来自尚未保存的修改。\\n';
            field.dispatchEvent(new Event('input', { bubbles: true }));
            return window.moshu.text().includes('这句来自尚未保存的修改。');
            """, "the Word export fixture includes an unsaved change")
        let exportedWord = root.appendingPathComponent("Word导出实测.docx")
        try await wordWindow.writeExport(.wordDocument, to: exportedWord)
        let wordArchive = try Data(contentsOf: exportedWord)
        let afterWord = try Data(contentsOf: wordURL)
        try require(wordArchive.starts(with: [0x50, 0x4B, 0x03, 0x04]) && afterWord == originalWord && wordModel.isDocumentEdited,
                    "native Word export writes a ZIP document and leaves the BOM/CRLF original untouched")
        let importedWord = try await wordWindow.writeWordImport(from: exportedWord, in: root)
        let importedText = try String(contentsOf: importedWord.file, encoding: .utf8)
        let importedAssets = importedWord.file.deletingLastPathComponent().appendingPathComponent("assets")
        try require(importedText.contains("1. 检查可编辑正文")
                    && importedText.contains("   - 复核第二层")
                    && importedText.contains("- [x] 阅读样稿")
                    && importedText.contains("\\frac{1}{2}") && importedText.contains("[^word-1]: 仅包含本机操作。")
                    && importedText.contains("(assets/image-2.png)")
                    && FileManager.default.fileExists(atPath: importedAssets.appendingPathComponent("image-2.png").path),
                    "native Word import retains lists, tasks, equations, notes and portable image files")
        let (_, importedWindow) = try await openTestDocument(importedWord.file)
        try await check(importedWindow, """
            const end = performance.now() + 3000;
            while (document.querySelectorAll('figure img').length < 2 && performance.now() < end) {
                await new Promise(resolve => setTimeout(resolve, 40));
            }
            return document.querySelectorAll('figure img').length === 2
              && document.querySelectorAll('.tiptap ol li').length >= 2
              && document.querySelectorAll('.tiptap input[type=checkbox]').length === 2
              && document.querySelectorAll('.tiptap .katex').length === 2
              && document.querySelector('.tiptap sup a[href="#mose-note-1"]') !== null;
            """, "reopened Word import shows editable lists and loads both saved relative images")
        let duplicateImport = try await wordWindow.writeWordImport(from: exportedWord, in: root)
        let sameWord = try Data(contentsOf: exportedWord)
        let sameMarkdown = try String(contentsOf: importedWord.file, encoding: .utf8)
        try require(duplicateImport.file != importedWord.file && sameWord == wordArchive && sameMarkdown == importedText,
                    "re-import creates a unique folder and preserves both the Word file and the earlier Markdown")
        let invalidWord = root.appendingPathComponent("无效示例.docx")
        try Data("not a ZIP archive".utf8).write(to: invalidWord)
        do {
            _ = try await wordWindow.writeWordImport(from: invalidWord, in: root)
            try require(false, "invalid Word input must be rejected")
        } catch let error as WordImport.Problem {
            try require(error.localizedDescription.contains("无法读取"),
                        "invalid Word input fails with a Chinese explanation")
        }

        let exportURL = root.appendingPathComponent("export.md")
        let legacyURL = root.appendingPathComponent("legacy.md")
        let legacyBefore = try Data(contentsOf: legacyURL)
        let (legacyModel, legacyWindow) = try await openTestDocument(legacyURL)
        try await check(legacyWindow, """
            const limit = performance.now() + 4000;
            while (document.querySelector('[data-render-pending]') && performance.now() < limit) {
                await new Promise(resolve => setTimeout(resolve, 40));
            }
            const flow = document.querySelector('svg[data-legacy-diagram=flow]');
            const sequence = document.querySelector('svg[data-legacy-diagram=sequence]');
            const alias = document.querySelector('svg[data-legacy-diagram=flowchart]');
            if (!flow || !sequence || !alias) return false;
            document.querySelector('.rendered-fence .block-source').click();
            const block = document.querySelector('.rendered-fence');
            return flow.textContent.includes('审稿通过') && sequence.textContent.includes('写入工作区')
              && alias.textContent.includes('准备') && !block.querySelector('pre').hidden
              && block.querySelector('code').textContent.includes('check(yes,right)->publish');
            """, "native bundled renderers draw old Markdown diagrams and the original fence opens for editing")
        try await saveTestDocument(legacyModel, to: legacyURL, operation: .saveOperation)
        let legacySaved = try Data(contentsOf: legacyURL)
        try require(legacySaved == legacyBefore, "saving rendered legacy diagrams preserves original UTF-8 BOM, CRLF, fences and code")
        let legacyHTML = root.appendingPathComponent("旧图表离线示例.html")
        try await legacyWindow.writeExport(.html, to: legacyHTML)
        let legacyExport = try String(contentsOf: legacyHTML, encoding: .utf8)
        try require(legacyExport.contains("data-legacy-diagram=\"flow\"")
                    && legacyExport.contains("data-legacy-diagram=\"sequence\"")
                    && legacyExport.contains("data-legacy-diagram=\"flowchart\"")
                    && !legacyExport.contains("sequence-diagram-raphael-min.js"),
                    "standalone HTML exports both legacy SVG types without depending on any scripts")
        let (exportModel, exportWindow) = try await openTestDocument(exportURL)
        let beforeExport = try Data(contentsOf: exportURL)
        try await check(exportWindow, """
            window.moshu.mode();
            const field = document.querySelector('#markdown');
            field.value += '\\n仅出现在未保存源码中的一句。\\n';
            field.dispatchEvent(new Event('input', { bubbles: true }));
            return !document.querySelector('#source').hidden;
            """, "source editing leaves behind an unsaved exportable sentence")
        let exportedHTML = root.appendingPathComponent("离线验证.html")
        let exportedPDF = root.appendingPathComponent("离线验证.pdf")
        try await exportWindow.writeExport(.html, to: exportedHTML)
        let html = try String(contentsOf: exportedHTML, encoding: .utf8)
        try require(html.contains("data:font/woff2;base64,") && html.contains("data:image/png;base64,")
                    && html.contains("<svg") && html.contains("仅出现在未保存源码中的一句。")
                    && !html.contains("moshu-image://") && !html.contains("mose-asset:") && !html.contains("放大查看"),
                    "standalone HTML embeds a local image, Mermaid and KaTeX, including unsaved source changes")
        try await exportWindow.writeExport(.pdf, to: exportedPDF)
        guard let pdf = PDFDocument(url: exportedPDF) else { throw CocoaError(.fileReadCorruptFile) }
        let searchableText = (pdf.string ?? "").precomposedStringWithCompatibilityMapping
            .replacingOccurrences(of: "⻚", with: "页").filter { !$0.isWhitespace }
        try require(pdf.pageCount > 1 && searchableText.contains("末页内容必须保留") &&
                    searchableText.contains("仅出现在未保存源码中的一句"),
                    "A4 PDF is paginated and keeps selectable text through the final page")
        let afterExport = try Data(contentsOf: exportURL)
        try require(afterExport == beforeExport && exportModel.isDocumentEdited,
                    "HTML and PDF export do not save or alter the original Markdown")

        let rasterURL = root.appendingPathComponent("raster.md")
        let (rasterModel, rasterWindow) = try await openTestDocument(rasterURL)
        let beforeRaster = try Data(contentsOf: rasterURL)
        try await check(rasterWindow, """
            window.moshu.mode();
            const field = document.querySelector('#markdown');
            field.value += '\\n## 末段：仅在未保存的草稿中\\n\\n![末段标记](./raster-bottom.png)\\n';
            field.dispatchEvent(new Event('input', { bubbles: true }));
            return !document.querySelector('#source').hidden;
            """, "image export has an unsaved final block")
        try await rasterWindow.writeExport(.png, to: root.appendingPathComponent("PNG长图实测.png"), rasterWidth: 960)
        try await rasterWindow.writeExport(.jpeg, to: root.appendingPathComponent("JPG长图实测.jpg"), rasterWidth: 960)
        try require(try Data(contentsOf: rasterURL) == beforeRaster && rasterModel.isDocumentEdited,
                    "native PNG and JPG export keep the source file and unsaved editing state")

        let compatURL = root.appendingPathComponent("compat.md")
        let compatBytes = try Data(contentsOf: compatURL)
        let (compatModel, compatWindow) = try await openTestDocument(compatURL)
        try await check(compatWindow, """
            const alerts = [...document.querySelectorAll('.tiptap .mose-alert')];
            const highlighted = [...document.querySelectorAll('.tiptap mark')];
            return alerts.map(node => node.dataset.moseAlert).join(',') === 'note,tip,important,warning,caution'
              && alerts.map(node => node.querySelector('.mose-alert-title').textContent).join(',') === '说明,提示,重要,警告,谨慎'
              && alerts[0].querySelectorAll('.mose-alert-body li').length === 2
              && !!alerts[0].querySelector('.mose-alert-body .katex')
              && highlighted.length === 1 && highlighted[0].textContent === '这一段'
              && document.querySelector('.tiptap code')?.textContent === '==代码示例==';
            """, "five localized callouts keep structured content and only real highlight syntax is styled")
        try await check(compatWindow, """
            window.moshu.findOpen();
            const query = document.querySelector('#find-query');
            query.value = '写完';
            query.dispatchEvent(new Event('input', { bubbles: true }));
            document.querySelector('#find-replacement').value = '已校对';
            document.querySelector('#find-all').click();
            return document.querySelector('[data-mose-alert=tip] .mose-alert-body').textContent === '已校对再切回正文。';
            """, "rich Replace All edits text inside the callout")
        try await saveTestDocument(compatModel, to: compatURL, operation: .saveOperation)
        let originalCompat = String(decoding: compatBytes, as: UTF8.self)
        let expectedCompat = Data(originalCompat.replacingOccurrences(of: "写完", with: "已校对").utf8)
        let savedCompat = try Data(contentsOf: compatURL)
        try require(savedCompat == expectedCompat, "editing a callout only changes its selected text, keeping all source markers, UTF-8 BOM and CRLF")
        let compatHTML = root.appendingPathComponent("兼容写法.html")
        try await compatWindow.writeExport(.html, to: compatHTML)
        let renderedCompat = try String(contentsOf: compatHTML, encoding: .utf8)
        try require(renderedCompat.contains("data-mose-alert=\"tip\"") && renderedCompat.contains("<mark>这一段</mark>")
                    && renderedCompat.contains("已校对再切回正文。") && renderedCompat.contains("==代码示例=="),
                    "standalone HTML preserves callout and highlight rendering")
        try await compatWindow.writeExport(.wordDocument, to: root.appendingPathComponent("兼容写法.docx"))

        let tocURL = root.appendingPathComponent("navigation.md")
        let tocBytes = try Data(contentsOf: tocURL)
        let (tocModel, tocWindow) = try await openTestDocument(tocURL)
        try await check(tocWindow, """
            await new Promise(resolve => requestAnimationFrame(resolve));
            const links = [...document.querySelectorAll('.mose-toc:first-of-type a')];
            const subs = [...document.querySelectorAll('.tiptap sub')].map(node => node.textContent);
            return links.length === 4 && decodeURIComponent(links[3].getAttribute('href')) === '#核对-2'
              && subs.join(',') === '2,long text' && document.querySelector('.tiptap sup:not([data-footnote])')?.textContent === '2'
              && document.querySelector('.tiptap s')?.textContent === '已删除'
              && document.querySelector('.tiptap code')?.textContent === 'H~2~O';
            """, "TOC links disambiguate repeated headings; subscript and superscript coexist with code and strikethrough")
        try await check(tocWindow, """
            window.moshu.reading();
            if (document.querySelector('.tiptap').isContentEditable) return false;
            window.moshu.mode();
            window.moshu.findOpen();
            const query = document.querySelector('#find-query');
            query.value = '核对项';
            query.dispatchEvent(new Event('input', { bubbles: true }));
            const locked = document.querySelector('#markdown').readOnly
              && document.querySelector('#find-all').disabled;
            window.moshu.reading();
            document.querySelector('#find-replacement').value = '复核项';
            document.querySelector('#find-all').click();
            return locked && window.moshu.text().includes('### 二级复核项');
            """, "read mode locks rich and source editing and restores Replace All on exit")
        let tocHTML = root.appendingPathComponent("目录验收.html")
        try await tocWindow.writeExport(.html, to: tocHTML)
        let htmlTOC = try String(contentsOf: tocHTML, encoding: .utf8)
        try require(htmlTOC.contains("id=\"核对-2\"") && htmlTOC.contains("二级复核项")
                    && htmlTOC.contains("href=\"#%E6%A0%B8%E5%AF%B9-2\"") && htmlTOC.contains("<sub>2</sub>"),
                    "export from source mode rebuilds TOC links for current unsaved headings")
        try await tocWindow.writeExport(.wordDocument, to: root.appendingPathComponent("目录验收.docx"))
        try await saveTestDocument(tocModel, to: tocURL, operation: .saveOperation)
        let savedTOC = try Data(contentsOf: tocURL)
        try require(savedTOC == Data(String(decoding: tocBytes, as: UTF8.self).replacingOccurrences(of: "核对项", with: "复核项").utf8),
                    "TOC and typographic scripts survive a BOM and CRLF round trip")

        if let converter = DocumentConversion.findPandoc() {
            try DocumentConversion.verify(converter)
            let exports = root.appendingPathComponent("格式转换", isDirectory: true)
            try FileManager.default.createDirectory(at: exports, withIntermediateDirectories: false)
            var output: [URL] = []
            for ext in ["epub", "odt", "tex"] {
                guard let format = DocumentConversion.formats.first(where: { $0.extension == ext }) else {
                    throw CocoaError(.fileReadCorruptFile)
                }
                let target = exports.appendingPathComponent("离线转换." + ext)
                try await exportWindow.writeConverted(converter, format: format, to: target)
                output.append(target)
            }
            let imported = try DocumentConversion.importFile(converter, source: output[1], destination: exports)
            let markdown = try String(contentsOf: imported, encoding: .utf8)
            let resources = imported.deletingLastPathComponent().appendingPathComponent("assets", isDirectory: true)
            let files = FileManager.default.enumerator(atPath: resources.path)?.allObjects as? [String] ?? []
            try require(markdown.contains("仅出现在未保存源码中的一句。") && markdown.contains("assets/")
                        && files.filter { $0.hasSuffix(".png") }.count >= 2
                        && markdown.contains("离线阅读") && markdown.contains(#"\rightarrow"#),
                        "native ODT round trip preserves unsaved text, images, the table and rendered chemistry")
            let tex = try String(contentsOf: output[2], encoding: .utf8)
            try require(tex.contains("mose-assets/embedded-") && tex.contains(#"\int"#)
                        && !tex.contains("data:image") && ((try? Data(contentsOf: exportURL)) == beforeExport),
                        "native LaTeX export keeps the formula and portable image references without saving the source")
        } else {
            print("SKIP optional document conversion: Pandoc is not installed")
        }

        let themeSource = root.appendingPathComponent("technical.md")
        let (_, themeWindow) = try await openTestDocument(themeSource)
        let css = try String(contentsOf: root.appendingPathComponent("appearance.css"), encoding: .utf8)
        try await check(themeWindow, """
            window.moshu.appearanceOpen();
            window.moshu.appearanceImport('墨色迁移测试.css', css);
            const dialog = document.querySelector('#appearance-dialog');
            for (const [selector, value] of [['#appearance-mode','light'],['#appearance-size','20']]) {
              const control = dialog.querySelector(selector);
              control.value = value;
              control.dispatchEvent(new Event('input', { bubbles: true }));
            }
            const styled = dialog.querySelector('#appearance-exports');
            styled.checked = true;
            styled.dispatchEvent(new Event('input', { bubbles: true }));
            const preview = getComputedStyle(document.querySelector('.tiptap h1')).color;
            dialog.querySelector('#appearance-apply').click();
            return preview === 'rgb(110, 50, 36)' && !dialog.open;
            """, "native editor previews and commits a compatible CSS theme", arguments: ["css": css])
        let profile = root.appendingPathComponent("appearance/Appearance.json")
        let clock = ContinuousClock()
        let deadline = clock.now.advanced(by: .seconds(5))
        while !FileManager.default.fileExists(atPath: profile.path), clock.now < deadline {
            try await Task.sleep(for: .milliseconds(30))
        }
        let savedAppearance = try String(contentsOf: profile, encoding: .utf8)
        try require(savedAppearance.contains("墨色迁移测试"), "native appearance settings are saved to disk")
        let copy = root.appendingPathComponent("主题复核.md")
        let themeBefore = try Data(contentsOf: themeSource)
        try themeBefore.write(to: copy)
        let (_, styledWindow) = try await openTestDocument(copy)
        try await check(styledWindow, """
            return getComputedStyle(document.querySelector('.tiptap h1')).color === 'rgb(110, 50, 36)'
                && getComputedStyle(document.querySelector('.tiptap')).fontSize === '20px'
                && getComputedStyle(document.querySelector('#format-toggle')).backgroundColor !== 'rgb(255, 0, 255)';
            """, "a new native document inherits the theme without restyling app controls")
        let themeHTML = root.appendingPathComponent("主题实测.html")
        let themePDF = root.appendingPathComponent("主题实测.pdf")
        let themePNG = root.appendingPathComponent("主题实测.png")
        try await styledWindow.writeExport(.html, to: themeHTML)
        try await styledWindow.writeExport(.pdf, to: themePDF)
        try await styledWindow.writeExport(.png, to: themePNG)
        let themeMarkup = try String(contentsOf: themeHTML, encoding: .utf8)
        try require(themeMarkup.contains("--paper-focus:#6e3224") && !themeMarkup.contains("example.invalid")
                    && (PDFDocument(url: themePDF)?.pageCount ?? 0) > 0
                    && NSImage(contentsOf: themePNG) != nil && (try? Data(contentsOf: copy)) == themeBefore,
                    "the optional appearance reaches offline HTML, PDF and PNG without changing the source")

        let failure = MoshuDocument()
        var rejected = false
        do {
            try failure.read(from: Data([0xff, 0xfe, 0xfd]), ofType: "Markdown")
        } catch {
            rejected = true
        }
        try require(rejected, "non-UTF-8 input is rejected without replacement or modification")
    }

    private func require(_ condition: Bool, _ title: String) throws {
        guard condition else {
            throw NSError(domain: "MoshuSmoke", code: 1, userInfo: [NSLocalizedDescriptionKey: title])
        }
        print("PASS \(title)")
    }

    private func openTestDocument(_ url: URL) async throws -> (MoshuDocument, EditorWindow) {
        let controller = NSDocumentController.shared
        let type = try controller.typeForContents(of: url)
        let document = try controller.makeDocument(withContentsOf: url, ofType: type)
        guard let model = document as? MoshuDocument else {
            throw NSError(domain: "MoshuSmoke", code: 3, userInfo: [NSLocalizedDescriptionKey: "type \(type) did not resolve to MoshuDocument"])
        }
        print("PASS AppKit resolves .md to \(type)")
        controller.addDocument(model)
        model.makeWindowControllers()
        model.showWindows()
        guard let window = model.windowControllers.first as? EditorWindow else {
            throw NSError(domain: "MoshuSmoke", code: 2, userInfo: [NSLocalizedDescriptionKey: "missing native window"])
        }
        let clock = ContinuousClock()
        let deadline = clock.now.advanced(by: .seconds(10))
        while !window.ready && clock.now < deadline { try await Task.sleep(for: .milliseconds(30)) }
        try require(window.ready, "native window received bundled editor ready message")
        return (model, window)
    }

    private func saveTestDocument(_ model: MoshuDocument, to url: URL,
                                  operation: NSDocument.SaveOperationType) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            model.save(to: url, ofType: model.fileType ?? NSDocumentController.shared.defaultType ?? "net.daringfireball.markdown", for: operation) { error in
                if let error { continuation.resume(throwing: error) }
                else { continuation.resume() }
            }
        }
    }

    private func check(_ window: EditorWindow, _ script: String, _ title: String,
                       arguments: [String: Any] = [:]) async throws {
        let result: Bool = try await withCheckedThrowingContinuation { continuation in
            window.run(script, arguments) { result in
                if case .failure(let error) = result,
                   let message = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String {
                    fputs("\(title): \(message)\n", stderr)
                }
                continuation.resume(with: result.map { $0 as? Bool == true })
            }
        }
        try require(result, title)
    }
}
