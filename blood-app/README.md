# Blood Conduit — design notes

Implementation notes for `blood-app/`; requirements and protocol surface live in `../SPEC.md`.

## Language constraints (Blood v0.0.23)

- No `import` statements: all files in `blood-app/` share namespace `bloodconduit`. Visibility is `pub` / `priv` (default `priv`).
- `mut` is written at the call site (`f(mut state)`), ownership is explicit (`move` to transfer). Effects are declared with `needs { ... }` and `fails { ... }`; propagate with `?`, default with `??`, catch with `f() catch { E { .. } => v }`.
- Option is `.Some(v)` / `.None`; `Vec` and `Map` come from the prelude. String interpolation uses `"$x ${expr}"`.
- `http` needs capabilities `.Clock .Fs .Net .Process .Random .Scheduler` and grants `http->schedule Clock`, `http->tls Fs`, `http->tls.io Fs,Net`. `ui` needs `allow_ffi: true` and callback `blood_ui_live_relayout_cb`.

## Module boundaries

```
config   -> normalized URL + credentials (in-memory only)
auth     -> REST discovery/login -> ws URL + auth query
gateway  -> JSON-RPC 2.0 over http.WsConn; heartbeat + reconnect; event dispatch
store    -> pure reducers: AppState, ChatItem, TranscriptRow
app      -> command loop: UI Msg -> gateway RPC -> store updates -> UI invalidate
ui       -> draw(AppState) + on(mut AppState, Msg), ui.app.run
main     -> entry bloodconduit.main; wires the loop
```

`store` performs no I/O so reducers are VM-testable without sockets or GPU. `app` is the only module that both calls gateway RPCs and mutates `AppState`; `ui` never calls RPCs directly.

## Wire handling

- One monotonic integer request ID per pending RPC; responses matched by ID, `event` notifications routed by `params.type`. Stale responses from a dropped socket generation are discarded.
- `message.delta`: `text: null` closes a segment (do not append text); `(segment, offset)` dedupes re-sent chunks; `message.interim` replaces the live bubble only when `already_streamed` is false.
- On reconnect: drop in-flight requests, re-mint a single-use password ticket if needed, wait for `gateway.ready`, send `client.capabilities`, refresh both chat lists, re-resume `active_chat_id`.
- Unknown server→client requests get JSON-RPC `-32601`; `gateway.ping` is answered with `{}`.

## UI notes

`ui.app.run(title, 1100.0, 720.0, state, draw, on)`; `draw` must be repeatable and side-effect free. Use keyed groups for chat rows and transcript rows so scroll state survives updates; untrusted gateway strings go through `v.text` only. `ui.FakeShell {}` and `ui.Window.headless(.Dark)` cover headless tests without Clang/Vulkan/wgpu-native.

## Build commands

```sh
cd blood-app
blood check
blood lint
blood test --engine vm
blood build bloodconduit.main -o ../dist/bloodconduit
```

`blood build` requires Clang 19+, Vulkan and `wgpu-native` v29 on Linux; Windows (Win32/D3D12) is experimental. TLS is pre-alpha and unaudited in this Blood version — see risks in `../SPEC.md`.
