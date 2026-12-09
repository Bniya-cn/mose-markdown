import Foundation
import CryptoKit

struct ImageAttachment {
    static let maxImage = 16 * 1024 * 1024
    static let maxBatch = 24 * 1024 * 1024
    static let maxCount = 6
    static let extensions = ["png", "jpg", "jpeg", "gif", "webp"]

    let data: Data
    let filename: String
    let alt: String

    init?(name: String, data: Data) {
        guard (12...Self.maxImage).contains(data.count) else { return nil }
        let header = Array(data.prefix(12))
        let ext: String
        if header.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]) { ext = "png" }
        else if header.starts(with: [255, 216, 255]) { ext = "jpg" }
        else if header.starts(with: "GIF87a".utf8) || header.starts(with: "GIF89a".utf8) { ext = "gif" }
        else if header.starts(with: "RIFF".utf8) && header.suffix(4).elementsEqual("WEBP".utf8) { ext = "webp" }
        else { return nil }
        let name = ((String(name.prefix(300)) as NSString).lastPathComponent as NSString).deletingPathExtension
        let excluded = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "[]\\"))
        let sanitized = name.components(separatedBy: excluded).joined().trimmingCharacters(in: .whitespacesAndNewlines)
        alt = sanitized.isEmpty ? "图片" : String(sanitized.prefix(80))
        filename = "mose-" + SHA256.hash(data: data).prefix(16).map { String(format: "%02x", $0) }.joined() + "." + ext
        self.data = data
    }

    static func read(_ url: URL) throws -> ImageAttachment? {
        let info = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard info.isRegularFile == true, let bytes = info.fileSize, bytes <= maxImage else { return nil }
        return try ImageAttachment(name: url.lastPathComponent, data: Data(contentsOf: url))
    }

    func write(beside document: URL) throws -> [String: String] {
        let parent = document.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
        let assets = parent.appendingPathComponent("assets", isDirectory: true)
        try FileManager.default.createDirectory(at: assets, withIntermediateDirectories: true)
        guard assets.resolvingSymlinksInPath().path == assets.path else {
            throw Self.problem("资源文件夹 assets 不能是链接或快捷方式。")
        }
        let file = assets.appendingPathComponent(filename)
        do { try data.write(to: file, options: .withoutOverwriting) }
        catch let error as CocoaError where error.code == .fileWriteFileExists {
            let info = try file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
            guard info.isRegularFile == true, info.isSymbolicLink != true, info.fileSize == data.count,
                  try Data(contentsOf: file) == data else {
                throw Self.problem("目标资源文件夹中有不同的同名图片，请另选保存位置。")
            }
        }
        return ["path": "assets/" + filename, "alt": alt]
    }

    static func copy(from source: URL?, to target: URL, markdown: String) throws {
        guard let source else { return }
        let parent = source.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
        guard parent.path != target.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL.path else { return }
        let pattern = #"(?:^|[\s(<])(?:\./)?assets/(mose-[0-9a-f]{32}\.(?:png|jpg|gif|webp))(?=$|[\s)>])"#
        let expression = try NSRegularExpression(pattern: pattern)
        let text = markdown as NSString
        let names = Set(expression.matches(in: markdown, range: NSRange(location: 0, length: text.length)).map {
            text.substring(with: $0.range(at: 1))
        })
        let assets = parent.appendingPathComponent("assets", isDirectory: true)
        guard assets.resolvingSymlinksInPath().path == assets.path else { return }
        for name in names {
            let file = assets.appendingPathComponent(name)
            guard let info = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
                  info.isRegularFile == true, info.isSymbolicLink != true,
                  let image = try read(file), image.filename == name else { continue }
            _ = try image.write(beside: target)
        }
    }

    static func problem(_ message: String) -> NSError {
        NSError(domain: "MoseImageAttachment", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
}
