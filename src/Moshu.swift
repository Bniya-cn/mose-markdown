import AppKit
import WebKit
import UniformTypeIdentifiers

private let bridgeName = "documentBridge"

private enum AppearanceStore {
    static var file: URL {
        #if SMOKE_TEST
        if let root = ProcessInfo.processInfo.environment["MOSE_APPEARANCE_TEST_DIR"] {
            return URL(fileURLWithPath: root, isDirectory: true).appendingPathComponent("Appearance.json")
        }
        #endif
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return support.appendingPathComponent("墨色/Appearance.json")
    }

    static func read() -> String {
        let url = file
        guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 3 * 1024 * 1024,
              let data = try? Data(contentsOf: url),
              (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else { return "{}" }
        return String(decoding: data, as: UTF8.self)
    }

    static func write(_ json: String) throws {
        let data = Data(json.utf8)
        guard data.count <= 3 * 1024 * 1024, (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else {
            throw CocoaError(.fileWriteUnknown)
        }
        let url = file
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url, options: .atomic)
    }
}

final class MoseDocumentController: NSDocumentController {
    override func beginOpenPanel(_ openPanel: NSOpenPanel, forTypes inTypes: [String]?,
                                 completionHandler: @escaping (Int) -> Void) {
        openPanel.title = "打开 Markdown"
        openPanel.prompt = "打开"
        openPanel.message = "选择要在墨色中打开的 Markdown 文档。"
        super.beginOpenPanel(openPanel, forTypes: inTypes, completionHandler: completionHandler)
    }
}

@objc(MoshuDocument)
final class MoshuDocument: NSDocument {
    private(set) var markdown = ""
    private var savedMarkdown = ""
    private var originalBytes = Data()
    private var lineEnding = "\n"
    private var hasBOM = false
    let draftID = UUID()
    private(set) var recovered: DraftRecord?
    private var draftWork: DispatchWorkItem?
    private var hasCheckpoint = false
    var assetSource: URL? { fileURL ?? recovered?.path.map { URL(fileURLWithPath: $0) } }
    private var editorWindow: EditorWindow? { windowControllers.first as? EditorWindow }

    override class var autosavesInPlace: Bool { false }

    override func defaultDraftName() -> String { "未命名" }

    override func prepareSavePanel(_ savePanel: NSSavePanel) -> Bool {
        guard super.prepareSavePanel(savePanel) else { return false }
        savePanel.title = "保存 Markdown"
        savePanel.prompt = "保存"
        savePanel.nameFieldLabel = "文件名："
        return true
    }


    override func read(from data: Data, ofType typeName: String) throws {
        let bom = Data([0xEF, 0xBB, 0xBF])
        hasBOM = data.starts(with: bom)
        let body = hasBOM ? data.dropFirst(3) : data[...]
        guard let value = String(data: body, encoding: .utf8) else {
            throw NSError(domain: NSCocoaErrorDomain, code: NSFileReadInapplicableStringEncodingError,
                          userInfo: [NSLocalizedDescriptionKey: "墨色无法打开这份文件：它不是 UTF-8 文本。"])
        }
        let singleNewline = value.replacingOccurrences(of: "\r\n", with: "")
        if value.contains("\r\n") && !singleNewline.contains("\n") && !singleNewline.contains("\r") {
            lineEnding = "\r\n"
        } else if value.contains("\r") && !value.contains("\n") {
            lineEnding = "\r"
        } else {
            lineEnding = "\n"
        }
        originalBytes = data
        markdown = value.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        savedMarkdown = markdown
    }

    override func data(ofType typeName: String) throws -> Data {
        if markdown == savedMarkdown { return originalBytes }
        let body = Data(markdown.replacingOccurrences(of: "\n", with: lineEnding).utf8)
        return hasBOM ? Data([0xEF, 0xBB, 0xBF]) + body : body
    }

    override func makeWindowControllers() {
        let controller = EditorWindow(markdownDocument: self)
        addWindowController(controller)
    }

    func edited(_ text: String) {
        guard text != markdown else { return }
        markdown = text
        updateChangeCount(text == savedMarkdown ? .changeCleared : .changeDone)
        if text == savedMarkdown { checkpointDraft(); return }
        guard draftWork == nil else { return }
        let pending = DispatchWorkItem { [weak self] in self?.checkpointDraft() }
        draftWork = pending
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(500), execute: pending)
    }

    func restore(_ draft: DraftRecord) {
        recovered = draft
        displayName = "恢复副本 - " + (draft.name as NSString).deletingPathExtension
        edited(draft.text)
    }

    private func checkpointDraft() {
        draftWork?.cancel()
        draftWork = nil
        do {
            if markdown == savedMarkdown {
                if hasCheckpoint { try DraftStore.application.remove(draftID) }
                hasCheckpoint = false
                return
            }
            let record = DraftRecord(id: draftID, name: fileURL?.lastPathComponent ?? recovered?.name ?? ((displayName ?? "未命名") + ".md"),
                                     path: assetSource?.path, text: markdown, updated: Date().timeIntervalSince1970 * 1000)
            try DraftStore.application.write(record)
            hasCheckpoint = true
            if let recovered { try DraftStore.application.remove(recovered.id, ifUpdated: recovered.updated) }
        } catch {
            editorWindow?.run("window.moshu.recoveryProblem('无法写入本地草稿。请尽快保存文档。')")
        }
    }

    private func clearDraft() {
        draftWork?.cancel()
        draftWork = nil
        if hasCheckpoint { try? DraftStore.application.remove(draftID) }
        if let recovered { try? DraftStore.application.remove(recovered.id, ifUpdated: recovered.updated) }
        hasCheckpoint = false
    }

    override func close() {
        clearDraft()
        super.close()
    }

