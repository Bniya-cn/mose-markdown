import Foundation
import CryptoKit

struct SavedVersion: Codable {
    let id: UUID
    let updated: Double
    let bytes: Data

    var display: [String: Any] { ["id": id.uuidString, "updated": updated, "size": bytes.count] }

    var sourceText: String? {
        let bom = Data([0xef, 0xbb, 0xbf])
        return String(data: bytes.starts(with: bom) ? bytes.dropFirst(3) : bytes[...], encoding: .utf8)
    }
}

struct HistoryStore {
    let root: URL
    static let singleLimit = 4 * 1024 * 1024

    static var application: HistoryStore {
        #if SMOKE_TEST
        if let root = ProcessInfo.processInfo.environment["MOSE_HISTORY_TEST_DIR"] {
            return HistoryStore(root: URL(fileURLWithPath: root, isDirectory: true))
        }
        #endif
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return HistoryStore(root: support.appendingPathComponent("墨色/History", isDirectory: true))
    }

    private func entryFile(_ document: URL) -> URL {
        let normalized = document.resolvingSymlinksInPath().standardizedFileURL.path
        let hash = SHA256.hash(data: Data(normalized.utf8)).map { String(format: "%02x", $0) }.joined()
        return root.appendingPathComponent(hash + ".json")
    }

    func versions(for document: URL) throws -> [SavedVersion] {
        let file = entryFile(document)
        guard FileManager.default.fileExists(atPath: file.path) else { return [] }
        return try JSONDecoder().decode([SavedVersion].self, from: Data(contentsOf: file))
    }

    static func readBeforeSave(_ file: URL) -> Data? {
        guard let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= singleLimit else { return nil }
        return try? Data(contentsOf: file)
    }

    func remember(_ document: URL, previous: Data?, current: Data) throws {
        guard current.count <= Self.singleLimit else { return }
        var entries = try versions(for: document)
        for bytes in [previous, current].compactMap({ $0 }) where bytes.count <= Self.singleLimit {
            if entries.last?.bytes == bytes { continue }
            entries.append(SavedVersion(id: UUID(), updated: Date().timeIntervalSince1970 * 1000, bytes: bytes))
        }
        var recent: [SavedVersion] = []
        var size = 0
        for entry in entries.reversed() {
            size += entry.bytes.count
            if recent.count == 30 || size > 16 * 1024 * 1024 { break }
            recent.append(entry)
        }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true,
                                                 attributes: [.posixPermissions: 0o700])
        try JSONEncoder().encode(Array(recent.reversed())).write(to: entryFile(document), options: .atomic)
    }
}
