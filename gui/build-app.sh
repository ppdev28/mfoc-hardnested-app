#!/usr/bin/env bash
# Builds the mfoc-hardnested CLI and then packages the desktop GUI.
#   Linux  -> dist/*.deb
#   macOS  -> dist/*.dmg   (ARM/Apple Silicon)
#
# Run it from anywhere; paths are resolved relative to this script.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

echo "==> 1/3  Compilando el binario mfoc-hardnested"
cd "$ROOT"
if [ ! -x "src/mfoc-hardnested" ]; then
  autoreconf -vis
  ./configure
  make -j"$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)"
fi
file src/mfoc-hardnested

echo "==> 2/3  Instalando dependencias de la GUI"
cd "$HERE"
npm install

echo "==> 3/3  Empaquetando la aplicación"
case "$(uname -s)" in
  Darwin) npm run dist:mac ;;
  Linux)  npm run dist:linux ;;
  *)      npm run dist ;;
esac

echo
echo "Listo. Artefactos en: $HERE/dist"
ls -la "$HERE/dist" | grep -iE '\.deb$|\.dmg$' || true
