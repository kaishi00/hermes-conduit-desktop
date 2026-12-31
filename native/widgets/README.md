# Native macOS WidgetKit companion

This is the native WidgetKit portion of a Mac Live Pages widget, with
small, medium and large sizes and Newest, Pinned page and List modes.
The local Electron bridge is implemented; the helper is not yet part of the
upstream release packaging.
Do not distribute the unsigned build or describe it as an installable
Conduit feature yet.

## Build the native targets

```sh
cd native/widgets
xcodegen generate
xcodebuild -project ConduitMacWidgets.xcodeproj -scheme ConduitMacWidgets \
  -destination 'platform=macOS' CODE_SIGNING_ALLOWED=NO build
./test-snapshot.sh
```

Conduit must **opt in per installation** and publish only the active
workspace's fresh Live Page names. The helper and extension share a
signed team-prefixed App Group, not Desktop's ordinary application data.
Neither the widget nor the helper has a network entitlement. There are
no host addresses, credentials, chat/page IDs, HTML, or approval
operations in the snapshot or widget URLs. Updates are atomic and
validated. Links stop resolving at 15 minutes. WidgetKit is asked to replace the view at that time; macOS controls refresh timing, and an already rendered title can remain visible. Privacy-sensitive marking is not a guarantee of immediate lock-screen redaction. Only publish titles suitable for display on this computer. Shared files are
limited to one bounded current snapshot. The helper accepts a new
snapshot as UTF-8 JSON on stdin, or clears it:

```text
ConduitMacWidgets --replace-live-pages
ConduitMacWidgets --clear-live-pages
```

The wire shape is `{ version: 1, generation: UUID, capturedAt: epochMillis,
pages: [{ id: opaqueLowercaseUUID, title: string, updatedAt: epochMillis }] }`.
Put newest first and include at most 20 pages. A tap uses
`conduit://widget/live-pages`, with an optional generation and opaque
page reference, never a host, profile or real page ID. The signed
Desktop app must match the link generation and page reference against a
fresh mapping and a successful, current catalog read of just the selected profile in the currently authorized workspace or open the
ordinary Live Pages list instead. Pinned references are stable while the same
workspace stays selected across manual refreshes, not across an Electron
restart or a scope switch. Select the pin again after publishing a new scope.

## Integration and release gates

1. The manual Publish and Clear controls use the authenticated profile
   on screen. The main-frame-only bridge fences asynchronous reads,
   serializes cache clearing on scope changes, and uses the fixed native
   helper commands. No launch-on-login, new sandbox permission or
   background network access is needed.
2. The Electron route resolves an optional opaque reference through
   the current authorized Live Pages catalog. If it no longer resolves,
   it opens the list instead of switching to a different profile.
3. The upstream Developer ID team must confirm the same validated Mac
   App Group on the companion and extension, Cocoa signing and
   provisioning as applicable, nested signatures on both architectures,
   notarization and universal DMG/updater integration. Validate registration
   in the actual macOS desktop/Notification Center gallery, taps with
   Conduit open and closed, stale/locked redaction, and update/rollback on
   a clean Mac. Test switch/clear and publish-versus-switch ordering on a
   two-profile test server.
4. The iPhone Live Pages widget shipped upstream through #4563 and its follow-up #4951. Its snapshot is
   separate; no shared identifiers or keychain data are reused here.

Apple's separate [Use iPhone widgets on your Mac](https://support.apple.com/guide/mac-help/mchl52be5da5/mac)
can display available iPhone widgets on supported Macs, but a tap can
require opening the iPhone app. That is not this native Mac companion.
See [Apple App Groups configuration](https://developer.apple.com/documentation/xcode/accessing-app-group-containers-in-your-existing-macos-app)
for Developer ID release requirements.

### Maintainer handoff: packaging the external release

- Build the companion for arm64 and x86_64 with the **same** Developer
  ID team and the same provisioned or validated team-prefixed App Group
  in its app and extension. The Xcode project derives the prefix from
  `DEVELOPMENT_TEAM`; use `xcodebuild ... DEVELOPMENT_TEAM=<upstream team>
  ARCHS="arm64 x86_64" ONLY_ACTIVE_ARCH=NO` in the Mac release builder.
- Stage the completed signed bundle at
  `Conduit.app/Contents/Resources/ConduitMacWidgets.app` before signing the
  outer Electron bundle. The existing Electron code enables publishing
  only if its known enclosed executable is present; don't add a developer
  path override to the shipped client. Register the companion through the
  chosen supported install flow; a nested app being present on disk does
  not prove the gallery discovers it.
- Before final notarization, check both bundles' identifiers, architectures,
  validated App Group, and nested signatures with `lipo -info` and
  `codesign --display --entitlements -`. After delivery, install and launch
  on a clean Mac with the production signing identity. Confirm the gallery
  sees all three families, publish/clear from Live Pages, use a pinned tap
  to open the same page, then switch profiles while the source read is
  pending and confirm the widget cannot open the old page. Finally exercise
  update, rollback, and uninstall. The companion's signing/registration
  flow and release workflow aren't changed by this local branch.
