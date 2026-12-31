import AppIntents
import SwiftUI
import WidgetKit

enum WidgetMode: String, AppEnum {
    case latest
    case pinned
    case list

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Live Pages display"
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .latest: "Newest", .pinned: "Pinned page", .list: "List",
    ]
}

struct WidgetPage: AppEntity {
    let id: String
    let title: String

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Live Page"
    static let defaultQuery = WidgetPageQuery()
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)") }
}

struct WidgetPageQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [WidgetPage] {
        let current = try await suggestedEntities()
        return identifiers.compactMap { id in current.first { $0.id == id } }
    }

    func suggestedEntities() async throws -> [WidgetPage] {
        let pages = LivePageWidgetStore.production?.read(now: Date())?.pages ?? []
        return pages.map { WidgetPage(id: $0.id, title: $0.title) }
    }
}

struct WidgetOptions: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Live Pages"

    @Parameter(title: "Show", default: .latest)
    var mode: WidgetMode

    @Parameter(title: "Page")
    var page: WidgetPage?
}

struct Entry: TimelineEntry {
    let date: Date
    let snapshot: LivePageSnapshot?
    let mode: WidgetMode
    let pinnedID: String?
}

struct Provider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> Entry {
        Entry(date: Date(), snapshot: nil, mode: .latest, pinnedID: nil)
    }

    func snapshot(for configuration: WidgetOptions, in context: Context) async -> Entry {
        let now = Date()
        return Entry(date: now, snapshot: LivePageWidgetStore.production?.read(now: now),
                     mode: configuration.mode, pinnedID: configuration.page?.id)
    }

    func timeline(for configuration: WidgetOptions, in context: Context) async -> Timeline<Entry> {
        let current = await snapshot(for: configuration, in: context)
        let next = current.date.addingTimeInterval(900)
        guard let snapshot = current.snapshot else { return Timeline(entries: [current], policy: .after(next)) }
        let expiration = snapshot.capturedAt.addingTimeInterval(LivePageSnapshot.lifetime)
        return Timeline(entries: [current, Entry(date: expiration, snapshot: nil, mode: current.mode, pinnedID: current.pinnedID)],
                        policy: .after(min(next, expiration)))
    }
}

struct LivePagesView: View {
    let entry: Entry
    @Environment(\.widgetFamily) private var family

    private var shown: [LivePageSnapshot.Page] {
        let candidates = entry.snapshot?.pages ?? []
        switch entry.mode {
        case .latest: return Array(candidates.prefix(1))
        case .pinned: return candidates.filter { $0.id == entry.pinnedID }
        case .list: return Array(candidates.prefix(family == .systemSmall ? 1 : family == .systemLarge ? 6 : 3))
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Live Pages", systemImage: "doc.richtext")
                .font(.headline)
            if let snapshot = entry.snapshot {
                Text("Updated \(snapshot.capturedAt, style: .time)")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            if let snapshot = entry.snapshot, !shown.isEmpty {
                ForEach(shown) { page in
                    if family == .systemSmall {
                        row(page)
                    } else {
                        Link(destination: snapshot.openURL(for: page)) { row(page) }
                    }
                }
                .privacySensitive()
            } else {
                Text(entry.snapshot != nil && entry.mode == .pinned
                     ? "Choose a page in Edit Widget"
                     : "Open Conduit to refresh")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .containerBackground(.background, for: .widget)
        .widgetURL(family == .systemSmall
            ? entry.snapshot?.openURL(for: shown.first) ?? LivePageSnapshot.openPages
            : LivePageSnapshot.openPages)
    }

    private func row(_ page: LivePageSnapshot.Page) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: page.title)
                .font(.subheadline.weight(.semibold))
                .lineLimit(family == .systemSmall ? 2 : 1)
            if family != .systemMedium {
                Text(page.updatedAt, style: .relative)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

@main
struct ConduitLivePagesWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "dev.conduit.desktop.live-pages", intent: WidgetOptions.self, provider: Provider()) { entry in
            LivePagesView(entry: entry)
        }
        .configurationDisplayName("Conduit Live Pages")
        .description("A pinned page, the newest page, or a short list.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}
