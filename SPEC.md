# Blood Conduit v1 — Chat MVP Specification

## Purpose

Rewrite Conduit Desktop (Electron/React) in Blood (`anomalyco/blood` v0.0.23) as a native GUI client for Hermes Agent dashboards. V1 delivers a single-host Chat MVP: connect, list chats, read a transcript, send a message, stream replies, start a new chat, interrupt a turn. Fork: `RyanC92/blood-conduit`; implementation lives in `blood-app/`. The existing Electron tree (`src/`, `electron-builder.yml`, `package.json`) stays as the upstream reference and is not modified by v1 work.

## Upstream links

- Upstream app: https://github.com/kaishi00/hermes-conduit-desktop (v1.2.1; protocol sources `src/vendor/hermes-shared/`, auth `src/main/auth.ts`)
- Phone app: https://github.com/kaishi00/hermes-conduit
- Hermes Agent: https://github.com/NousResearch/hermes-agent
- Blood compiler and stdlib packages: https://github.com/anomalyco/blood (`v0.0.23`)
- This fork: https://github.com/RyanC92/blood-conduit

## Goals / non-goals

Goals: Blood-only native `pkg/ui` app; JSON-RPC 2.0 over `http.WsConn`; all three v1 auth modes; reconnect + heartbeat; Linux x86-64 and Windows x86-64 installer artifacts; deterministic tests including a loopback fake gateway; blind A/B verification.

Non-goals (deferred): OIDC/PKCE, browser sign-in proxy, attachments, images, multi-host, profiles/bots/group chats, notifications/tray, approval/clarify UI, Live Pages, Quick Ask, voice, i18n, macOS, session search/archive/branch, `session.events.since` replay fold. Server→client requests other than `gateway.ping` are declined (`-32601`) in v1.

## Architecture

Single Blood package `blood-app/` (`package.blood`: `name: "bloodconduit"`, `version: "0.1.0"`, `entry: "bloodconduit.main"`). No imports in Blood: one namespace `bloodconduit`, `pub`/`priv` visibility, `mut` at call sites, `?` propagate / `??` catch-default, `.Some`/`.None`, `needs`/`fails` effects. Modules are files in the same namespace:

| File | Responsibility |
|---|---|
| `blood-app/main.blood` | `pub fn main()`; wires `config` -> `auth` -> `gateway` -> `app`, launches `ui.app.run` |
| `blood-app/config.blood` | `Config { base_url, auth_mode, token, username, password, allow_insecure, profile }`; validation/normalization of base URL; in-memory secret handling |
| `blood-app/auth.blood` | Discovery (`GET /api/auth/providers`, `GET /api/status`), open page scrape, token, password login + ticket mint, ws URL assembly, `X-Conduit-*` / `X-Hermes-Session-Token` headers |
| `blood-app/gateway.blood` | JSON-RPC 2.0 framing, request IDs, `client.capabilities` handshake, heartbeat, event dispatch, reconnect scheduler, RPC methods |
| `blood-app/store.blood` | `AppState`, `ChatItem`, `TranscriptRow`, reducers for events and RPC results |
| `blood-app/ui.blood` | `draw` / `on` for `ui.app.run`, panes, messages, keyboard shortcuts |
| `blood-app/*_tests.blood` | VM unit tests per module (separate test batch; excluded from `blood build`) |
| `scripts/blood-fake-gateway.blood` | Loopback `http.WsConn` server script for integration tests |

Manifest baseline (`blood-app/package.blood`):

```blood
Package {
    name: "bloodconduit"
    version: "0.1.0"
    entry: "bloodconduit.main"
    deps: [
        Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Dep { name: "ui", source: .Blood, allow_ffi: true, allow_callbacks: ["blood_ui_live_relayout_cb"] }
        Dep { name: "ui.app", source: .Blood, allow_ffi: true }
    ]
    grants: [
        Grant { via: ["http", "schedule"], caps: [.Clock] }
        Grant { via: ["http", "tls"], caps: [.Fs] }
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
    ]
}
```

