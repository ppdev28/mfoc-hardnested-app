#!/usr/bin/env bash
# =============================================================================
# nfc-serial-bridge-mac.sh  (ejecutar EN EL MAC, donde esta el lector PN532)
#
# Publica el puerto serie del PN532 por TCP para que un servidor Linux remoto
# pueda usarlo con libnfc como si estuviera enchufado alli. Asi el calculo
# (hardnested) corre en el servidor y el Mac solo reenvia bytes del puerto
# serie: uso de CPU practicamente nulo -> el Mac no se calienta.
#
# Requiere socat:  brew install socat
#
# Uso:
#   ./nfc-serial-bridge-mac.sh [/dev/cu.usbserial-XXXX] [puerto] [baudios]
#
# Si no pasas el dispositivo, intenta autodetectar un /dev/cu.usbserial*/usbmodem*.
# Por seguridad escucha solo en localhost: conecta el servidor por tunel SSH
# (ver docs/REMOTE-NFC.md). Para LAN directa usa ALLOW_LAN=1.
# =============================================================================
set -euo pipefail

DEV="${1:-}"
PORT="${2:-3333}"
BAUD="${3:-115200}"
ALLOW_LAN="${ALLOW_LAN:-0}"

if ! command -v socat >/dev/null 2>&1; then
  echo "ERROR: socat no esta instalado. Instalalo con:  brew install socat" >&2
  exit 1
fi

if [ -z "$DEV" ]; then
  DEV="$(ls /dev/cu.usbserial* /dev/cu.usbmodem* /dev/cu.SLAB_USBtoUART* 2>/dev/null | head -1 || true)"
  if [ -z "$DEV" ]; then
    echo "ERROR: no encuentro un puerto serie USB. Enchufa el PN532 o pasa la ruta como 1er argumento." >&2
    echo "Dispositivos disponibles:" >&2
    ls /dev/cu.* 2>/dev/null >&2 || true
    exit 1
  fi
fi

if [ "$ALLOW_LAN" = "1" ]; then
  LISTEN="TCP-LISTEN:${PORT},reuseaddr"
  echo ">> ATENCION: escuchando en todas las interfaces (LAN). Protege tu red." >&2
else
  LISTEN="TCP-LISTEN:${PORT},reuseaddr,bind=127.0.0.1"
fi

echo ">> Puente serie PN532 -> TCP"
echo "   Dispositivo : $DEV"
echo "   Escuchando  : ${PORT} ($( [ "$ALLOW_LAN" = 1 ] && echo LAN || echo localhost ))"
echo "   Baudios     : $BAUD"
echo
echo "   En el servidor, crea el pty remoto con:"
echo "     tools/nfc-serial-bridge-server.sh <IP_O_HOST_DEL_MAC> ${PORT} ${BAUD}"
echo "   (o por tunel SSH; ver docs/REMOTE-NFC.md)"
echo
echo ">> Ctrl-C para parar."

exec socat "$LISTEN" "FILE:${DEV},b${BAUD},raw,echo=0,crtscts=0"