    override func save(to url: URL, ofType typeName: String, for saveOperation: NSDocument.SaveOperationType,
                       completionHandler: @escaping (Error?) -> Void) {
        guard let editorWindow, editorWindow.ready else {
            saveCurrent(to: url, type: typeName, operation: saveOperation, completion: completionHandler)
            return
        }
        editorWindow.run("return window.moshu.text()") { result in
            switch result {
            case .success(let value as String):
                self.edited(value)
                self.saveCurrent(to: url, type: typeName, operation: saveOperation, completion: completionHandler)
            case .failure(let error):
                completionHandler(error)
            default:
                completionHandler(CocoaError(.fileWriteUnknown))
            }
        }
    }

    private func saveCurrent(to url: URL, type: String, operation: NSDocument.SaveOperationType,
                             completion: @escaping (Error?) -> Void) {
        if operation == .saveOperation,
           fileURL?.resolvingSymlinksInPath().standardizedFileURL.path == url.resolvingSymlinksInPath().standardizedFileURL.path,
           (try? Data(contentsOf: url)) != originalBytes {
            completion(NSError(domain: "MoseDocumentSave", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "文件在磁盘上已更改或移走。请使用「另存为」保留墨色中的编辑。"
            ]))
            return
        }
        let snapshot = markdown
        do { try ImageAttachment.copy(from: assetSource, to: url, markdown: snapshot) }
        catch { completion(error); return }
        let bytes = try? data(ofType: type)
        let previous = operation == .saveToOperation ? nil : HistoryStore.readBeforeSave(url)
        super.save(to: url, ofType: type, for: operation) { error in
            if error == nil, operation != .saveToOperation, let bytes {
                if previous != bytes {
                    do { try HistoryStore.application.remember(url, previous: previous, current: bytes) }
                    catch {
                        self.editorWindow?.run("window.moshu.historyProblem('文档已保存，但无法记录版本历史。')")
                    }
                }
                self.savedMarkdown = snapshot
                self.originalBytes = bytes
                if self.markdown == snapshot {
                    self.updateChangeCount(.changeCleared)
                    self.clearDraft()
                } else {
                    self.checkpointDraft()
                }
                self.editorWindow?.run("window.moshu.committed(text, name)", [
                    "text": snapshot, "name": url.lastPathComponent,
                ])
                self.editorWindow?.refreshWorkspaceSelection(url)
            }
            completion(error)
        }
    }
}

private final class LocalImages: NSObject, WKURLSchemeHandler {
    weak var document: MoshuDocument?

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url,
              let encoded = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath,
              let resource = readDocumentImage(document?.assetSource, encoded: String(encoded.dropFirst())) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        task.didReceive(URLResponse(url: url, mimeType: resource.mime, expectedContentLength: resource.data.count, textEncodingName: nil))
        task.didReceive(resource.data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

private final class MessageRelay: NSObject, WKScriptMessageHandler {
    weak var receiver: EditorWindow?

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let payload = message.body as? [String: Any] else { return }
        receiver?.received(payload)
    }
}

final class EditorWindow: NSWindowController, WKNavigationDelegate {
    private let page: WKWebView
    private let relay = MessageRelay()
    private let images = LocalImages()
    private var imageSaveCompletion: ((Bool) -> Void)?
    private var insertingImages = false
    private(set) var ready = false
    private(set) var workspace: WorkspaceSnapshot?
    private var workspaceBusy = false
    private var batchImportBusy = false
    private var searchTask: Task<WorkspaceSearchReply?, Never>?
    private var searchRequest = 0
    private var afterReady: (() -> Void)?

