import Foundation

struct DraftRecord: Codable {
    let id: UUID
    let name: String
    let path: String?
    let text: String
    let updated: Double

    var display: [String: Any] { ["id": id.uuidString, "name": name, "updated": updated] }
}

struct DraftStore {
    let directory: URL

    static let application: DraftStore = {
        #if SMOKE_TEST
        if let root = ProcessInfo.processInfo.environment["MOSE_DRAFT_TEST_DIR"] {
            return DraftStore(directory: URL(fileURLWithPath: root, isDirectory: true))
        }
        #endif
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return DraftStore(directory: support.appendingPathComponent("墨色/Drafts", isDirectory: true))
    }()

    private func file(_ id: UUID) -> URL { directory.appendingPathComponent(id.uuidString + ".json") }

    func read(_ id: UUID) -> DraftRecord? {
        guard let bytes = try? Data(contentsOf: file(id)),
              let draft = try? JSONDecoder().decode(DraftRecord.self, from: bytes), draft.id == id else { return nil }
        return draft
    }

    func all() -> [DraftRecord] {
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension == "json" }
            .compactMap { UUID(uuidString: $0.deletingPathExtension().lastPathComponent) }
            .compactMap { read($0) }.sorted { $0.updated > $1.updated }
    }

    func write(_ record: DraftRecord) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                 attributes: [.posixPermissions: 0o700])
        try JSONEncoder().encode(record).write(to: file(record.id), options: .atomic)
    }

    func remove(_ id: UUID, ifUpdated updated: Double? = nil) throws {
        if let updated, read(id)?.updated != updated { return }
        do { try FileManager.default.removeItem(at: file(id)) }
        catch let error as CocoaError where error.code == .fileNoSuchFile { }
    }
}
