import Foundation

enum DocumentConversion {
    struct Format: Decodable, Sendable {
        let `extension`: String
        let label: String
        let reader: String
        let writer: String?
        let standalone: Bool?
    }

    static let formats: [Format] = {
        guard let url = Bundle.main.resourceURL?.appendingPathComponent("Web/conversion-formats.json"),
              let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([Format].self, from: data)) ?? []
    }()

    static func findPandoc() -> URL? {
        let folders = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
            + (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map(String.init)
        return folders.lazy.filter { $0.hasPrefix("/") }
            .map { URL(fileURLWithPath: $0, isDirectory: true).appendingPathComponent("pandoc") }
            .first { FileManager.default.isExecutableFile(atPath: $0.path) }
    }

    private static func launch(_ tool: URL, arguments: [String], in work: URL? = nil, version: Bool = false) throws -> Data {
        let process = Process()
        process.executableURL = tool
        process.arguments = arguments
        process.currentDirectoryURL = work
        let stdout = Pipe()
        process.standardOutput = version ? stdout : FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        try process.run()
        let timeout = DispatchWorkItem {
            if process.isRunning { process.terminate() }
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + (version ? 5 : 45), execute: timeout)
        defer { timeout.cancel() }
        let output = version ? stdout.fileHandleForReading.readDataToEndOfFile() : Data()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else {
            throw WordImport.Problem(process.terminationReason == .uncaughtSignal
                ? "转换超时。请拆分文档后重试。"
                : "无法转换此文档。请确认文件没有损坏，并使用较新的 Pandoc。")
        }
        return output
    }

    static func verify(_ tool: URL) throws {
        guard let data = try? launch(tool, arguments: ["--version"], version: true),
              String(decoding: data, as: UTF8.self).range(of: #"^pandoc (?:[3-9]|[1-9][0-9]+)\."#, options: .regularExpression) != nil else {
            throw WordImport.Problem("请选择可运行的 Pandoc 3 或更新版本。")
        }
    }

    private static let imageData = #"data:image/(png|jpeg|gif|webp|avif|heic);base64,([A-Za-z0-9+/=]+)"#
    private static let embeddedMarkdown = try! NSRegularExpression(pattern: #"(\]\()"# + imageData)
    private static let embeddedHTML = try! NSRegularExpression(pattern: #"(src=")"# + imageData)

    private static func writeImageLinks(_ input: String, matches: [NSTextCheckingResult], assets: URL) throws -> String {
        let original = input as NSString
        let output = NSMutableString(string: input)
        for (index, match) in matches.enumerated().reversed() {
            let lead = original.substring(with: match.range(at: 1))
            let kind = original.substring(with: match.range(at: 2))
            let encoded = original.substring(with: match.range(at: 3))
            guard let bytes = Data(base64Encoded: encoded) else { throw WordImport.Problem("文件内嵌的图片格式无效。") }
            let name = "embedded-\(index + 1)." + (kind == "jpeg" ? "jpg" : kind)
            try bytes.write(to: assets.appendingPathComponent(name), options: .withoutOverwriting)
            output.replaceCharacters(in: match.range, with: lead + assets.lastPathComponent + "/" + name)
        }
        return output as String
    }

    static func importFile(_ tool: URL, source: URL, destination: URL) throws -> URL {
        let ext = source.pathExtension.lowercased()
        guard let format = formats.first(where: { $0.extension == ext }) else {
            throw WordImport.Problem("此文件格式暂不支持导入。")
        }
        let info = try source.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard info.isRegularFile == true, let size = info.fileSize, size <= 24 * 1024 * 1024 else {
            throw WordImport.Problem("请选择 24 MiB 以内的原始文档。")
        }
        let manager = FileManager.default
        let scratch = destination.appendingPathComponent(".mose-import-" + UUID().uuidString, isDirectory: true)
        try manager.createDirectory(at: scratch, withIntermediateDirectories: false)
        defer { try? manager.removeItem(at: scratch) }
        let markdown = "markdown-raw_html-native_divs-native_spans-fenced_divs-bracketed_spans-link_attributes"
        _ = try launch(tool, arguments: ["--sandbox", "--from=" + format.reader, "--to=" + markdown, "--wrap=none",
            "--markdown-headings=atx", "--extract-media=assets", "--output=result.md", "--", source.path], in: scratch)
        let result = scratch.appendingPathComponent("result.md")
        let text = try String(contentsOf: result, encoding: .utf8)
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw WordImport.Problem("没有读到可导入的正文。")
        }
        let stagedAssets = scratch.appendingPathComponent("assets", isDirectory: true)
        let markers = embeddedMarkdown.matches(in: text, range: NSRange(text.startIndex..., in: text))
        if !markers.isEmpty {
            try manager.createDirectory(at: stagedAssets, withIntermediateDirectories: true)
            try Data(writeImageLinks(text, matches: markers, assets: stagedAssets).utf8).write(to: result, options: .atomic)
        }
        let name = WordImport.suggestedName(source)
        let folder = try WordImport.reserveFolder(in: destination, name: name, label: ext.uppercased())
        do {
            if manager.fileExists(atPath: stagedAssets.path) {
                try manager.moveItem(at: stagedAssets, to: folder.appendingPathComponent("assets", isDirectory: true))
            }
            let file = folder.appendingPathComponent(name + ".md")
            try manager.moveItem(at: result, to: file)
            return file
        } catch {
            try? manager.removeItem(at: folder)
            throw error
        }
    }

    static func export(_ tool: URL, format: Format, title: String, html: String, to target: URL) throws {
        guard let writer = format.writer else { throw WordImport.Problem("此格式暂不支持导出。") }
        let manager = FileManager.default
        let scratch = manager.temporaryDirectory.appendingPathComponent("mose-convert-" + UUID().uuidString, isDirectory: true)
        try manager.createDirectory(at: scratch, withIntermediateDirectories: false)
        defer { try? manager.removeItem(at: scratch) }
        var sidecar: URL?
        do {
            var input = html
            if !["epub", "odt", "rtf"].contains(format.extension) {
                let markers = embeddedHTML.matches(in: html, range: NSRange(html.startIndex..., in: html))
                if !markers.isEmpty {
                    for i in 1...100 {
                        let name = i == 1 ? "mose-assets" : "mose-assets-\(i)"
                        let folder = target.deletingLastPathComponent().appendingPathComponent(name, isDirectory: true)
                        do {
                            try manager.createDirectory(at: folder, withIntermediateDirectories: false)
                            sidecar = folder
                            break
                        } catch let error as CocoaError where error.code == .fileWriteFileExists { continue }
                    }
                    guard let sidecar else { throw WordImport.Problem("此目录已有太多图片附件，请选择另一个导出目录。") }
                    input = try writeImageLinks(html, matches: markers, assets: sidecar)
                }
            }
            try Data(input.utf8).write(to: scratch.appendingPathComponent("input.html"))
            let filename = "output." + format.extension
            let options = format.standalone == true ? ["--standalone", "--metadata=title:" + title, "--metadata=lang:zh-CN"] : []
            _ = try launch(tool, arguments: ["--sandbox", "--from=html", "--to=" + writer] + options
                + ["--output=" + filename, "input.html"], in: scratch)
            try Data(contentsOf: scratch.appendingPathComponent(filename)).write(to: target, options: .atomic)
        } catch {
            if let sidecar { try? manager.removeItem(at: sidecar) }
            throw error
        }
    }
}
