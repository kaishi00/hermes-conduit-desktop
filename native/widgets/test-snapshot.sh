#!/usr/bin/env bash
# Run the real Swift store/parser with a local, throwaway directory.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cat > "$work/main.swift" <<'SWIFT'
import Foundation
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let store = LivePageWidgetStore(directory: root)
let time = Date(timeIntervalSince1970: 1_800_000_000)
let generation = "00000000-1111-2222-3333-444444444444"
let id = "22222222-1111-2222-3333-444444444444"
let page: [String: Any] = ["id": id, "title": "Roadmap", "updatedAt": 1_800_000_000_000]
func encode(_ pages: [[String: Any]], version: Int = 1) throws -> Data {
    try JSONSerialization.data(withJSONObject: [
        "version": version, "generation": generation, "capturedAt": 1_800_000_000_000, "pages": pages,
    ])
}
try store.write(encode([page]), now: time)
let current = store.read(now: time)!
precondition(current.pages.map(\.title) == ["Roadmap"])
precondition(store.read(now: time.addingTimeInterval(-1)) == nil)
precondition(store.read(now: time.addingTimeInterval(LivePageSnapshot.lifetime)) == nil)
let link = current.openURL(for: current.pages.first)
precondition(link.absoluteString == "conduit://widget/live-pages?generation=\(generation)&page=\(id)")
let outsider = LivePageSnapshot.Page(id: UUID().uuidString.lowercased(), title: "Other", updatedAt: time)
precondition(current.openURL(for: outsider) == LivePageSnapshot.openPages)
let rawHost = ["id": "https://other-hermes.local/id", "title": "No", "updatedAt": 1_800_000_000_000] as [String: Any]
let invalidTitle = ["id": id, "title": "line\ncontrol", "updatedAt": 1_800_000_000_000] as [String: Any]
for payload in try [encode([page, page]), encode([rawHost]), encode([invalidTitle]), encode([page], version: 2),
                    Data(repeating: 32, count: LivePageSnapshot.byteLimit + 1)] {
    do {
        try store.write(payload, now: time)
        preconditionFailure("Invalid payload was written")
    } catch {}
    precondition(store.read(now: time) == current)
}
try store.clear()
precondition(store.read(now: time) == nil)
try store.clear()
print("Live Pages widget snapshot checks passed")
SWIFT
xcrun swiftc -o "$work/widget-tests" "$here/Shared/LivePageSnapshot.swift" "$work/main.swift"
"$work/widget-tests" "$work"