`http.ClientFetch(http.ClientFetchConfig { allow_http, allow_private_ips })` handles REST discovery/login; `http.WsConn` with `http.WsDialConfig { allow_insecure, allow_private_ips, connect_timeout_ms }` handles the socket. Blood syntax and layout conventions: `blood-app/README.md`.

## Wire protocol — MVP surface

Transport: `ws://` or `wss://` `<base>/api/ws`; JSON text frames. Requests `{jsonrpc:"2.0", id:<int|str>, method, params}`; responses `{id, result|error}`; notifications `{method:"event", params:{type, payload, session_id?, seq?}}`; server→client requests `{id:<str>, method, params}` answered `{id, result}`.

### Client→server RPC methods

| Method | Params | Result (fields used) |
|---|---|---|
| `client.capabilities` | `{server_requests: true}` | capabilities adoption; legacy probe |
| `gateway.ping` | `{}` | pong (heartbeat) |
| `session.list` | `{profile?, limit?}` | `{sessions: [{id, title, preview, started_at, message_count, source}]}` |
| `session.active_list` | `{profile?, current_session_id?}` | `{sessions: [{id, title, preview, status, last_active, message_count, model}]}` |
| `session.resume` | `{session_id, profile?}` | `{session_id, message_count, messages: [TranscriptMessage], info, running?, inflight?}` |
| `session.history` | `{session_id}` | `{count, messages: [TranscriptMessage]}` |
| `session.create` | `{title?, source?, profile?}` | `{session_id, stored_session_id, message_count, messages, info}` |
| `prompt.submit` | `{session_id, text, submission_id, profile?}` | `{status: "streaming"\|"queued"\|"steered"\|"redirected", user_row_id?}` |
| `session.interrupt` | `{session_id, profile?}` | `{status: "interrupted"\|"not_interrupted", interrupted?}` |

`submission_id` is mandatory on canonical (`session_authority`) gateways; omitting it yields `invalid_params`. Generate one unique ID per send.

### Server→client events (`method: "event"`)

| Type | Payload / handling |
|---|---|
| `gateway.ready` | Handshake trigger; may carry `resumed_handshake`, `heartbeat`, `replay_epoch` |
| `message.start` | `{text?, display_text?, turn_id?}` — begin assistant bubble |
| `message.delta` | `{text: str\|null, rendered?, segment?, offset?, turn_id?}` — `null` is a segment boundary; drop duplicate `segment`/`offset` chunks |
| `message.interim` | `{text, already_streamed, segment?, turn_id?}` — replace interim text unless `already_streamed` |
| `message.complete` | `{text?, usage?, status?, error?}` — finalize bubble; surface `error` |
| `tool.start` / `tool.complete` | `{tool_id?, name, summary, result_text?, inline_diff?}` — compact tool row |
| `reasoning.delta` | `{text}` — optional collapsible reasoning text |
| `error` | `{message}` — connection-level error banner |
| `session.title` | `{title, session_id?}` — update chat list item |
| `sessions.changed` | refresh `session.list` + `session.active_list` |
| `status.update` | `{status?}` — live session status indicator |
| `session.info` | `SessionLiveInfo` — update info for open session |

## Authentication flows

Base URL normalization: default `http` for loopback/local/private hosts (`localhost`, `127.*`, `10.*`, `192.168.*`, `172.16-31.*`, `100.64-127.*`, `::1`, `fc/fd*`, `fe80:*`), `https` otherwise; strip query, fragment, credentials, trailing slash; keep proxy path prefix. Requests carry `X-Conduit-Client: conduit` and `X-Conduit-Platform: desktop`; REST token auth adds `X-Hermes-Session-Token: <token>`. Timeout 15s per request, max 5 redirects, never follow a redirect off the dashboard origin with credentials.