    init(markdownDocument: MoshuDocument) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(images, forURLScheme: "moshu-image")
        config.userContentController.add(relay, name: bridgeName)
        page = WKWebView(frame: .zero, configuration: config)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1050, height: 740),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.minSize = NSSize(width: 520, height: 390)
        window.tabbingMode = .disallowed
        window.contentView = page
        window.center()
        super.init(window: window)
        images.document = markdownDocument
        relay.receiver = self
        page.navigationDelegate = self
        guard let entry = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "Web") else {
            preconditionFailure("Missing bundled editor")
        }
        page.loadFileURL(entry, allowingReadAccessTo: entry.deletingLastPathComponent())
        window.makeFirstResponder(page)
    }

    required init?(coder: NSCoder) { nil }

    func run(_ script: String, _ arguments: [String: Any] = [:],
             completion: ((Result<Any, Error>) -> Void)? = nil) {
        page.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page, completionHandler: completion)
    }

    func received(_ payload: [String: Any]) {
        guard let model = document as? MoshuDocument, let action = payload["action"] as? String else { return }
        switch action {
        case "ready":
            run("window.moshu.appearanceLoad(JSON.parse(appearance)); return window.moshu.load(text, name)", [
                "text": model.markdown, "name": model.fileURL?.lastPathComponent ?? ((model.displayName ?? "未命名") + ".md"),
                "appearance": AppearanceStore.read(),
            ]) { [weak self] result in
                switch result {
                case .success:
                    self?.ready = true
                    self?.syncWorkspace()
                    self?.showDrafts(reveal: false)
                    if model.recovered != nil {
                        self?.run("window.moshu.committed('', name)", ["name": (model.displayName ?? "恢复副本") + ".md"])
                    }
                    let pending = self?.afterReady
                    self?.afterReady = nil
                    pending?()
                case .failure(let error): self?.window?.presentError(error)
                }
            }
        case "edit":
            if let text = payload["text"] as? String { model.edited(text) }
        case "save": model.save(nil)
        case "open": NSDocumentController.shared.openDocument(nil)
        case "imagePick", "imageInsert":
            if let id = payload["id"] as? Int {
                insertImages(id, selected: action == "imagePick" ? nil : payload["images"] as? [[String: String]] ?? [])
            }
        case "appearancePick": chooseAppearanceTheme()
        case "appearanceSave":
            if let value = payload["value"] as? String {
                do {
                    try AppearanceStore.write(value)
                    let editors = NSDocumentController.shared.documents.flatMap(\.windowControllers).compactMap { $0 as? EditorWindow }
                    for item in editors where item.ready {
                        item.run("window.moshu.appearanceLoad(JSON.parse(profile))", ["profile": value])
                    }
                } catch {
                    run("window.moshu.appearanceLoad(JSON.parse(profile))", ["profile": AppearanceStore.read()])
                    window?.presentError(error)
                }
            }
        case "openReferenceURL":
            if let value = payload["url"] as? String, let url = URL(string: value),
               let scheme = url.scheme?.lowercased(),
               (["http", "https"].contains(scheme) && url.host?.isEmpty == false)
                    || (scheme == "mailto" && !url.path.isEmpty) {
                NSWorkspace.shared.open(url)
            }
        case "openLinkedMarkdown":
            if let path = payload["path"] as? String, path.utf16.count <= 4096,
               let fragment = payload["fragment"] as? String, fragment.utf16.count <= 1000 {
                do {
                    let url = try WorkspaceSnapshot.resolveLinkedMarkdown(from: model.fileURL, encodedPath: path, workspace: workspace)
                    openDocumentTarget(url, workspace: workspace, fragment: fragment)
                } catch {
                    run("window.moshu.linkNotice(message)", ["message": error.localizedDescription])
                }
            }
        case "draftList": showDrafts()
        case "recoverDraft", "discardDraft":
            if let value = payload["id"] as? String, let id = UUID(uuidString: value) {
                handleDraft(id, restoring: action == "recoverDraft")
            }
        case "workspacePick": chooseWorkspace()
        case "workspaceRefresh":
            if let root = workspace?.root { indexWorkspace(root, reveal: false) }
        case "workspaceSearch":
            if let number = payload["request"] as? Int, let phrase = payload["query"] as? String {
                searchWorkspace(phrase, request: number, caseSensitive: payload["caseSensitive"] as? Bool ?? false,
                                wholeWord: payload["wholeWord"] as? Bool ?? false, regex: payload["regex"] as? Bool ?? false)
            }
        case "workspaceOpen":
            if let id = payload["id"] as? String {
                openWorkspaceFile(id, hit: payload["line"] == nil ? nil : payload)
            }
        case "historyList": showHistory()
        case "historyRead", "historyCopy":
            if let raw = payload["id"] as? String, let id = UUID(uuidString: raw) {
                versionAction(id, copying: action == "historyCopy")
            }
        default: break
        }
    }

    private func searchWorkspace(_ phrase: String, request: Int, caseSensitive: Bool, wholeWord: Bool, regex: Bool) {
        searchTask?.cancel()
        searchRequest = request
        guard let workspace else { return }
        var edits: [String: String] = [:]
        for doc in NSDocumentController.shared.documents.compactMap({ $0 as? MoshuDocument }) where doc.isDocumentEdited {
            if let url = doc.fileURL { edits[url.resolvingSymlinksInPath().standardizedFileURL.path] = doc.markdown }
        }
        let unsaved = edits
        let next = Task.detached(priority: .userInitiated) {
            workspace.search(phrase, caseSensitive: caseSensitive, wholeWord: wholeWord, regex: regex, unsaved: unsaved)
        }
        searchTask = next
        Task { [weak self] in
            guard let reply = await next.value, let self, self.searchRequest == request else { return }
            var result = reply.display
            result["request"] = request
            self.run("window.moshu.workspaceSearchResults(output)", ["output": result])
        }
    }

    func showHistory() {
        guard ready else { return }
        let output: [String: Any]
        if let url = (document as? MoshuDocument)?.fileURL {
            do {
                let entries = try HistoryStore.application.versions(for: url).reversed().map(\.display)
                output = ["name": url.lastPathComponent, "entries": entries]
            } catch {
                output = ["name": url.lastPathComponent, "entries": [], "message": "暂时无法读取版本历史。"]
            }
        } else {
            output = ["entries": [], "message": "先保存这份文档，以后保存的版本会在这里。"]
        }
        run("window.moshu.historyLoad(output)", ["output": output])
    }

    private func versionAction(_ id: UUID, copying: Bool) {
        guard let source = (document as? MoshuDocument)?.fileURL,
              let version = try? HistoryStore.application.versions(for: source).first(where: { $0.id == id }) else {
            showHistory()
            return
        }
        if !copying {
            if let text = version.sourceText {
                run("window.moshu.historyPreview(id, text)", ["id": id.uuidString, "text": text])
            }
            return
        }
        guard let window else { return }
        let panel = NSSavePanel()
        panel.title = "另存历史副本"
        panel.prompt = "另存副本"
        panel.nameFieldLabel = "文件名："
        panel.directoryURL = source.deletingLastPathComponent()
        panel.nameFieldStringValue = source.deletingPathExtension().lastPathComponent + "-历史副本"
        panel.allowedContentTypes = [UTType(filenameExtension: source.pathExtension) ?? .plainText]
        panel.beginSheetModal(for: window) { result in
            guard result == .OK, let target = panel.url else { return }
            do {
                try version.bytes.write(to: target, options: .withoutOverwriting)
                NSDocumentController.shared.openDocument(withContentsOf: target, display: true) { _, _, _ in }
            } catch { window.presentError(error) }
        }
    }

    func showDrafts(reveal: Bool = true) {
        if !ready {
            if reveal { afterReady = { [weak self] in self?.showDrafts() } }
            return
        }
        let active = Set(NSDocumentController.shared.documents.compactMap { $0 as? MoshuDocument }
            .flatMap { [$0.draftID, $0.recovered?.id].compactMap { $0 } })
        let list = DraftStore.application.all().filter { !active.contains($0.id) }
        run("window.moshu.recoveryLoad(rows, reveal)", ["rows": list.map(\.display), "reveal": reveal])
    }

    private func handleDraft(_ id: UUID, restoring: Bool) {
        let controller = NSDocumentController.shared
        guard !controller.documents.compactMap({ $0 as? MoshuDocument }).contains(where: { $0.draftID == id || $0.recovered?.id == id }),
              let draft = DraftStore.application.read(id) else { showDrafts(reveal: false); return }
        if restoring {
            do {
                guard let type = controller.defaultType,
                      let model = try controller.makeUntitledDocument(ofType: type) as? MoshuDocument else {
                    throw CocoaError(.fileReadUnknown)
                }
                model.restore(draft)
                controller.addDocument(model)
                model.makeWindowControllers()
                model.showWindows()
                showDrafts(reveal: false)
            } catch { window?.presentError(error) }
        } else if let window {
            let alert = NSAlert()
            alert.messageText = "删除这份本地草稿？"
            alert.informativeText = draft.name
            alert.addButton(withTitle: "取消")
            alert.addButton(withTitle: "删除草稿")
            alert.beginSheetModal(for: window) { [weak self] result in
                if result == .alertSecondButtonReturn {
                    try? DraftStore.application.remove(draft.id, ifUpdated: draft.updated)
                }
                self?.showDrafts(reveal: false)
            }
        }
    }

    func exportDocument(_ format: UTType) {
        guard ready, let window else { return }
        Task {
            do {
                var width = 820
                if format == .png || format == .jpeg {
                    let result: Any = try await withCheckedThrowingContinuation { continuation in
                        run("return await window.moshu.rasterWidth()") { continuation.resume(with: $0) }
                    }
                    guard let selected = result as? Int, (480...1600).contains(selected) else { return }
                    width = selected
                }
                try await chooseExportTarget(format, width: width, window: window)
            } catch { window.presentError(error) }
        }
    }

    private func chooseExportTarget(_ format: UTType, width: Int, window: NSWindow) async throws {
        let save = NSSavePanel()
        let labels: [UTType: String] = [.wordDocument: "Word（.docx）", .pdf: "PDF", .png: "PNG 图片", .jpeg: "JPG 图片"]
        let label = labels[format] ?? "HTML"
        save.title = "导出 " + label
        save.prompt = "导出"
        save.nameFieldLabel = "文件名："
        save.allowedContentTypes = [format]
        save.nameFieldStringValue = document?.fileURL?.deletingPathExtension().lastPathComponent ?? document?.displayName ?? "未命名"
        let result = await save.beginSheetModal(for: window)
        if result == .OK, let target = save.url { try await writeExport(format, to: target, rasterWidth: width) }
    }

    func writeExport(_ format: UTType, to target: URL, rasterWidth: Int = 820) async throws {
        let source = (document as? MoshuDocument)?.assetSource
        let snapshot: Any = try await withCheckedThrowingContinuation { continuation in
            run("return await window.moshu.exportSnapshot()") { result in
                continuation.resume(with: result)
            }
        }
        if format == .wordDocument {
            guard let values = snapshot as? [String: Any], let paths = values["assets"] as? [String] else {
                throw CocoaError(.fileWriteUnknown)
            }
            var budget = 32 * 1024 * 1024
            let assets = paths.map { path -> String in
                guard budget > 0, let image = readDocumentImage(source, encoded: path),
                      image.data.count <= budget else { return "" }
                budget -= image.data.count
                return "data:" + image.mime + ";base64," + image.data.base64EncodedString()
            }
            let encoded: Any = try await withCheckedThrowingContinuation { continuation in
                run("return await window.moshu.exportWord(snapshot, assets)",
                    ["snapshot": values, "assets": assets]) { result in continuation.resume(with: result) }
            }
            guard let base64 = encoded as? String, let bytes = Data(base64Encoded: base64) else {
                throw CocoaError(.fileWriteUnknown)
            }
            try bytes.write(to: target, options: .atomic)
            return
        }
        let html = try DocumentExport.html(snapshot: snapshot, source: source)
        if format == .pdf { try await PDFExport().write(html, to: target) }
        else if format == .png || format == .jpeg { try await PDFExport().writeImage(html, format: format, width: rasterWidth, to: target) }
        else { try Data(html.utf8).write(to: target, options: .atomic) }
    }

    func openQuickPicker() {
        if ready { run("window.moshu.quickOpen()") }
        else { afterReady = { [weak self] in self?.openQuickPicker() } }
    }

    private func chooseAppearanceTheme() {
        guard let window else { return }
        Task {
            let panel = NSOpenPanel()
            panel.title = "导入正文 CSS 主题"
            panel.prompt = "预览"
            panel.allowedContentTypes = [UTType(filenameExtension: "css") ?? .plainText]
            guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else { return }
            guard let info = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]), info.isRegularFile == true,
                  let size = info.fileSize, size <= 256 * 1024 else {
                run("window.moshu.appearanceError('请选择 256 KiB 以内的 UTF-8 CSS 文件。')")
                return
            }
            guard let text = try? String(contentsOf: url, encoding: .utf8) else {
                run("window.moshu.appearanceError('这个文件不是有效的 UTF-8 CSS。')")
                return
            }
            run("window.moshu.appearanceImport(name, css)", ["name": url.lastPathComponent, "css": text])
        }
    }

    private func insertImages(_ id: Int, selected: [[String: String]]?) {
        guard let window, let model = document as? MoshuDocument else { return }
        guard !insertingImages else {
            run("window.moshu.imageComplete(result)", ["result": ["id": id, "message": "当前正在处理图片，请稍后再试。"]])
            return
        }
        insertingImages = true
        Task {
            var added: [[String: String]] = []
            var skipped = 0
            var message = ""
            defer {
                insertingImages = false
                run("window.moshu.imageComplete(result)", ["result": ["id": id, "images": added, "skipped": skipped, "message": message]])
            }
            let input: [ImageAttachment?]
            if let selected {
                skipped = max(0, selected.count - ImageAttachment.maxCount)
                input = selected.prefix(ImageAttachment.maxCount).map { item in
                    guard let name = item["name"], let encoded = item["base64"],
                          encoded.utf8.count <= ((ImageAttachment.maxImage + 2) / 3) * 4,
                          let data = Data(base64Encoded: encoded) else { return nil }
                    return ImageAttachment(name: name, data: data)
                }
            } else {
                let panel = NSOpenPanel()
                panel.title = "插入本地图片"
                panel.prompt = "插入"
                panel.allowsMultipleSelection = true
                panel.allowedContentTypes = ImageAttachment.extensions.compactMap { UTType(filenameExtension: $0) }
                guard await panel.beginSheetModal(for: window) == .OK else { return }
                skipped = max(0, panel.urls.count - ImageAttachment.maxCount)
                input = panel.urls.prefix(ImageAttachment.maxCount).map { try? ImageAttachment.read($0) }
            }
            var bytes = 0
            let valid = input.compactMap { image -> ImageAttachment? in
                guard let image, bytes + image.data.count <= ImageAttachment.maxBatch else { skipped += 1; return nil }
                bytes += image.data.count
                return image
            }
            guard !valid.isEmpty else {
                message = "没有可插入的图片。请选择 16 MiB 以内的 PNG、JPG、GIF 或 WebP。"
                return
            }
            if model.fileURL == nil {
                let saved = await withCheckedContinuation { continuation in
                    imageSaveCompletion = { continuation.resume(returning: $0) }
                    model.save(withDelegate: self, didSave: #selector(imageSaveFinished(_:_:_:)), contextInfo: nil)
                }
                if !saved { message = "已取消保存，没有插入图片。"; return }
            }
            guard let file = model.fileURL else { message = "请先为文档选择保存位置。"; return }
            do {
                for image in valid { added.append(try image.write(beside: file)) }
            } catch {
                message = "部分或全部图片未插入：" + error.localizedDescription
            }
        }
    }

    @objc private func imageSaveFinished(_ document: NSDocument, _ success: Bool, _ context: UnsafeMutableRawPointer?) {
        let completion = imageSaveCompletion
        imageSaveCompletion = nil
        completion?(success)
    }

    func chooseWord() {
        guard let window else { return }
        if !ready {
            afterReady = { [weak self] in self?.chooseWord() }
            return
        }
        let input = NSOpenPanel()
        input.title = "导入 Word"
        input.prompt = "选择 Word 文件"
        input.allowedContentTypes = [.wordDocument]
        input.allowsMultipleSelection = false
        input.beginSheetModal(for: window) { [weak self] result in
            guard result == .OK, let source = input.url, let self else { return }
            let output = NSOpenPanel()
            output.title = "选择 Markdown 输出位置"
            output.prompt = "导入到此处"
            output.canChooseFiles = false
            output.canChooseDirectories = true
            output.canCreateDirectories = true
            output.directoryURL = source.deletingLastPathComponent()
            output.beginSheetModal(for: window) { [weak self] choice in
                guard choice == .OK, let destination = output.url, let self else { return }
                Task {
                    do {
                        let result = try await self.writeWordImport(from: source, in: destination)
                        self.openDocumentTarget(result.file, workspace: self.workspace, notice: result.notice)
                    } catch { self.window?.presentError(error) }
                }
            }
        }
    }

    func writeWordImport(from source: URL, in destination: URL) async throws -> (file: URL, notice: String) {
        let base64 = try WordImport.read(source)
        let imported: Any = try await withCheckedThrowingContinuation { continuation in
            run("""
                try { return await window.moshu.importWord(base64); }
                catch (error) { return { error: error.message }; }
                """, ["base64": base64]) { result in continuation.resume(with: result) }
        }
        return try WordImport.save(imported, from: source, in: destination)
    }

    private func choosePandoc(for window: NSWindow) async throws -> URL? {
        if let installed = DocumentConversion.findPandoc(),
           (try? await Task.detached { try DocumentConversion.verify(installed) }.value) != nil {
            return installed
        }
        let picker = NSOpenPanel()
        picker.title = "选择本机 Pandoc"
        picker.prompt = "使用此版本"
        picker.message = "未发现 Pandoc 3 或更新版本。请选择本机已安装的 Pandoc；墨色不会联网下载。"
        guard await picker.beginSheetModal(for: window) == .OK, let tool = picker.url else { return nil }
        try await Task.detached { try DocumentConversion.verify(tool) }.value
        return tool
    }

    func chooseBatchImport() {
        guard let window, !batchImportBusy else { return }
        guard ready else {
            afterReady = { [weak self] in self?.chooseBatchImport() }
            return
        }
        batchImportBusy = true
        Task {
            defer { batchImportBusy = false }
            let input = NSOpenPanel()
            input.title = "批量导入文档"
            input.prompt = "选择文档"
            input.allowedContentTypes = [.wordDocument] + DocumentConversion.formats.compactMap {
                UTType(filenameExtension: $0.extension)
            }
            input.allowsMultipleSelection = true
            guard await input.beginSheetModal(for: window) == .OK, let first = input.urls.first else { return }
            guard input.urls.count <= 30 else {
                window.presentError(WordImport.Problem("每次最多导入 30 份文档。请分批选择。"))
                return
            }
            let output = NSOpenPanel()
            output.title = "选择 Markdown 输出位置"
            output.prompt = "导入到此处"
            output.canChooseFiles = false
            output.canChooseDirectories = true
            output.canCreateDirectories = true
            output.directoryURL = first.deletingLastPathComponent()
            guard await output.beginSheetModal(for: window) == .OK, let destination = output.url else { return }
            var converter: URL?
            var unavailable = "未选择 Pandoc。"
            if input.urls.contains(where: { $0.pathExtension.lowercased() != "docx" }) {
                do { converter = try await choosePandoc(for: window) }
                catch { unavailable = error.localizedDescription }
            }
            var opened: URL?
            var success = 0
            var failed: [String] = []
            for (index, source) in input.urls.enumerated() {
                run("window.moshu.linkNotice(message)", ["message": "正在导入 \(index + 1)/\(input.urls.count)：\(source.lastPathComponent)"])
                do {
                    let file: URL
                    if source.pathExtension.lowercased() == "docx" {
                        file = try await writeWordImport(from: source, in: destination).file
                    } else {
                        guard let converter else { throw WordImport.Problem(unavailable) }
                        file = try await Task.detached {
                            try DocumentConversion.importFile(converter, source: source, destination: destination)
                        }.value
                    }
                    if opened == nil { opened = file }
                    success += 1
                } catch { failed.append(source.lastPathComponent + "：" + error.localizedDescription) }
            }
            let summary = "已导入 \(success) 份文档，结果保存在所选目录。"
            run("window.moshu.linkNotice()")
            if !failed.isEmpty {
                let alert = NSAlert()
                alert.alertStyle = .warning
                alert.messageText = summary + " \(failed.count) 份未转换。"
                alert.informativeText = failed.prefix(8).joined(separator: "\n")
                    + (failed.count > 8 ? "\n还有 \(failed.count - 8) 份。" : "")
                alert.addButton(withTitle: "好")
                _ = await alert.beginSheetModal(for: window)
            }
            if let opened { openDocumentTarget(opened, workspace: workspace, notice: summary) }
        }
    }

    func exportConverted(_ format: DocumentConversion.Format) {
        guard ready, let window else { return }
        Task {
            do {
                guard let tool = try await choosePandoc(for: window) else { return }
                let save = NSSavePanel()
                save.title = "导出 " + format.label
                save.prompt = "导出"
                save.nameFieldLabel = "文件名："
                save.allowedContentTypes = [UTType(filenameExtension: format.extension) ?? .data]
                save.nameFieldStringValue = document?.fileURL?.deletingPathExtension().lastPathComponent ?? document?.displayName ?? "未命名"
                if await save.beginSheetModal(for: window) == .OK, let chosen = save.url {
                    let target = chosen.pathExtension.lowercased() == format.extension
                        ? chosen : chosen.appendingPathExtension(format.extension)
                    try await writeConverted(tool, format: format, to: target)
                }
            } catch { window.presentError(error) }
        }
    }

    func writeConverted(_ tool: URL, format: DocumentConversion.Format, to target: URL) async throws {
        let source = (document as? MoshuDocument)?.assetSource
        let snapshot: Any = try await withCheckedThrowingContinuation { continuation in
            run("return await window.moshu.exportSnapshot(true)") { continuation.resume(with: $0) }
        }
        let html = try DocumentExport.html(snapshot: snapshot, source: source, styled: false)
        let title = document?.fileURL?.deletingPathExtension().lastPathComponent ?? document?.displayName ?? "未命名"
        try await Task.detached { try DocumentConversion.export(tool, format: format, title: title, html: html, to: target) }.value
    }

    func chooseWorkspace() {
        guard let window, !workspaceBusy else { return }
        if !ready {
            afterReady = { [weak self] in self?.chooseWorkspace() }
            return
        }
        let panel = NSOpenPanel()
        panel.title = "打开文件夹工作区"
        panel.prompt = "选择文件夹"
        panel.message = "选择要在墨色侧栏中浏览的文件夹。"
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        panel.directoryURL = workspace?.root
        panel.beginSheetModal(for: window) { [weak self] result in
            if result == .OK, let folder = panel.url { self?.indexWorkspace(folder) }
        }
    }

    func indexWorkspace(_ folder: URL, reveal: Bool = true) {
        guard !workspaceBusy else { return }
        workspaceBusy = true
        run("window.moshu.workspaceLoading()")
        Task { [weak self] in
            do {
                let snapshot = try await Task.detached(priority: .userInitiated) {
                    try WorkspaceSnapshot(directory: folder)
                }.value
                self?.workspaceBusy = false
                self?.attachWorkspace(snapshot, reveal: reveal)
            } catch {
                self?.workspaceBusy = false
                self?.run("window.moshu.workspaceProblem('无法读取此文件夹。请检查目录是否仍可访问。')")
            }
        }
    }

    private func attachWorkspace(_ snapshot: WorkspaceSnapshot, reveal: Bool = false) {
        searchTask?.cancel()
        workspace = snapshot
        syncWorkspace(reveal)
    }

    private func syncWorkspace(_ reveal: Bool = false) {
        guard ready, let workspace else { return }
        run("window.moshu.workspaceLoad(data, relative, reveal)", [
            "data": workspace.display, "relative": workspace.relative(document?.fileURL), "reveal": reveal,
        ])
    }

    func refreshWorkspaceSelection(_ file: URL) {
        if let workspace {
            run("window.moshu.workspaceCurrent(relative)", ["relative": workspace.relative(file)])
        }
    }

    func openWorkspaceFile(_ id: String, hit: [String: Any]? = nil) {
        guard !workspaceBusy, let workspace else { return }
        guard let url = try? workspace.resolve(id) else {
            run("window.moshu.workspaceProblem('文件已经移动或失效，请刷新文件夹后再试。')")
            return
        }
        openDocumentTarget(url, workspace: workspace, hit: hit)
    }

    private func openDocumentTarget(_ url: URL, workspace: WorkspaceSnapshot?, hit: [String: Any]? = nil,
                                    fragment: String? = nil, notice: String? = nil) {
        NSDocumentController.shared.openDocument(withContentsOf: url, display: true) { [weak self] document, _, error in
            if let error {
                if fragment != nil { self?.run("window.moshu.linkNotice('无法读取链接指向的 Markdown 文件。')") }
                else { self?.window?.presentError(error) }
                return
            }
            guard let editor = document?.windowControllers.first as? EditorWindow else { return }
            if let workspace { editor.attachWorkspace(workspace) }
            if let hit { editor.revealWorkspaceMatch(hit) }
            if let fragment, !fragment.isEmpty { editor.revealHeading(fragment) }
            if let notice {
                if editor.ready { editor.run("window.moshu.linkNotice(message)", ["message": notice]) }
                else {
                    editor.afterReady = { [weak editor] in editor?.run("window.moshu.linkNotice(message)", ["message": notice]) }
                }
            }
        }
    }

    private func revealHeading(_ fragment: String) {
        if !ready {
            afterReady = { [weak self] in self?.revealHeading(fragment) }
            return
        }
        run("window.moshu.revealHeading(fragment)", ["fragment": fragment])
    }

    private func revealWorkspaceMatch(_ hit: [String: Any]) {
        guard let line = hit["line"] as? Int, let column = hit["column"] as? Int,
              let text = hit["match"] as? String else { return }
        if !ready {
            afterReady = { [weak self] in self?.revealWorkspaceMatch(hit) }
            return
        }
        run("window.moshu.workspaceRevealMatch(line, column, text)", ["line": line, "column": column, "text": text])
    }

    func quickContentSearch() {
        if ready { run("window.moshu.workspaceContentSearch()") }
        else { afterReady = { [weak self] in self?.quickContentSearch() } }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let bundledEntry = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "Web")
        decisionHandler(action.request.url == bundledEntry && action.navigationType == .other ? .allow : .cancel)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var editor: EditorWindow? { NSApp.keyWindow?.windowController as? EditorWindow }

    private func activeOrNewEditor() -> EditorWindow? {
        if let editor { return editor }
        let doc = try? NSDocumentController.shared.openUntitledDocumentAndDisplay(true)
        return doc?.windowControllers.first as? EditorWindow
    }

    @objc func openWorkspace(_ sender: Any?) { activeOrNewEditor()?.chooseWorkspace() }
    @objc func quickOpen(_ sender: Any?) { activeOrNewEditor()?.openQuickPicker() }
    @objc func showHistory(_ sender: Any?) { editor?.showHistory() }
    @objc func workspaceContentSearch(_ sender: Any?) { activeOrNewEditor()?.quickContentSearch() }
    @objc func showDrafts(_ sender: Any?) { activeOrNewEditor()?.showDrafts() }
    @objc func exportHTML(_ sender: Any?) { editor?.exportDocument(.html) }
    @objc func exportPDF(_ sender: Any?) { editor?.exportDocument(.pdf) }
    @objc func exportWord(_ sender: Any?) { editor?.exportDocument(.wordDocument) }
    @objc func exportPNG(_ sender: Any?) { editor?.exportDocument(.png) }
    @objc func exportJPG(_ sender: Any?) { editor?.exportDocument(.jpeg) }
    @objc func importWord(_ sender: Any?) { activeOrNewEditor()?.chooseWord() }
    @objc func importBatch(_ sender: Any?) { activeOrNewEditor()?.chooseBatchImport() }
    @objc func exportOther(_ sender: NSMenuItem) {
        if let extensionName = sender.representedObject as? String,
           let format = DocumentConversion.formats.first(where: { $0.extension == extensionName }) {
            editor?.exportConverted(format)
        }
    }
    @objc func findOpen(_ sender: Any?) { editor?.run("window.moshu.findOpen()") }
    @objc func lineJump(_ sender: Any?) { editor?.run("window.moshu.lineJump()") }
    @objc func imagePick(_ sender: Any?) { editor?.run("window.moshu.imagePick()") }
    @objc func documentZoom(_ sender: NSMenuItem) {
        if let step = sender.representedObject as? Int { editor?.run("window.moshu.documentZoom(step)", ["step": step]) }
    }
    @objc func toggleFocus(_ sender: Any?) { editor?.run("window.moshu.focus()") }
    @objc func toggleReading(_ sender: Any?) { editor?.run("window.moshu.reading()") }
    @objc func openAppearance(_ sender: Any?) { editor?.run("window.moshu.appearanceOpen()") }
    @objc func toggleSource(_ sender: Any?) { editor?.run("window.moshu.mode()") }
    @objc func toggleOutline(_ sender: Any?) { editor?.run("window.moshu.outline()") }
    @objc func undo(_ sender: Any?) { editor?.run("window.moshu.history(false)") }
    @objc func redo(_ sender: Any?) { editor?.run("window.moshu.history(true)") }
    @objc func format(_ sender: NSMenuItem) {
        guard let name = sender.representedObject as? String else { return }
        editor?.run("window.moshu.format(name)", ["name": name])
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        #if SMOKE_TEST
        if CommandLine.arguments.count >= 3, ["--draft-stage", "--draft-reopen"].contains(CommandLine.arguments[1]) {
            runDraftProcess(at: URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true),
                            restoring: CommandLine.arguments[1] == "--draft-reopen")
            return
        }
        if CommandLine.arguments.count >= 3, CommandLine.arguments[1] == "--smoke-test" {
            runSmokeTest(at: URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true))
            return
        }
        #endif
        NSApp.activate(ignoringOtherApps: true)
    }

    func installMenus() {
        let main = NSMenu()
        func add(_ title: String) -> NSMenu {
            let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            let menu = NSMenu(title: title)
            main.addItem(item)
            item.submenu = menu
            return menu
        }
        let app = add("墨色")
        app.addItem(withTitle: "关于墨色", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏墨色", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出墨色", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let file = add("文件")
        file.addItem(withTitle: "新建", action: #selector(NSDocumentController.newDocument(_:)), keyEquivalent: "n")
        file.addItem(withTitle: "打开…", action: #selector(NSDocumentController.openDocument(_:)), keyEquivalent: "o")
        file.addItem(withTitle: "打开文件夹…", action: #selector(openWorkspace(_:)), keyEquivalent: "").target = self
        let quick = file.addItem(withTitle: "快速打开…", action: #selector(quickOpen(_:)), keyEquivalent: "o")
        quick.keyEquivalentModifierMask = [.command, .shift]
        quick.target = self
        file.addItem(.separator())
        file.addItem(withTitle: "导入 Word…", action: #selector(importWord(_:)), keyEquivalent: "").target = self
        file.addItem(withTitle: "插入本地图片…", action: #selector(imagePick(_:)), keyEquivalent: "").target = self
        file.addItem(withTitle: "批量导入文档…", action: #selector(importBatch(_:)), keyEquivalent: "").target = self
        file.addItem(withTitle: "保存", action: #selector(NSDocument.save(_:)), keyEquivalent: "s")
        let saveAs = file.addItem(withTitle: "另存为…", action: #selector(NSDocument.saveAs(_:)), keyEquivalent: "s")
        saveAs.keyEquivalentModifierMask = [.command, .shift]
        let export = NSMenu(title: "导出")
        export.addItem(withTitle: "HTML…", action: #selector(exportHTML(_:)), keyEquivalent: "").target = self
        export.addItem(withTitle: "PDF…", action: #selector(exportPDF(_:)), keyEquivalent: "").target = self
        export.addItem(withTitle: "Word（.docx）…", action: #selector(exportWord(_:)), keyEquivalent: "").target = self
        export.addItem(withTitle: "PNG 图片…", action: #selector(exportPNG(_:)), keyEquivalent: "").target = self
        export.addItem(withTitle: "JPG 图片…", action: #selector(exportJPG(_:)), keyEquivalent: "").target = self
        let other = NSMenu(title: "其他格式（Pandoc）")
        for format in DocumentConversion.formats where format.writer != nil {
            let item = other.addItem(withTitle: format.label + "…", action: #selector(exportOther(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = format.extension
        }
        let otherMenu = NSMenuItem(title: other.title, action: nil, keyEquivalent: "")
        otherMenu.submenu = other
        export.addItem(otherMenu)
        let exportMenu = NSMenuItem(title: "导出", action: nil, keyEquivalent: "")
        exportMenu.submenu = export
        file.addItem(exportMenu)
        file.addItem(withTitle: "恢复草稿…", action: #selector(showDrafts(_:)), keyEquivalent: "").target = self
        file.addItem(withTitle: "版本历史…", action: #selector(showHistory(_:)), keyEquivalent: "").target = self
        file.addItem(.separator())
        file.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")

        let edit = add("编辑")
        edit.addItem(withTitle: "撤销", action: #selector(undo(_:)), keyEquivalent: "z").target = self
        let redo = edit.addItem(withTitle: "重做", action: #selector(redo(_:)), keyEquivalent: "z")
        redo.target = self
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        edit.addItem(.separator())
        edit.addItem(withTitle: "查找和替换…", action: #selector(findOpen(_:)), keyEquivalent: "f").target = self
        edit.addItem(withTitle: "跳转到行…", action: #selector(lineJump(_:)), keyEquivalent: "g").target = self
        let workspaceSearch = edit.addItem(withTitle: "搜索工作区正文…", action: #selector(workspaceContentSearch(_:)), keyEquivalent: "f")
        workspaceSearch.keyEquivalentModifierMask = [.command, .shift]
        workspaceSearch.target = self

        let view = add("显示")
        view.addItem(withTitle: "切换源码模式", action: #selector(toggleSource(_:)), keyEquivalent: "/").target = self
        let outline = view.addItem(withTitle: "显示或隐藏大纲", action: #selector(toggleOutline(_:)), keyEquivalent: "l")
        outline.keyEquivalentModifierMask = [.command, .shift]
        outline.target = self
        view.addItem(withTitle: "切换只读阅读", action: #selector(toggleReading(_:)), keyEquivalent: "").target = self
        view.addItem(withTitle: "外观与排版…", action: #selector(openAppearance(_:)), keyEquivalent: "").target = self
        for (label, key, step) in [("放大文档", "=", 1), ("缩小文档", "-", -1), ("恢复文档大小", "0", 0)] {
            let item = view.addItem(withTitle: label, action: #selector(documentZoom(_:)), keyEquivalent: key)
            item.target = self
            item.representedObject = step
        }
        let focus = view.addItem(withTitle: "专注模式", action: #selector(toggleFocus(_:)),
                                 keyEquivalent: String(UnicodeScalar(NSF8FunctionKey)!))
        focus.keyEquivalentModifierMask = []
        focus.target = self

        let table = add("表格")
        for (title, command) in [("插入表格", "table"), ("在下方加一行", "addRow"), ("在右侧加一列", "addColumn"),
                                 ("删除当前行", "deleteRow"), ("删除当前列", "deleteColumn"), ("删除表格", "deleteTable")] {
            let item = table.addItem(withTitle: title, action: #selector(format(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = command
        }
        let window = add("窗口")
        window.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        window.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        NSApp.windowsMenu = window
        NSApp.mainMenu = main
    }
}
