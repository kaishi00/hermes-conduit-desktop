import SwiftUI
import WidgetKit

@main
struct ConduitWidgetCompanion: App {
    init() {
        // The signed Desktop app can invoke the contained helper as an
        // executable with a bounded payload on stdin. No raw file paths,
        // external URLs, credentials, or secret arguments are accepted.
        let arguments = Array(CommandLine.arguments.dropFirst())
        if arguments == ["--replace-live-pages"] || arguments == ["--clear-live-pages"] {
            do {
                guard let store = LivePageWidgetStore.production else {
                    throw CocoaError(.fileWriteNoPermission)
                }
                if arguments == ["--clear-live-pages"] {
                    try store.clear()
                } else {
                    try store.write(LivePageSnapshot.readBounded(.standardInput))
                }
                WidgetCenter.shared.reloadTimelines(ofKind: "dev.conduit.desktop.live-pages")
                exit(EXIT_SUCCESS)
            } catch {
                // Do not print the payload, title, path, or work identifiers.
                FileHandle.standardError.write(Data("Could not update the Conduit widget cache.\n".utf8))
                exit(EXIT_FAILURE)
            }
        }
    }

    var body: some Scene {
        WindowGroup {
            VStack(alignment: .leading, spacing: 12) {
                Label("Conduit Widgets", systemImage: "square.grid.2x2")
                    .font(.title2.bold())
                Text("Add Live Pages from Edit Widgets on your Mac.")
                Text("Page names stay on this Mac. The widget never signs in to Hermes or approves a request.")
                    .foregroundStyle(.secondary)
            }
            .padding(24)
            .frame(minWidth: 340, maxWidth: 460)
        }
        .windowResizability(.contentSize)
    }
}