1. **Discovery:** `GET /api/auth/providers` (`auth_flows`, `providers`), `GET /api/status` (`auth_required`, `auth_providers`). `auth_required: false` -> `open`.
2. **open:** `GET /` scrape `__HERMES_SESSION_TOKEN__ = "<token>"`; loopback fallback reads `<HERMES_HOME|~/.hermes>/webapp/session-token` (43-char `[A-Za-z0-9_-]`). Dial `?token=<token>`.
3. **token:** user pastes `HERMES_DASHBOARD_SESSION_TOKEN`; dial `?token=<token>` (REST uses the header).
4. **password:** `POST /auth/password-login` with `{provider:"basic",username,password}`, absorb `Set-Cookie` jar; before each dial `POST /api/auth/ws-ticket` with cookies mints a fresh single-use `ticket`; dial `?ticket=<ticket>`. Ticket is single-use, so every reconnect mints a new one; a 401/403 means signed out.

Declared v1 auth modes in `Config`: `open`, `token`, `password` (OIDC and browser proxy explicitly out of scope).

## State model

```blood
pub struct ChatItem {
    id: str
    title: str
    preview: str
    status: str        // idle | starting | waiting | working | streaming | resuming
    message_count: i64
    model: str
    last_active: i64
}
pub struct TranscriptRow {
    role: str          // user | assistant | tool | system
    text: str
    display_kind: str
    name: str
    tool_summary: str
    timestamp: i64
    row_id: i64
    error: str
}
pub struct AppState {
    config: Config
    connection: str    // idle | connecting | open | closed | error
    status_text: str
    chats: Vec<ChatItem>
    active_chat_id: str
    rows: Vec<TranscriptRow>
    streaming_text: str
    streaming: bool
    composer: str
    page: str          // chats | connect
    reconnect_attempt: i64
}
```

Events and RPC results produce values consumed by pure reducers in `store.blood` (no UI or I/O effects); `ui.blood` renders `AppState` and sends `Msg` commands back to `app.blood`, which owns the gateway lifecycle.

## UI layout

`ui.app.run("Blood Conduit", 1100.0, 720.0, state, draw, on)` with a two-pane `ui.View` layout:

- **Left pane (list, ~280pt):** connection status line, `+ New chat` button, scrollable list of `ChatItem` rows (title, preview, status dot), click selects chat and calls `session.resume`.
- **Right pane (transcript):** scrollable `TranscriptRow` list plus a live streaming bubble (`streaming_text`), error banner when `error` event or `message.complete.error` arrives.
- **Composer (bottom of right pane):** `v.field` text input; Enter sends `prompt.submit` with fresh `submission_id`; `Stop` button / Escape calls `session.interrupt` when streaming. Send disabled while disconnected or mid-submit.
- **Connect/settings pane:** overlay toggled from the header; base URL, auth mode selector, token or username/password fields, `allow_insecure` toggle (private hosts only), Connect button; secrets are never rendered after entry.
- **Keybindings:** `Ctrl+N` new chat, `Ctrl+L` focus composer, `Escape` interrupt/close settings.

## Reconnect & heartbeat

- Dial timeout: 15s (`http.WsDialConfig.connect_timeout_ms`); handshake waits for `gateway.ready` then sends `client.capabilities {server_requests: true}`. Legacy probe only for v1; canonical gateways advertising `resumed_handshake` use the folded `client.hello` in a later release.
- Heartbeat: send `gateway.ping` every 15s (`15_000` ms); 45s deadline (`45_000` ms). Any inbound frame counts as liveness (`heartbeatLiveness: 'any-inbound'`); if 45s elapse with no inbound frame, drop the socket and reconnect.
- Backoff: `min(15_000, 300 * 2 ** attempt)` ms with full jitter `[0, ceiling)` (`std.Random` for jitter); stable open of 5s resets the ladder. Auth gate close codes 4401/4403 stop retrying and return to the connect pane.
- On each successful reconnect: re-run discovery/ticket if password mode, wait for `gateway.ready`, refresh `session.list` + `session.active_list`, and re-resume `active_chat_id` (falling back to `session.history` if `message_count` disagrees with local rows).

