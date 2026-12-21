#!/usr/bin/env bash
# Run from the repo root as a regular user with a display (CI uses Xvfb).
set -euo pipefail
image=$PWD/release/Conduit-linux-x86_64.AppImage
# A runner with libfuse2 installed would mask a regression to the legacy runtime.
file "$image" | grep -E 'static-pie linked|statically linked'
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export HOME=$work
cd "$work"
"$image" --appimage-extract AppRun
"$image" --appimage-extract '*.desktop'
cmp "$OLDPWD/build/AppRun" squashfs-root/AppRun
test -x squashfs-root/AppRun
grep -Fx 'Exec=AppRun %U' squashfs-root/dev.conduit.desktop

# Exercise the normal mount where available, otherwise use the runtime's
# FUSE-free launch. Neither path should opt out of Chromium sandboxing.
args=()
if [[ ! -c /dev/fuse ]]; then args+=(--appimage-extract-and-run); fi
setsid "$image" "${args[@]}" --user-data-dir="$work/profile" &
app=$!
cleanup() {
  kill -- "-$app" 2>/dev/null || true
  wait "$app" || true
  rm -rf "$work"
}
trap cleanup EXIT
for _ in {1..60}; do
  kill -0 "$app"
  renderer=$(pgrep -o -s "$app" -f 'conduit-desktop --type=renderer ' || true)
  if [[ -n $renderer ]] &&
    grep -E '^NoNewPrivs:[[:space:]]+1$' "/proc/$renderer/status" &&
    grep -E '^Seccomp:[[:space:]]+2$' "/proc/$renderer/status"; then
    exit 0
  fi
  sleep 0.5
done
echo 'No Conduit renderer started' >&2
exit 1
