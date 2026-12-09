#!/usr/bin/env bash
# Install LibreOffice on TRIJYA-3 WITHOUT sudo (gap E5): the NAS indexer needs it
# to read old binary .doc and .xls files (file_rescue.soffice_convert).
#
# It unpacks The Document Foundation's official .deb release into a folder under
# the home directory. Nothing system-wide changes, so it survives a Windows
# restart and a WSL restart (the folder lives on the WSL disk), and it never
# touches the running ingest build or the indexer.
#
# Run it ON the box (not piped into bash -s: tools inside would eat the script):
#   bash ~/forge-ops/scripts/ops/install-libreoffice.sh   (connector-deploy.sh puts it there)
# Env: LO_VERSION (default 26.2.7)   LO_PREFIX (default ~/opt/libreoffice)
#      LO_MIRROR (optional): a mirror folder for the big download when the default
#      redirect is slow. The checksum always comes from download.documentfoundation.org.
#
# Result: $LO_PREFIX/current/program/soffice  (the indexer finds it there, or
# via NAS_INDEXER_SOFFICE; see scripts/nas-connector/file_rescue.py).
# Safe to run again: it exits at once when this version is already installed.
# Run it under `nice -n 19 ionice -c3` while the ingest build is running.
set -euo pipefail

VER="${LO_VERSION:-26.2.7}"
PREFIX="${LO_PREFIX:-$HOME/opt/libreoffice}"
BASE="https://download.documentfoundation.org/libreoffice/stable/$VER/deb/x86_64"
MIRROR="${LO_MIRROR:-$BASE}"
TARBALL="LibreOffice_${VER}_Linux_x86-64_deb.tar.gz"
DEST="$PREFIX/$VER"
PROG="$PREFIX/current/program"

if [ -x "$PROG/soffice" ] && "$PROG/soffice" --headless --version 2> /dev/null | grep -q "LibreOffice $VER"; then
  echo "LibreOffice $VER already installed at $DEST"
  exit 0
fi

mkdir -p "$PREFIX"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/lo-install.XXXXXX")"
trap 'rm -rf "$WORK" "$DEST.tmp"' EXIT

echo "download $TARBALL"
curl -fsSL --retry 3 --max-time 1800 -o "$WORK/$TARBALL" "$MIRROR/$TARBALL"
curl -fsSL --retry 3 --max-time 60 -o "$WORK/$TARBALL.sha256" "$BASE/$TARBALL.sha256"
# The .sha256 file reads "<hash>  <name>": check the download against it.
( cd "$WORK" && sha256sum -c "$TARBALL.sha256" )

tar -xzf "$WORK/$TARBALL" -C "$WORK"
rm -rf "$DEST.tmp"; mkdir -p "$DEST.tmp"
# Unpack every .deb but the desktop-menu integration packages.
for deb in "$WORK"/LibreOffice_*/DEBS/*.deb; do
  case "$(basename "$deb")" in *desktop-integration*|*debian-menus*) continue ;; esac
  dpkg-deb -x "$deb" "$DEST.tmp"
done

# The program folder is opt/libreofficeNN.N/program inside the unpacked tree.
OPT="$(ls -d "$DEST.tmp"/opt/libreoffice*/ | head -1)"
[ -x "${OPT}program/soffice" ] || { echo "soffice not found after unpacking" >&2; exit 1; }
rm -rf "$DEST"
mv "$DEST.tmp" "$DEST"
ln -sfn "$DEST/opt/$(basename "$OPT")" "$PREFIX/current"

# System libraries LibreOffice needs that a bare Ubuntu/WSL box lacks (Mozilla
# NSS and NSPR). Without sudo: download the packages (apt-get download needs no
# root), unpack them, and put the libraries next to soffice.bin, which finds
# them through its $ORIGIN run path. Only done when ldd reports them missing.
if ldd "$PROG/soffice.bin" 2> /dev/null | grep -q 'not found'; then
  LIBS="$WORK/libs"; mkdir -p "$LIBS/dl"
  ( cd "$LIBS/dl" && apt-get download libnss3 libnspr4 > /dev/null )
  for deb in "$LIBS"/dl/*.deb; do dpkg-deb -x "$deb" "$LIBS/x"; done
  cp -a "$LIBS"/x/usr/lib/*/lib* "$PROG/"
fi
# Anything still missing is listed, not hidden.
missing="$(ldd "$PROG/soffice.bin" 2> /dev/null | grep 'not found' || true)"
[ -z "$missing" ] || { echo "MISSING LIBRARIES:"; echo "$missing"; exit 1; }

"$PROG/soffice" --headless --version
echo "installed LibreOffice $VER; soffice = $PROG/soffice"
