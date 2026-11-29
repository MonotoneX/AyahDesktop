#!/usr/bin/env bash
set -euo pipefail

APK_PATH="${1:-./ayah-7-8-2.apk}"
if [[ ! -f "$APK_PATH" ]]; then
  echo "Usage: $0 <path-to-ayah.apk>"
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Extracting assets from $APK_PATH..."
unzip -q -o "$APK_PATH" \
  "assets/books/*" \
  "assets/databases/*" \
  "assets/quran-images/*" \
  "assets/realm/*" \
  "assets/hafs_smart_08.ttf" \
  "assets/quran_numbers.ttf" \
  "assets/quran_titles.ttf" \
  -d "$TMP_DIR"

mkdir -p assets/fonts assets/books assets/databases assets/quran-images
cp "$TMP_DIR/assets/"*.ttf assets/fonts/
cp "$TMP_DIR/assets/books/"* assets/books/
cp "$TMP_DIR/assets/databases/"*.db assets/databases/
cp -r "$TMP_DIR/assets/quran-images/"* assets/quran-images/

echo "Converting Realm databases to SQLite..."
NODE_PATH="${NODE_PATH:-/tmp/realm-export/node_modules}" \
  node scripts/export_realm_to_sqlite.js \
  "$TMP_DIR/assets/realm/quran.realm" \
  "$TMP_DIR/assets/realm/audio.realm" \
  assets/databases

echo "Assets ready in ./assets/"
