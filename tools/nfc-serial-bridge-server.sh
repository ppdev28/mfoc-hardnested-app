#!/usr/bin/env bash
# =============================================================================
# nfc-serial-bridge-server.sh  (ejecutar EN EL SERVIDOR Linux, donde corre mfoc)
#
# Crea un puerto serie virtual (pty) puenteado por TCP al PN532 que comparte el
# Mac (ver nfc-serial-bridge-mac.sh). Luego imprime el connstring de libnfc que
# debes usar, para que mfoc-hardnested abra el lector remoto como si fuera local.
#
# Requiere socat:  sudo apt install socat
#
# Uso:
#   ./nfc-serial-bridge-server.sh <IP_O_HOST_DEL_MAC> [puerto] [baudios] [ruta_pty]
#
# Recomendado por tunel SSH (host = localhost); ver docs/REMOTE-NFC.md:
#   ssh -N -L 3333:localhost:3333 usuario@mac &
#   ./nfc-serial-bridge-server.sh localhost 3333
# =============================================================================
set -euo pipefail

HOST="${1:-}"
PORT="${2:-3333}"
BAUD="${3:-115200}"
LINK="${4:-/tmp/nfc-pn532}"

if [ -z "$HOST" ]; then
  echo "Uso: $0 <IP_O_HOST_DEL_MAC> [puerto] [baudios] [ruta_pty]" >&2
  exit 1
fi
if ! command -v socat >/dev/null 2>&1; then
  echo "ERROR: socat no esta instalado. Instalalo con:  sudo apt install socat" >&2
  exit 1
fi

CONNSTRING="pn532_uart:${LINK}"

echo ">> Puente TCP -> pty serie virtual"
echo "   Mac remoto  : ${HOST}:${PORT}"
echo "   pty local   : ${LINK}"
echo "   Baudios     : ${BAUD}"
echo
echo "   Cuando veas el pty creado, lanza el ataque apuntando a ese lector:"
echo
echo "     # CLI:"
echo "     LIBNFC_DEFAULT_DEVICE='${CONNSTRING}' ./src/mfoc-hardnested -O card.mfd"
echo
echo "     # o en la GUI: campo 'Dispositivo NFC (libnfc)' ->  ${CONNSTRING}"
echo
echo ">> Ctrl-C para parar."

exec socat -d -d "PTY,link=${LINK},raw,echo=0,b${BAUD},waitslave" "TCP:${HOST}:${PORT}"