## Security notes

**Blood v0.0.23 warning:** `std.crypto`, `tls`, and everything built on them are early pre-alpha and **unaudited**. Do not treat TLS in this build as production-grade; prefer loopback or a trusted network and a hardened reverse proxy for remote hosts.

- Secrets (`token`, `password`, `ticket`, cookie jar) stay in memory in `Config`; never log them, never include them in error strings or UI text, never write them to disk in v1. Clear the password field immediately after login.
- `allow_insecure` (`http.WsDialConfig.allow_insecure` / `ClientFetchConfig.allow_http`) defaults to false and may only be enabled by the user for loopback/private addresses; warn in the connect pane when enabling. `allow_private_ips` is enabled only for the same user opt-in.
- Never follow redirects off the dashboard origin with Conduit headers, cookies or tokens. Decline unknown server→client requests with JSON-RPC `-32601` (v1 does not approve or answer prompts).
- Treat all gateway strings as untrusted UI text (escape/avoid raw control sequences).

## Build & installer plan

CI + local commands (run from `blood-app/`):

```sh
blood check
blood lint
blood test --engine vm
blood build bloodconduit.main -o ../dist/bloodconduit
```

`blood build` requires Clang 19+, Vulkan, and `wgpu-native` v29 on Linux; Windows target is experimental (Win32/D3D12). `blood test --engine vm` runs without those GPU/clang dependencies.

| Platform | Artifacts |
|---|---|
| Linux x86-64 | `dist/bloodconduit`, `dist/bloodconduit.desktop`, `dist/install.sh`, packed as `dist/bloodconduit-linux-x86_64.tar.gz`; `install.sh` copies binary to `~/.local/bin`, `.desktop` to `~/.local/share/applications`, icon to `~/.local/share/icons/hicolor/256x256/apps` |
| Windows x86-64 | `dist/bloodconduit.exe` + `dist/install.ps1` packed as `dist/bloodconduit-windows-x86_64.zip`; `install.ps1` installs into `%LOCALAPPDATA%\BloodConduit` and optionally creates a Start Menu shortcut |

Both installers are plain scripts; no Electron, Node, pnpm, or `electron-builder` in the v1 runtime.

## Test plan

- **VM unit tests (`blood test --engine vm`)** in `blood-app/*_tests.blood`: `config_tests.blood` (URL normalization, local-host detection, secret handling), `auth_tests.blood` (provider/status decoding, page token regex, cookie jar, ticket flow with injected fetch), `gateway_tests.blood` (frame encode/decode, request IDs, event dispatch, `message.delta` boundary + segment/offset dedupe, backoff bounds), `store_tests.blood` (reducers for list, resume, delta, complete, error), `ui_tests.blood` (headless `ui.FakeShell` / `ui.Window.headless(.Dark)` draw + `on`, no GPU deps).
- **Fake-gateway integration test:** `scripts/blood-fake-gateway.blood` runs a loopback `http.WsConn` server that implements `gateway.ready`, `client.capabilities`, `gateway.ping`, the MVP RPC methods, and emits `message.start` / `message.delta` (including `text: null` and duplicate offsets) / `message.complete`, `sessions.changed`, `error`, and an unknown server request. Integration test asserts connect -> list -> resume -> submit -> stream -> interrupt, plus reconnect with a forced socket drop.
- **Finish gate:** `blood check && blood lint && blood test --engine vm && blood build bloodconduit.main -o ../dist/bloodconduit`.

## Blind A/B verification

Give an alternate model (e.g. `opencode` with DeepSeek) **only** this `SPEC.md`, `blood-app/README.md`, and the git diff of the candidate implementation — no conversation history, no prompt hints, no test hints. Ask it to (1) map REQ-01..REQ-08 to concrete code locations, (2) flag any spec clause missing or contradicted, (3) name the top 3 protocol/security defects with file:line evidence, (4) run `blood check && blood lint && blood test --engine vm` on a clean checkout of the diff and report raw results. Compare its findings against the author's checklist; every unaddressed blocker must be fixed before release, then re-run the blind check on the new diff.

