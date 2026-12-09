import Foundation
import JavaScriptCore

struct WorkspaceSnapshot: Sendable {
    private static let markdownExtensions: Set<String> = ["md", "markdown", "mdown", "mkd"]
    struct Entry: Sendable {
        let id: String
        let relative: String
    }

    let root: URL
    let files: [Entry]
    let limited: Bool

    var display: [String: Any] {
        ["name": root.lastPathComponent.isEmpty ? root.path : root.lastPathComponent,
         "files": files.map { ["id": $0.id, "relative": $0.relative] }, "limited": limited]
    }

    init(directory: URL) throws {
        let root = directory.resolvingSymlinksInPath().standardizedFileURL
        let keys: Set<URLResourceKey> = [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey]
        guard try root.resourceValues(forKeys: [.isDirectoryKey]).isDirectory == true,
              let walk = FileManager.default.enumerator(at: root, includingPropertiesForKeys: Array(keys),
                    options: [.skipsHiddenFiles, .skipsPackageDescendants], errorHandler: { _, _ in true }) else {
            throw CocoaError(.fileReadUnknown)
        }
        let prefix = root.path.hasSuffix("/") ? root.path : root.path + "/"
        var paths: [String] = []
        var visited = 0
        var limited = false
        while let candidate = walk.nextObject() as? URL {
            visited += 1
            if visited > 15_000 || paths.count >= 2_500 { limited = true; break }
            guard let values = try? candidate.resourceValues(forKeys: keys) else { continue }
            if values.isSymbolicLink == true || (values.isDirectory == true && candidate.lastPathComponent == "node_modules") {
                walk.skipDescendants()
                continue
            }
            guard values.isRegularFile == true, Self.markdownExtensions.contains(candidate.pathExtension.lowercased()),
                  candidate.path.hasPrefix(prefix) else { continue }
            paths.append(String(candidate.path.dropFirst(prefix.count)))
        }
        self.root = root
        self.limited = limited
        let index = UUID().uuidString
        files = paths.sorted { $0.localizedStandardCompare($1) == .orderedAscending }.enumerated().map {
            Entry(id: index + "/" + String($0.offset), relative: $0.element)
        }
    }

    func relative(_ url: URL?) -> String {
        guard let url else { return "" }
        let prefix = root.path.hasSuffix("/") ? root.path : root.path + "/"
        let actual = url.resolvingSymlinksInPath().standardizedFileURL.path
        return actual.hasPrefix(prefix) ? String(actual.dropFirst(prefix.count)) : ""
    }

    func resolve(_ id: String) throws -> URL {
        guard let entry = files.first(where: { $0.id == id }) else { throw CocoaError(.fileReadNoSuchFile) }
        let actual = root.appendingPathComponent(entry.relative).resolvingSymlinksInPath().standardizedFileURL
        guard relative(actual) == entry.relative,
              try actual.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
            throw CocoaError(.fileReadNoSuchFile)
        }
        return actual
    }

    struct LinkError: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }

    static func resolveLinkedMarkdown(from file: URL?, encodedPath: String, workspace: Self?) throws -> URL {
        guard let file else { throw LinkError("请先保存当前文档，再打开相对链接。") }
        guard let relative = encodedPath.removingPercentEncoding else { throw LinkError("链接路径的编码无效。") }
        let invalid = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "\\:<>|?*"))
        guard !relative.isEmpty, !relative.hasPrefix("/"), relative.rangeOfCharacter(from: invalid) == nil else {
            throw LinkError("此链接需要使用相对文件路径。")
        }
        let directory = file.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
        let usesWorkspace = workspace.map { !$0.relative(file).isEmpty } ?? false
        let root = (usesWorkspace ? workspace?.root : nil) ?? directory
        let prefix = root.path.hasSuffix("/") ? root.path : root.path + "/"
        let candidate = directory.appendingPathComponent(relative).standardizedFileURL
        guard markdownExtensions.contains(candidate.pathExtension.lowercased()) else {
            throw LinkError("此链接需要指向 Markdown 文档。")
        }
        let boundary = usesWorkspace ? "链接目标超出当前工作区。" : "链接目标超出当前文档目录。"
        guard candidate.path.hasPrefix(prefix), candidate.path != root.path else { throw LinkError(boundary) }
        let actual = candidate.resolvingSymlinksInPath().standardizedFileURL
        guard actual.path.hasPrefix(prefix), actual.path != root.path else { throw LinkError(boundary) }
        guard markdownExtensions.contains(actual.pathExtension.lowercased()),
              (try? actual.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true else {
            throw LinkError("找不到链接指向的 Markdown 文件。")
        }
        return actual
    }
}

