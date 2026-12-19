# MFOC Hardnested GUI

Interfaz gráfica de escritorio para [`mfoc-hardnested`](../README.md), la herramienta
que recupera claves de autenticación de tarjetas **MIFARE Classic**.

La GUI es un envoltorio sobre el binario de línea de comandos: lanza el ataque,
muestra el progreso en tiempo real y presenta las claves recuperadas. No reimplementa
la criptografía — ejecuta el mismo `mfoc-hardnested` que se compila desde este repo.

![Esquema](build/icon.png)

## Qué incluye

- **▶ Ejecutar ataque** — lanza `mfoc-hardnested` con las opciones elegidas y vuelca la
  tarjeta a un `.mfd` (por defecto en `~/Documents/mfoc-dumps/`).
- **🔑 Subir claves** — selecciona un diccionario de claves (`-f`); también puedes añadir
  una clave suelta de 12 hex (`-k`).
- **🔍 Claves conocidas (estilo Mifare Classic Tool)** — sección con un diccionario de
  claves estándar editable. El botón *Chequear claves conocidas* recorre la tarjeta
  probando esas claves y recupera las Key A/B por sector. El diccionario se puede
  editar, importar (`.dic`/`.keys`/`.txt`), guardar (persiste entre sesiones) o
  restablecer al incluido. Diccionario base en
  [`resources/keys/mct-std-keys.dic`](resources/keys/mct-std-keys.dic) — el
  `extended-std.keys` de Mifare Classic Tool (≈2477 claves públicas). Tu lista
  personal (p. ej. `my.keys`) puedes cargarla con *Importar* y queda guardada en
  tu perfil de usuario, nunca en el repositorio.
- **Barra de progreso** — se actualiza leyendo la salida del CLI (tipo de tarjeta,
  sectores crackeados, fase hardnested).
- **Terminal integrada** — muestra el comando ejecutado y toda la salida en vivo,
  con colores, autoscroll y botones de copiar / guardar / limpiar.
- **Extras**: panel de opciones (`-C`, `-F`, `-Z`, `-P`, `-T`), rejilla de claves A/B
  recuperadas por sector, cronómetro, botón de detener y acceso directo a la carpeta
  del volcado.

## Requisitos

- Un lector NFC compatible con `libnfc` y una tarjeta MIFARE Classic.
- **Linux (Debian/Ubuntu)**: `libnfc`, `liblzma` (el `.deb` las declara como dependencia).
- **macOS (Apple Silicon)**: `brew install libnfc xz` (el binario CLI enlaza con esas libs).

### Permisos del lector en Linux

El acceso USB al lector no requiere `sudo` si tu usuario tiene permiso sobre el
dispositivo. Si `mfoc-hardnested` no encuentra el lector, añade una regla udev o
ejecuta la app con permisos adecuados sobre el dispositivo.

## Ejecutar en desarrollo

```bash
# 1. Compila el binario CLI (desde la raíz del repo)
autoreconf -vis && ./configure && make

# 2. Lanza la GUI
cd gui
npm install
npm start
```

## Construir el ejecutable

El script hace todo (compila el CLI + empaqueta):

```bash
cd gui
./build-app.sh
```

O manualmente:

```bash
cd gui
npm install
npm run dist:linux   # -> dist/mfoc-hardnested-gui_<ver>_amd64.deb
npm run dist:mac     # -> dist/*.dmg   (solo en macOS Apple Silicon)
```

> El empaquetado de macOS **debe** hacerse en un Mac ARM (Apple no permite generar
> `.app`/`.dmg` firmables desde Linux). Para producir ambos artefactos de forma
> automática usa el workflow de CI [`.github/workflows/gui.yml`](../.github/workflows/gui.yml),
> que compila el `.deb` en un runner Ubuntu y el `.dmg` arm64 en un runner `macos-14`.

### Instalar el `.deb`

```bash
sudo apt install ./dist/mfoc-hardnested-gui_0.10.9_amd64.deb
# luego búscalo como "MFOC Hardnested GUI" en el menú, o ejecútalo:
mfoc-hardnested-gui
```

## Estructura

```
gui/
├── main.js            # proceso principal: localiza y lanza el CLI, IPC, streaming
├── preload.js         # puente seguro (contextIsolation) hacia el renderer
├── renderer/          # UI: index.html, styles.css, renderer.js (parseo + progreso)
├── resources/bin/     # binario mfoc-hardnested empaquetado (se copia en el prebuild)
├── scripts/           # copy-binary.js
├── build/             # icono de la app
└── build-app.sh       # compila el CLI y empaqueta para la plataforma actual
```
