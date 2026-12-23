# Aceleración GPU (CUDA) del brute-force de hardnested

Prototipo para portar la fase de **fuerza bruta** del ataque hardnested a GPU
Nvidia (CUDA) y medir si acelera frente al núcleo CPU actual (SSE2/AVX/AVX2).

## Qué acelera la GPU (y qué no)

El ataque hardnested tiene 3 fases:

1. **Recoger nonces** de la tarjeta por NFC → limitado por el lector. GPU: no ayuda.
2. **Filtrado** (sum property + bitflip tables) → reduce el espacio de claves. Poco
   amigable a GPU (trabajo de tablas en memoria).
3. **Fuerza bruta** del espacio residual (motor bit-sliced de aczid,
   `src/hardnested/hardnested_bf_core_*.c`) → **esto es lo que portamos a GPU**.

Cada "slice" bit-sliced prueba 64 claves a la vez con operaciones sobre enteros de
64 bits. En GPU, cada hilo procesa un grupo de slices con `uint64_t` planos (sin
intrínsecos SIMD): mapea de forma natural a miles de hilos. Precedente real: la
versión OpenCL `crypto1_bs` del propio aczid.

### Expectativa realista
Hardnested está *diseñado* para que, tras el filtrado, la fuerza bruta sea pequeña.
En esta máquina el baseline CPU ya es **~1,6 mil millones de claves/s** (AVX2, todos
los núcleos). Una **GTX 1050 (Pascal, 640 cores)** es modesta: la ganancia esperable
es de un **pequeño múltiplo**, no un "x50". La GPU brilla en el peor caso (tarjetas
duras, tolerancia/sondeos altos). Por eso medimos un prototipo **antes** de integrar.

## Baseline CPU (ya medido en esta máquina)

```
$ make bench-cpu
CPU: ~1 636 000 000 claves/s  =  ~1636 millones/s  (2^30.6)
```

Reusa el **mismo núcleo y los mismos datos de prueba** (`src/bf_bench_data.h`) que el
ataque real, así que sirve de **oráculo de corrección** y de medida homogénea para
comparar con la GPU. No necesita tarjeta, GPU ni toolkit.

## Resultados del prototipo (medidos en esta máquina)

GPU **GTX 1050 Mobile** (640 cores, CC 6.1) vs CPU **i5-8300H** (8 hilos, AVX2):

| Motor | Throughput | Notas |
|-------|-----------|-------|
| CPU (núcleo del repo, AVX2, 8 hilos) | **~1636 M claves/s** (2^30.6) | caché + early-abort |
| GPU CUDA (este prototipo, sin optimizar) | **~276 M claves/s** (2^28.0) | 564k hilos, sm_61 |

- **Corrección: validada bit a bit.** El checksum del keystream coincide entre CPU y
  GPU (`e92a03a45fd7320d`), así que el port del Crypto-1 bit-sliced es correcto.
- **En esta GPU el prototipo va ~6× más lento que la CPU.** Causa principal: cada hilo
  mantiene una ventana de estado de 576 B (`u64 S[72]`) con indexado dinámico → se
  derrama a *local memory* (DRAM), que mata el rendimiento en Pascal. Además no usa
  la caché `common_bits` ni memoria compartida, y la GTX 1050 Mobile es modesta.

### Conclusión honesta
Para este workload (ya muy optimizado en CPU con AVX2 + 8 hilos), **una GTX 1050
Mobile no compensa**. El port es correcto y escalaría con una GPU grande (RTX 30xx/40xx,
~6–15× más cores y mejor memoria), donde probablemente superaría a la CPU. Optimizaciones
posibles (estado en registros en vez de local memory, caché `common_bits`, tablas en
shared memory) podrían dar 2–4× → ~0,5–1,1 G/s, pero quedarían rozando o por debajo del
baseline CPU en **esta** tarjeta. Por eso medimos un prototipo antes de integrar: aquí,
el CPU sigue siendo la mejor herramienta.

## Estado y próximos pasos

| Pieza | Estado |
|-------|--------|
| Harness + baseline CPU (`bench_cpu.c`, `Makefile`) | ✅ funciona aquí |
| Kernel CUDA (`hardnested_cuda.cu`) | ⏳ pendiente (ver bloqueos) |
| Validación GPU vs CPU (bit a bit) | ⏳ tras tener nvcc + driver OK |
| Integración en mfoc con flag `--gpu` + fallback CPU | ⏳ si el prototipo compensa |

### Bloqueos (los resuelve el usuario; NO los toco yo)

1. **Desajuste de driver.** El módulo del kernel es `580.178.04` pero la librería de
   usuario es `libcuda.so.580.196.07`. CUDA **no ejecutará** hasta un **reinicio**
   (cargará el módulo 580.196, que ya coincide). *No reinicio ni toco drivers.*
2. **Toolkit CUDA ausente** (`nvcc`). Y el disco está **al 97%** (~6 GB libres), así
   que **no instalo** el toolkit por mi cuenta para no llenarlo. Opciones, a tu
   elección: liberar espacio y `apt install nvidia-cuda-toolkit`, o autorizarme a
   instalar un `nvcc` mínimo local al usuario (sin sudo, sin tocar el sistema).

> **Regla de seguridad de este trabajo:** nada de reinstalar/actualizar paquetes
> Nvidia, `modprobe`/recargar módulos, reiniciar ni `sudo` sobre el sistema gráfico.
> Todo lo del prototipo es local y reversible (borrar `gpu/`).

## Construir / medir

```bash
# Baseline CPU (ahora mismo, sin GPU):
cd gpu && make bench-cpu

# Versión CUDA (tras reinicio para alinear el driver + tener nvcc):
cd gpu && make bench-cuda          # usa -arch=sm_61 (Pascal) por defecto
```
