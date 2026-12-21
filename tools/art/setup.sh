#!/usr/bin/env bash
# Installs Blender 4.5 LTS and KTX-Software 4.3.2 into .tools/ (gitignored). Idempotent.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TOOLS="$ROOT/.tools"
BLENDER_SERIES="4.5"
KTX_VERSION="4.3.2"
mkdir -p "$TOOLS"

# --- Blender ---------------------------------------------------------------
if [ -x "$TOOLS/blender/blender" ]; then
  echo "blender: present ($TOOLS/blender)"
else
  base="https://download.blender.org/release/Blender${BLENDER_SERIES}"
  file="$(curl -fsSL "$base/" | grep -oE "blender-${BLENDER_SERIES}\.[0-9]+-linux-x64\.tar\.xz" | sort -uV | tail -1)"
  [ -n "$file" ] || { echo "blender: no Linux build found at $base/" >&2; exit 1; }
  echo "blender: downloading $file"
  tmp="$TOOLS/$file.part"
  curl -fSL --retry 3 --progress-bar -o "$tmp" "$base/$file"
  rm -rf "$TOOLS/blender.tmp" && mkdir -p "$TOOLS/blender.tmp"
  tar -xJf "$tmp" -C "$TOOLS/blender.tmp" --strip-components=1
  mv "$TOOLS/blender.tmp" "$TOOLS/blender"
  rm -f "$tmp"
fi

# --- KTX-Software ----------------------------------------------------------
if [ -x "$TOOLS/ktx/usr/bin/toktx" ]; then
  echo "ktx: present ($TOOLS/ktx)"
else
  url="https://github.com/KhronosGroup/KTX-Software/releases/download/v${KTX_VERSION}/KTX-Software-${KTX_VERSION}-Linux-x86_64.deb"
  echo "ktx: downloading $url"
  work="$TOOLS/ktx.tmp"
  rm -rf "$work" && mkdir -p "$work"
  curl -fSL --retry 3 --progress-bar -o "$work/ktx.deb" "$url"
  (
    cd "$work"
    ar x ktx.deb
    data="$(ls data.tar.* | head -1)"
    mkdir root
    tar -xf "$data" -C root
  )
  rm -rf "$TOOLS/ktx"
  mv "$work/root" "$TOOLS/ktx"
  rm -rf "$work"
fi

echo "art toolchain ready in $TOOLS; run: source tools/art/env.sh"
