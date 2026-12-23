# Prototipo de aceleración GPU del brute-force de hardnested.
#
#   make bench-cpu    -> baseline en CPU (reusa el núcleo ya compilado del repo)
#   make bench-cuda   -> versión CUDA (requiere nvcc y driver OK; ver README.md)
#
# El baseline NO necesita GPU ni toolkit: mide claves/s del mismo núcleo que usa
# el ataque real, con los datos de prueba incluidos (bf_bench_data.h).

ROOT := ..
SRC  := $(ROOT)/src
HN   := $(SRC)/hardnested

# Objetos del core ya compilados por autotools (cada core SIMD con sus flags).
CPU_OBJS := $(wildcard \
  $(HN)/hardnested_bruteforce.o $(HN)/hardnested_cpu_dispatch.o \
  $(HN)/hardnested_bf_core_*.o  $(HN)/hardnested_bitarray_core_*.o) \
  $(SRC)/crapto1.o $(SRC)/crypto1.o $(SRC)/parity.o \
  $(SRC)/util.o $(SRC)/util_posix.o $(SRC)/ui.o

CC      ?= gcc
CFLAGS  ?= -O2 -Wall
NVCC    ?= nvcc
# GTX 10xx y GTX 1050 Mobile = Pascal, compute capability 6.1.
CUDA_ARCH ?= sm_61
NVCCFLAGS ?= -O3 -arch=$(CUDA_ARCH)

.PHONY: bench-cpu bench-cuda clean check-objs

bench-cpu: bench_cpu
	./bench_cpu

bench_cpu: bench_cpu.c check-objs
	$(CC) $(CFLAGS) -o $@ bench_cpu.c $(CPU_OBJS) -lpthread -lm

check-objs:
	@if [ -z "$(strip $(CPU_OBJS))" ]; then \
	  echo "Faltan los objetos del core. Compílalo primero:"; \
	  echo "  (cd $(ROOT) && autoreconf -vis && ./configure && make)"; \
	  exit 1; \
	fi

# --- CUDA (se construye en la GPU, tras reinicio para alinear el driver) ---
bench-cuda: bench_cuda
	./bench_cuda

bench_cuda: hardnested_cuda.cu
	$(NVCC) $(NVCCFLAGS) -o $@ hardnested_cuda.cu

clean:
	rm -f bench_cpu bench_cuda
