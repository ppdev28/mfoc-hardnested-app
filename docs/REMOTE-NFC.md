# Lector PN532 en el Mac, cálculo en el servidor (puerto serie sobre TCP)

El objetivo: tener el **lector PN532 enchufado al Mac** pero que `mfoc-hardnested`
(incluido el pesado ataque *hardnested*) corra **en un servidor Linux**. Así el Mac
no hace trabajo de CPU y **no se calienta** — solo reenvía los bytes del puerto serie.

Esto funciona porque el PN532 es un lector **serie (UART)**: su puerto se puede
publicar por TCP y reconstruir en el servidor como un puerto serie virtual que
`libnfc` abre con el connstring `pn532_uart:<ruta>`.

> ⚠️ No sirve para lectores USB nativos tipo ACR122U (ahí necesitarías USB-over-IP,
> p. ej. VirtualHere). Esto es específico de PN532/serie.

```
┌──────────── Mac ────────────┐            ┌─────────── Servidor Linux ───────────┐
│ PN532 (USB-serie)           │            │  pty virtual  /tmp/nfc-pn532          │
│   /dev/cu.usbserial-XXXX    │            │      ▲                                │
│        │                    │   TCP      │      │ socat                          │
│   socat TCP-LISTEN ─────────┼───(SSH)────┼──────┘                                │
│   (bridge-mac.sh)           │            │  mfoc-hardnested + GUI (hardnested)   │
└─────────────────────────────┘            └───────────────────────────────────────┘
       CPU ~0% (no calienta)                        aquí ocurre el cálculo
```

## Requisitos
- **Mac**: `brew install socat` (y, para el túnel, "Compartir → Inicio de sesión remoto" si vas a SSH hacia el Mac).
- **Servidor**: `sudo apt install socat`, y `mfoc-hardnested` + `libnfc` ya compilados/instalados.
- PN532 a 115200 baudios (lo habitual). Ajusta si tu placa usa otro valor.

## Pasos

### 1) En el Mac — publicar el puerto serie
```bash
cd mfoc-hardnested-app
tools/nfc-serial-bridge-mac.sh                     # autodetecta /dev/cu.usbserial*
# o explícito:
tools/nfc-serial-bridge-mac.sh /dev/cu.usbserial-0001 3333 115200
```
Por defecto escucha **solo en localhost** (lo conectas por túnel SSH). Para LAN
directa (red de confianza): `ALLOW_LAN=1 tools/nfc-serial-bridge-mac.sh ...`.

### 2) Túnel SSH (recomendado)
Desde el **servidor**, reenvía su puerto local al del Mac:
```bash
ssh -N -L 3333:localhost:3333 usuario@mac &
```
(O al revés desde el Mac: `ssh -N -R 3333:localhost:3333 usuario@servidor &`.)

### 3) En el servidor — crear el puerto serie virtual
```bash
cd mfoc-hardnested-app
tools/nfc-serial-bridge-server.sh localhost 3333 115200
# crea /tmp/nfc-pn532  ->  connstring:  pn532_uart:/tmp/nfc-pn532
```
Déjalo corriendo en una terminal.

### 4) Lanzar el ataque en el servidor contra el lector remoto
**CLI:**
```bash
LIBNFC_DEFAULT_DEVICE='pn532_uart:/tmp/nfc-pn532' ./src/mfoc-hardnested -O card.mfd
```
**GUI:** rellena el campo **"Dispositivo NFC (libnfc)"** con
`pn532_uart:/tmp/nfc-pn532` y pulsa *Ejecutar ataque* o *Chequear claves conocidas*.
(La GUI corre en el servidor; muéstrala por X-forwarding o Xvfb+VNC — ver
[`gui/README.md`](../gui/README.md).)

## Comprobación rápida
Con el puente activo, en el servidor:
```bash
LIBNFC_DEFAULT_DEVICE='pn532_uart:/tmp/nfc-pn532' nfc-list   # si tienes libnfc-bin
```
Debe listar el PN532. Si no aparece: revisa baudios, que el `cu.*` del Mac sea el
correcto, y que el túnel/puerto estén levantados.

## Sobre el calor del Mac
`mfoc-hardnested` lanza tantos hilos como núcleos lógicos tenga la máquina donde
corre (`sysconf(_SC_NPROCESSORS_ONLN)`) y **no expone opción para limitarlos**. Por
eso en local satura la CPU del Mac y calienta. Con este montaje el cálculo ocurre en
el servidor, así que el Mac se mantiene frío. Si además quisieras limitar los núcleos
usados al ejecutar en local, haría falta un pequeño cambio en el core (leer un número
de hilos de una variable de entorno); pídemelo y lo añado.