## Milestones / PR slicing

- **PR1 — Scaffold + protocol core + fake gateway tests:** `package.blood`, `main.blood`, `config.blood`, `gateway.blood`, `store.blood`, `scripts/blood-fake-gateway.blood`, VM tests; CLI/headless verify of the full RPC/event sequence.
- **PR2 — UI MVP:** `ui.blood`, `app.blood`, draw/on reducers, headless UI test; connect -> list -> transcript -> send -> stream -> new chat -> interrupt works end-to-end against fake gateway.
- **PR3 — Auth + reconnect:** `auth.blood` (open/token/password), discovery, cookie jar, ticket mint per dial, heartbeat, full-jitter backoff, re-resume on reconnect; fault tests for 401/403 and silent socket drops.
- **PR4 — Installers + docs:** Linux/Windows artifacts, `install.sh` / `install.ps1`, CI matrix, user docs, blind A/B verification results.

## Risks

- **Pre-alpha churn:** Blood v0.0.23 APIs, `pkg/http` and `pkg/ui` may change between tags; pin `v0.0.23` via `package.lock` and `toolchain: "0.0.23"`; expect to adapt on upgrade.
- **wgpu/clang build deps:** Linux `blood build` needs Clang 19+, Vulkan, `wgpu-native` v29; CI runners must pre-install them, otherwise only `blood test --engine vm` passes.
- **Windows UI experimental:** Win32/D3D12 backend is experimental; treat Windows installer as best-effort in v1 and document known limitations.
- **Canonical vs legacy gateways:** `session_authority` gateways require `submission_id`, fold `client.hello` when `resumed_handshake` is advertised, and stamp `seq`/epoch; legacy gateways may omit them. V1 uses the legacy capabilities probe and always sends `submission_id`; unknown server requests are declined, so approval/clarify prompts from canonical gateways are not handled.
- **TLS unaudited:** see Security notes; do not market this build as secure for untrusted networks.

## Acceptance criteria

| ID | Criterion | Verification |
|---|---|---|
| REQ-01 | Connect to `ws(s)://<base>/api/ws`, receive `gateway.ready`, send `client.capabilities {server_requests:true}`; 15s dial timeout and 4401/4403 auth-close handled | `gateway_tests.blood`, fake-gateway integration |
| REQ-02 | Populate chat list from `session.list` and `session.active_list`; refresh on `sessions.changed` | `store_tests.blood`, fake-gateway integration |
| REQ-03 | Open transcript via `session.resume` with `session.history` fallback; render `TranscriptMessage` rows | `store_tests.blood`, fake-gateway integration |
| REQ-04 | `prompt.submit` with `submission_id`; stream `message.start`/`delta` (`text:null` boundary, segment/offset dedupe)/`interim`/`complete`; show `error` | `gateway_tests.blood`, fake-gateway integration |
| REQ-05 | `session.create` opens a new chat; `session.interrupt` stops an in-flight turn; unknown server requests decline with `-32601` | fake-gateway integration, `gateway_tests.blood` |
| REQ-06 | open (page scrape / local webapp token), pasted token, and password (`/auth/password-login` + `/api/auth/ws-ticket`) flows, with Conduit and session-token headers | `auth_tests.blood`, fake-gateway integration |
| REQ-07 | Heartbeat every 15s, 45s liveness deadline; reconnect with full jitter `300ms` base / `15s` cap, 5s stable-open reset, re-resume active session | `gateway_tests.blood`, forced-drop integration |
| REQ-08 | Native `pkg/ui` app builds via `blood build bloodconduit.main -o ../dist/bloodconduit`; Linux tarball+`.desktop`+`install.sh` and Windows zip+`install.ps1`; headless UI test passes | `ui_tests.blood`, `blood check && blood lint && blood test --engine vm && blood build ...`, artifact check |