struct WorkspaceSearchReply: Sendable {
    struct Hit: Sendable {
        let file: WorkspaceSnapshot.Entry
        let line: Int
        let column: Int
        let match: String
        let before: String
        let after: String

        var display: [String: Any] {
            ["id": file.id, "relative": file.relative, "line": line, "column": column,
             "match": match, "before": before, "after": after]
        }
    }

    var hits: [Hit] = []
    var skipped = 0
    var limited = false
    var error: String?

    var display: [String: Any] {
        var output: [String: Any] = ["hits": hits.map(\.display), "skipped": skipped, "limited": limited]
        if let error { output["error"] = error }
        return output
    }
}

extension WorkspaceSnapshot {
    func search(_ phrase: String, caseSensitive: Bool, wholeWord: Bool, regex: Bool, unsaved: [String: String]) -> WorkspaceSearchReply? {
        var reply = WorkspaceSearchReply(limited: limited)
        guard !phrase.isEmpty, phrase.utf16.count <= 240 else { return reply }
        guard let url = Bundle.main.url(forResource: "search-runtime", withExtension: "cjs", subdirectory: "Web"),
              let script = try? String(contentsOf: url, encoding: .utf8), let context = JSContext() else {
            reply.error = "无法载入本地搜索引擎。"
            return reply
        }
        context.evaluateScript(script, withSourceURL: url)
        let options = ["caseSensitive": caseSensitive, "wholeWord": wholeWord, "regex": regex]
        guard let search = context.objectForKeyedSubscript("MoseSearch")?.invokeMethod("compileSearch", withArguments: [phrase, options]),
              !search.isUndefined else {
            reply.error = "无法启动本地搜索引擎。"
            return reply
        }
        if let error = search.forProperty("error"), !error.isUndefined {
            reply.error = error.toString()
            return reply
        }
        let maxBytes = 4 * 1024 * 1024
        var total = 0
        for entry in files {
            if Task.isCancelled { return nil }
            if reply.hits.count >= 120 || total >= 64 * 1024 * 1024 { reply.limited = true; break }
            guard let path = try? resolve(entry.id) else { reply.skipped += 1; continue }
            let text: String
            if let edited = unsaved[path.path] {
                let size = edited.utf8.count
                if size > maxBytes { reply.skipped += 1; continue }
                total += size
                text = edited
            } else {
                guard let values = try? path.resourceValues(forKeys: [.fileSizeKey]),
                      let size = values.fileSize, size <= maxBytes,
                      let data = try? Data(contentsOf: path), let decoded = String(data: data, encoding: .utf8) else {
                    reply.skipped += 1
                    continue
                }
                total += size
                let trimmed = decoded.hasPrefix("\u{FEFF}") ? String(decoded.dropFirst()) : decoded
                text = trimmed.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
            }
            guard let rows = search.invokeMethod("rows", withArguments: [text, 120 - reply.hits.count])?.toArray() as? [[String: Any]] else {
                reply.error = "未能完成工作区搜索。"
                return reply
            }
            for row in rows {
                guard let line = row["line"] as? Int, let column = row["column"] as? Int,
                      let match = row["match"] as? String, let before = row["before"] as? String,
                      let after = row["after"] as? String else { continue }
                reply.hits.append(.init(file: entry, line: line, column: column, match: match, before: before, after: after))
            }
            if reply.hits.count >= 120 { reply.limited = true }
        }
        return reply
    }
}
