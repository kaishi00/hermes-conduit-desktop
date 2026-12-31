import Foundation

struct LivePageSnapshot: Codable, Equatable {
    struct Page: Codable, Equatable, Identifiable {
        let id: String
        let title: String
        let updatedAt: Date
    }

    static let byteLimit = 16_384
    static let pageLimit = 20
    static let lifetime: TimeInterval = 900

    let version: Int
    /// Random, short-lived and not derived from the host, profile, or a token.
    let generation: UUID
    let capturedAt: Date
    let pages: [Page]

    func isValid(at now: Date) -> Bool {
        version == 1 && pages.count <= Self.pageLimit
            && capturedAt <= now && now.timeIntervalSince(capturedAt) < Self.lifetime
            && Set(pages.map(\.id)).count == pages.count
            && pages.allSatisfy { page in
                UUID(uuidString: page.id)?.uuidString.lowercased() == page.id
                    && !page.title.isEmpty && page.title.utf8.count <= 240
                    && page.title.unicodeScalars.allSatisfy { !CharacterSet.controlCharacters.contains($0) }
                    && page.updatedAt <= now
            }
    }

    /// Pipes may deliver a valid JSON snapshot in more than one read.
    /// Limit allocation independent of what the writer supplies.
    static func readBounded(_ handle: FileHandle) throws -> Data {
        var data = Data()
        while data.count <= byteLimit {
            guard let chunk = try handle.read(upToCount: min(4_096, byteLimit + 1 - data.count)),
                  !chunk.isEmpty else { return data }
            data.append(chunk)
        }
        throw CocoaError(.fileReadTooLarge)
    }

    static func decode(_ data: Data, at now: Date) throws -> Self {
        guard data.count <= byteLimit else { throw CocoaError(.fileReadTooLarge) }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        let result = try decoder.decode(Self.self, from: data)
        guard result.isValid(at: now) else { throw CocoaError(.fileReadCorruptFile) }
        return result
    }

    /// Always open Conduit, never a host URL. Per-page references are
    /// understood only by the matching Electron snapshot generation.
    func openURL(for page: Page?) -> URL {
        guard let page, pages.contains(page) else { return Self.openPages }
        var components = URLComponents()
        components.scheme = "conduit"
        components.host = "widget"
        components.path = "/live-pages"
        components.queryItems = [
            URLQueryItem(name: "generation", value: generation.uuidString.lowercased()),
            URLQueryItem(name: "page", value: page.id),
        ]
        return components.url ?? Self.openPages
    }

    static let openPages = URL(string: "conduit://widget/live-pages")!
}

struct LivePageWidgetStore {
    let directory: URL

    static var production: Self? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "ConduitWidgetAppGroup") as? String,
              !group.isEmpty, !group.hasPrefix("."),
              !group.contains("$"),
              let directory = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
        else { return nil }
        return Self(directory: directory)
    }

    private var file: URL { directory.appendingPathComponent("live-pages-v1.json") }

    func read(now: Date) -> LivePageSnapshot? {
        guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
        defer { try? handle.close() }
        guard let data = try? LivePageSnapshot.readBounded(handle) else { return nil }
        return try? LivePageSnapshot.decode(data, at: now)
    }

    func write(_ data: Data, now: Date = Date()) throws {
        _ = try LivePageSnapshot.decode(data, at: now)
        try data.write(to: file, options: .atomic)
    }

    func clear() throws {
        do { try FileManager.default.removeItem(at: file) }
        catch let error as CocoaError where error.code == .fileNoSuchFile {}
    }
}
