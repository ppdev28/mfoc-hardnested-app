/* Standalone CPU baseline for the hardnested brute-force core.
 * Reuses the project's built-in benchmark data (bf_bench_data.h) so it needs
 * no card. Prints this machine's brute-force rate (keys/s): the number the
 * CUDA port must beat. Same core the real attack uses -> correctness oracle.
 */
#include <stdio.h>
#include <stdint.h>
#include <stdbool.h>
#include <math.h>
#include "../src/mfoc.h"

/* Globals/helpers referenced by the brute-force object but NOT exercised in the
 * silent benchmark path (no card). Stubbed so we link without the NFC/attack
 * objects; num_to_bytes is implemented for correctness just in case. */
mftag t;
mfreader r;
void num_to_bytes(uint64_t n, uint32_t len, uint8_t *dest) { while (len--) { dest[len] = (uint8_t)(n & 0xff); n >>= 8; } }
uint8_t block_to_sector(uint8_t block) { return block < 128 ? block / 4 : 32 + (block - 128) / 16; }
void hardnested_print_progress(uint32_t nonces, char *activity, float bf, uint64_t mindiff, uint8_t kb, uint8_t kt, bool nl) { (void)nonces;(void)activity;(void)bf;(void)mindiff;(void)kb;(void)kt;(void)nl; }

extern float brute_force_benchmark(void);

int main(void) {
    printf("Midiendo fuerza bruta (CPU, nucleo de mfoc-hardnested)...\n");
    float rate = brute_force_benchmark();
    printf("CPU: %.0f claves/s  =  %.1f millones/s  (2^%.1f)\n",
           rate, rate / 1e6, log(rate) / log(2.0));
    return 0;
}
