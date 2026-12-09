import Foundation

enum WordImport {
    struct Problem: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }

    static func read(_ source: URL) throws -> String {
        let info = try source.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard source.pathExtension.lowercased() == "docx", info.isRegularFile == true,
              let size = info.fileSize, size <= 24 * 1024 * 1024 else {
            throw Problem("请选择 24 MiB 以内的 .docx 文件。")
        }
        return try Data(contentsOf: source).base64EncodedString()
    }

    static func suggestedName(_ source: URL) -> String {
        let invalid = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "<>:\"/\\|?*"))
        let raw = source.deletingPathExtension().lastPathComponent.components(separatedBy: invalid).joined(separator: "_")
        var name = String(raw.trimmingCharacters(in: CharacterSet(charactersIn: " .")).prefix(80))
        if name.isEmpty { name = "文稿" }
        if name.range(of: #"^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)"#, options: [.regularExpression, .caseInsensitive]) != nil {
            name = "_" + name
        }
        return name
    }

    static func reserveFolder(in destination: URL, name: String, label: String) throws -> URL {
        let files = FileManager.default
        for i in 1...100 {
            let folder = destination.appendingPathComponent(name + " - " + label + " 导入" + (i == 1 ? "" : " \(i)"), isDirectory: true)
            do {
                try files.createDirectory(at: folder, withIntermediateDirectories: false)
                return folder
            } catch let error as CocoaError where error.code == .fileWriteFileExists {
                continue
            }
        }
        throw Problem("存在太多同名导入，请选择另一个输出目录。")
    }

    static func save(_ result: Any, from source: URL, in destination: URL) throws -> (file: URL, notice: String) {
        guard let imported = result as? [String: Any] else { throw Problem("无法导入此 Word 文件。") }
        if let message = imported["error"] as? String { throw Problem(message) }
        guard let text = imported["text"] as? String, let images = imported["images"] as? [[String: String]],
              let warnings = imported["warnings"] as? [String: Int] else {
            throw Problem("无法导入此 Word 文件。")
        }
        let name = suggestedName(source)
        let folder = try reserveFolder(in: destination, name: name, label: "Word")
        let files = FileManager.default
        do {
            let allowed: Set<String> = ["png", "jpg", "gif", "webp", "avif", "heic"]
            let assets = folder.appendingPathComponent("assets", isDirectory: true)
            if !images.isEmpty { try files.createDirectory(at: assets, withIntermediateDirectories: false) }
            for (index, image) in images.enumerated() {
                guard let ext = image["extension"], allowed.contains(ext),
                      let base64 = image["data"], let bytes = Data(base64Encoded: base64) else {
                    throw Problem("导入的图片格式无效。")
                }
                let url = assets.appendingPathComponent("image-\(index + 1).\(ext)")
                try bytes.write(to: url, options: .withoutOverwriting)
            }
            let file = folder.appendingPathComponent(name + ".md")
            try Data(text.utf8).write(to: file, options: .withoutOverwriting)
            let notice = "已导入 Word。" + (images.isEmpty ? "" : "图片保存在 assets 文件夹。")
                + (warnings.values.contains(where: { $0 > 0 }) ? "部分复杂结构或版式未能转换，请对照原稿。" : "")
            return (file, notice)
        } catch {
            try? files.removeItem(at: folder)
            throw error
        }
    }
}
