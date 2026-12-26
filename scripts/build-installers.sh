#!/usr/bin/env bash
set -euo pipefail

ROOT="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="${VERSION:-0.1.0}"
SKIP_NATIVE="${SKIP_NATIVE:-0}"
BUILD_NATIVE="${BUILD_NATIVE:-1}"
EXTRA_BUILD_ARGS=()
if [[ "${1:-}" == "--release" || "${RELEASE:-0}" == "1" ]]; then
  EXTRA_BUILD_ARGS+=(--release)
fi

missing=()
if [[ "$SKIP_NATIVE" != "1" ]]; then
  BLOOD="${BLOOD:-}"
  if [[ -z "$BLOOD" ]]; then
    if command -v blood >/dev/null 2>&1; then
      BLOOD="$(command -v blood)"
    elif [[ -x "$HOME/.blood/bin/blood" ]]; then
      BLOOD="$HOME/.blood/bin/blood"
    else
      missing+=("blood (on PATH or \$HOME/.blood/bin/blood)")
    fi
  fi
  if [[ "$BUILD_NATIVE" == "1" ]]; then
    if ! command -v clang >/dev/null 2>&1; then
      missing+=("clang >= 19")
    else
      major="$(clang --version | sed -nE 's/.*version ([0-9]+).*/\1/p' | head -n1)"
      if [[ -z "$major" || "$major" -lt 19 ]]; then
        missing+=("clang >= 19 (found: ${major:-unknown})")
      fi
    fi
    for pkg in wayland-client xkbcommon freetype2 harfbuzz fontconfig vulkan; do
      if [[ "${REQUIRE_UI_DEPS:-0}" == "1" ]] && ! pkg-config --exists "$pkg" 2>/dev/null; then
        missing+=("pkg-config package '$pkg'")
      fi
    done
  fi
fi
if (( ${#missing[@]} )); then
  echo "ERROR: missing required build prerequisites:" >&2
  for item in "${missing[@]}"; do
    echo "  - $item" >&2
  done
  echo "Install them and re-run, or set SKIP_NATIVE=1 to package a placeholder." >&2
  exit 1
fi

cd "$ROOT/blood-app"
mkdir -p dist
DIST="$ROOT/dist"
mkdir -p "$DIST"

cat > dist/blood-conduit.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=Blood Conduit
Comment=Native Hermes Agent dashboard client
Exec=blood-conduit
Terminal=false
Categories=Chat;Network;
EOF

cat > dist/install.sh <<'EOF'
#!/bin/sh
set -eu
src="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)/blood-conduit"
if [ ! -f "$src" ]; then
  echo "ERROR: blood-conduit binary not found next to install.sh" >&2
  exit 1
fi
mkdir -p "$HOME/.local/bin" "$HOME/.local/share/applications"
cp "$src" "$HOME/.local/bin/blood-conduit"
chmod +x "$HOME/.local/bin/blood-conduit"
cat > "$HOME/.local/share/applications/blood-conduit.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Blood Conduit
Comment=Native Hermes Agent dashboard client
Exec=$HOME/.local/bin/blood-conduit
Terminal=false
Categories=Chat;Network;
DESKTOP
echo "Installed to $HOME/.local/bin/blood-conduit"
echo "Run: $HOME/.local/bin/blood-conduit"
EOF
chmod +x dist/install.sh

if [[ "$SKIP_NATIVE" == "1" ]]; then
  cat > dist/README.md <<EOF
# Blood Conduit ${VERSION} (placeholder package)

Native binary was not built (SKIP_NATIVE=1 or prerequisites unavailable).
Required to build natively: blood (v0.0.23), clang >= 19 (BLOOD_CC or PATH).
Windowed UI additionally needs: wayland-client, xkbcommon, freetype2,
harfbuzz, fontconfig, vulkan (set REQUIRE_UI_DEPS=1 to enforce here).

Once built, run ./install.sh to install into ~/.local/bin and the desktop menu.
EOF
  tar -czf "$DIST/blood-conduit-${VERSION}-linux-x86_64.tar.gz" \
    -C dist install.sh README.md blood-conduit.desktop
else
  "$BLOOD" build bloodconduit.main -o dist/blood-conduit "${EXTRA_BUILD_ARGS[@]}"
  cat > dist/README.md <<EOF
# Blood Conduit ${VERSION}

Native Blood Conduit client for Hermes Agent dashboards.

Run ./install.sh to install to ~/.local/bin/blood-conduit and register the
desktop entry in ~/.local/share/applications/blood-conduit.desktop, then run:

  ~/.local/bin/blood-conduit
EOF
  tar -czf "$DIST/blood-conduit-${VERSION}-linux-x86_64.tar.gz" \
    -C dist blood-conduit install.sh README.md blood-conduit.desktop
fi
echo "Packaged: $DIST/blood-conduit-${VERSION}-linux-x86_64.tar.gz"
