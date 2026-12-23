// -----------------------------------------------------------------------------
#include <cmath>
// Prototipo CUDA del brute-force bit-sliced de hardnested (Crypto-1).
//
// Porta el núcleo NOSIMD (aczid bit-sliced) a GPU: cada hilo prueba UN estado
// impar contra un bloque de 64 estados pares (bitsliced en un uint64), recorre
// los nonces y acumula el vector de resultados. Es la versión "limpia" (sin la
// caché common_bits de la CPU) para asegurar corrección primero; optimizamos
// después si compensa.
//
// Validación: calcula dos checksums (XOR de todos los `results` y de todo el
// keystream generado) en GPU y en una referencia CPU idéntica. Si coinciden
// bit a bit, el port es correcto. Luego mide claves/s en la GPU.
//
// Datos: los mismos del repo (src/bf_bench_data.h), sin tarjeta.
// -----------------------------------------------------------------------------
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <cstdlib>
#include <cuda_runtime.h>
#include "../src/bf_bench_data.h"

#define STATE_SIZE    48
#define KEYSTREAM_SIZE 24
#define MAX_BITSLICES 64
#define TEST_BENCH_SIZE 6000

typedef unsigned long long u64;

// filter functions (f20) — idénticas al núcleo C
#define f20a(a,b,c,d) (((a|b)^(a&d))^(c&((a^b)|d)))
#define f20b(a,b,c,d) (((a&b)|c)^((a^b)&(c|d)))
#define f20c(a,b,c,d,e) ((a|((b|e)&(d^e)))^((a^(b&d))&((c^d)|(b&e))))

#define CUDA_OK(call) do { cudaError_t _e=(call); if(_e!=cudaSuccess){ \
    fprintf(stderr,"CUDA error %s:%d: %s\n",__FILE__,__LINE__,cudaGetErrorString(_e)); exit(1);} } while(0)

__host__ __device__ static inline u64 rev32(u64 w){
    return (((w)&0xff)<<24)|((((w)>>8)&0xff)<<16)|((((w)>>16)&0xff)<<8)|(((w)>>24)&0xff);
}
__host__ __device__ static inline int get_bit(int n, u64 word){ return (int)((word>>n)&1); }
__host__ __device__ static inline int evenparity32(uint32_t x){
#ifdef __CUDA_ARCH__
    return __popc(x)&1;
#else
    return __builtin_parity(x);
#endif
}

// -----------------------------------------------------------------------------
// Núcleo compartido host/device: prueba un estado impar contra un bloque de 64
// estados pares (ya bitsliced en even_bs[24] + even_feedback), recorre nonces.
// Devuelve el vector de 64 resultados; acumula en *ksum un fingerprint del
// keystream para validar corrección. Mirror directo del bucle NOSIMD (limpio).
// -----------------------------------------------------------------------------
__host__ __device__ static u64 run_block(
        uint32_t odd_state,
        const u64 *even_bs,      // 24 palabras
        u64 even_feedback,
        uint32_t nonces_to_bf,
        const uint8_t *enc_nonce_bit,   // [nonce*KEYSTREAM_SIZE + ks_idx] -> 0/1
        const uint8_t *enc_par_bit,     // [nonce*4 + idx] -> 0/1
        u64 *ksum)
{
    const u64 ONES = ~0ULL, ZEROS = 0ULL;
    u64 S[KEYSTREAM_SIZE + STATE_SIZE];   // sliding window (72 palabras)
    const int base = KEYSTREAM_SIZE;       // state_p == &S[base]

    // odd feedback (constante en las 64 lanes)
    u64 odd_fb = evenparity32(odd_state & 0x29ce5c) ? ONES : ZEROS;

    // estado inicial: bits impares (constantes) + bits pares (bitsliced)
    uint32_t o = odd_state;
    for (int idx = 0; idx < STATE_SIZE; o >>= 1, idx += 2)
        S[base + idx] = (o & 1) ? ONES : ZEROS;
    for (int idx = 1; idx < STATE_SIZE; idx += 2)
        S[base + idx] = even_bs[idx / 2];

    // keystream y feedback iniciales (fbb[0], ksb[0])
    u64 fb0 = odd_fb ^ even_feedback;
    #define SB(k) S[base + (47 - (k))]
    u64 ks0 = f20c(
        f20a(SB(9),SB(11),SB(13),SB(15)),
        f20b(SB(17),SB(19),SB(21),SB(23)),
        f20b(SB(25),SB(27),SB(29),SB(31)),
        f20a(SB(33),SB(35),SB(37),SB(39)),
        f20b(SB(41),SB(43),SB(45),SB(47)));
    #undef SB

    u64 results = ONES;
    u64 local_ksum = 0;

    for (uint32_t test = 0; test < nonces_to_bf; ++test) {
        int sp = base;                 // reset state_p
        u64 fb_bits = fb0, ks_bits = ks0, parity = 0;
        int parity_idx = 1;
        const uint8_t *enc_n = enc_nonce_bit + test * KEYSTREAM_SIZE;
        const uint8_t *enc_p = enc_par_bit + test * 4;

        for (int ks_idx = KEYSTREAM_SIZE - 1; ks_idx >= 0; --ks_idx) {
            u64 enc = enc_n[ks_idx] ? ONES : ZEROS;
            u64 dec = enc ^ ks_bits;
            parity ^= dec;
            sp--;
            S[sp] = fb_bits ^ dec;
            #define SP(k) S[sp + (47 - (k))]
            u64 a1 = f20a(SP(9),SP(11),SP(13),SP(15));
            u64 b1 = f20b(SP(17),SP(19),SP(21),SP(23));
            u64 b2 = f20b(SP(25),SP(27),SP(29),SP(31));
            u64 a2 = f20a(SP(33),SP(35),SP(37),SP(39));
            u64 b3 = f20b(SP(41),SP(43),SP(45),SP(47));
            ks_bits = f20c(a1,b1,b2,a2,b3);
            local_ksum ^= ks_bits;

            if ((ks_idx & 0x07) == 0) {
                u64 enc_parity = enc_p[parity_idx++] ? ONES : ZEROS;
                u64 dec_parity = enc_parity ^ ks_bits;
                results &= ~parity ^ dec_parity;
                if (results == 0) goto done;   // early abort (igual que NOSIMD)
                parity = 0;
            }
            if (ks_idx != 0) {
                fb_bits = SP(0)^SP(5)^SP(9)^SP(10)^SP(12)^SP(14)^SP(15)^SP(17)^SP(19)^
                          SP(24)^SP(25)^SP(27)^SP(29)^SP(35)^SP(39)^SP(41)^SP(42)^SP(43);
            }
            #undef SP
        }
    }
done:
    *ksum ^= local_ksum;
    return results;
}

// -----------------------------------------------------------------------------
// Kernel: un hilo por (odd_idx, block_idx)
// -----------------------------------------------------------------------------
__global__ void brute_kernel(
        const uint32_t *odd_states, uint32_t num_odd,
        const u64 *even_bs_all, const u64 *even_fb_all, uint32_t num_blocks,
        uint32_t nonces_to_bf,
        const uint8_t *enc_nonce_bit, const uint8_t *enc_par_bit,
        u64 *g_results_xor, u64 *g_ksum, int validate)
{
    uint64_t tid = (uint64_t)blockIdx.x * blockDim.x + threadIdx.x;
    uint64_t total = (uint64_t)num_odd * num_blocks;
    if (tid >= total) return;
    uint32_t odd_idx = tid / num_blocks;
    uint32_t blk     = tid % num_blocks;

    u64 ksum = 0;
    u64 res = run_block(odd_states[odd_idx], even_bs_all + (size_t)blk*24,
                        even_fb_all[blk], nonces_to_bf, enc_nonce_bit, enc_par_bit, &ksum);
    if (validate) {
        atomicXor(g_results_xor, res);
        atomicXor(g_ksum, ksum);
    }
}

// -----------------------------------------------------------------------------
// Carga de datos (mismo formato que read_bench_data del repo)
// -----------------------------------------------------------------------------
static size_t pos = 0;
static void rd(void *buf, size_t len){ memcpy(buf, &bf_bench_data_bin[pos], len); pos += len; }

int main(int argc, char **argv) {
    uint32_t nonces_to_bf = 0;
    static uint32_t bf_nonce[256];
    static uint8_t  bf_par[256];
    uint32_t *even = (uint32_t*)malloc((TEST_BENCH_SIZE+1)*sizeof(uint32_t));
    uint32_t *odd  = (uint32_t*)malloc((TEST_BENCH_SIZE+1)*sizeof(uint32_t));

    rd(&nonces_to_bf, sizeof(uint32_t));
    for (uint32_t i=0;i<nonces_to_bf && i<256;i++){ rd(&bf_nonce[i],4); rd(&bf_par[i],1); }
    uint32_t num_states=0; rd(&num_states,4);
    uint32_t states_read=0;
    for (states_read=0; states_read<(num_states<TEST_BENCH_SIZE?num_states:TEST_BENCH_SIZE); states_read++) rd(&even[states_read],4);
    for (uint32_t i=states_read;i<TEST_BENCH_SIZE;i++) even[i]=even[i-states_read];
    for (uint32_t i=states_read;i<num_states;i++){ uint32_t t; rd(&t,4); }
    for (states_read=0; states_read<(num_states<TEST_BENCH_SIZE?num_states:TEST_BENCH_SIZE); states_read++) rd(&odd[states_read],4);
    for (uint32_t i=states_read;i<TEST_BENCH_SIZE;i++) odd[i]=odd[i-states_read];
    uint32_t num_even = TEST_BENCH_SIZE, num_odd = TEST_BENCH_SIZE;

    printf("nonces=%u  estados pares=%u impares=%u\n", nonces_to_bf, num_even, num_odd);

    // enc nonce/parity bits (constantes en todas las lanes)
    uint8_t *enc_nonce_bit = (uint8_t*)malloc(nonces_to_bf*KEYSTREAM_SIZE);
    uint8_t *enc_par_bit   = (uint8_t*)malloc(nonces_to_bf*4);
    for (uint32_t i=0;i<nonces_to_bf;i++){
        for (int b=0;b<KEYSTREAM_SIZE;b++)
            enc_nonce_bit[i*KEYSTREAM_SIZE+b] = get_bit(KEYSTREAM_SIZE-1-b, rev32((u64)bf_nonce[i]<<8));
        for (int b=0;b<4;b++)
            enc_par_bit[i*4+b] = get_bit(4-1-b, bf_par[i]);
    }

    // bitslice even states en bloques de 64
    uint32_t num_blocks = (num_even + MAX_BITSLICES - 1)/MAX_BITSLICES;
    u64 *even_bs = (u64*)calloc((size_t)num_blocks*24, sizeof(u64));
    u64 *even_fb = (u64*)calloc(num_blocks, sizeof(u64));
    for (uint32_t blk=0; blk<num_blocks; blk++){
        u64 *bs = even_bs + (size_t)blk*24;
        uint32_t start = blk*MAX_BITSLICES;
        uint32_t real = (num_even-start < MAX_BITSLICES)? (num_even-start): MAX_BITSLICES;
        for (uint32_t s=0;s<MAX_BITSLICES;s++){
            uint32_t e = (s<real)? even[start+s] : even[num_even-1]; // padding con el último
            for (int bit=0; bit<24; bit++, e>>=1) if (e&1) bs[bit] |= (1ULL<<s);
        }
        even_fb[blk] = bs[23]^bs[18]^bs[17]^bs[16]^bs[11]^bs[2];
    }

    // --------- Referencia CPU (idéntico run_block, serie) ---------
    u64 cpu_res_xor=0, cpu_ksum=0;
    for (uint32_t oi=0; oi<num_odd; oi++){
        for (uint32_t blk=0; blk<num_blocks; blk++){
            u64 ksum=0;
            u64 r = run_block(odd[oi], even_bs+(size_t)blk*24, even_fb[blk],
                              nonces_to_bf, enc_nonce_bit, enc_par_bit, &ksum);
            cpu_res_xor ^= r; cpu_ksum ^= ksum;
        }
    }

    // --------- GPU ---------
    uint32_t *d_odd; u64 *d_even_bs,*d_even_fb,*d_res,*d_ksum; uint8_t *d_enc_n,*d_enc_p;
    CUDA_OK(cudaMalloc(&d_odd, num_odd*sizeof(uint32_t)));
    CUDA_OK(cudaMalloc(&d_even_bs, (size_t)num_blocks*24*sizeof(u64)));
    CUDA_OK(cudaMalloc(&d_even_fb, num_blocks*sizeof(u64)));
    CUDA_OK(cudaMalloc(&d_enc_n, nonces_to_bf*KEYSTREAM_SIZE));
    CUDA_OK(cudaMalloc(&d_enc_p, nonces_to_bf*4));
    CUDA_OK(cudaMalloc(&d_res, sizeof(u64)));
    CUDA_OK(cudaMalloc(&d_ksum, sizeof(u64)));
    CUDA_OK(cudaMemcpy(d_odd, odd, num_odd*sizeof(uint32_t), cudaMemcpyHostToDevice));
    CUDA_OK(cudaMemcpy(d_even_bs, even_bs, (size_t)num_blocks*24*sizeof(u64), cudaMemcpyHostToDevice));
    CUDA_OK(cudaMemcpy(d_even_fb, even_fb, num_blocks*sizeof(u64), cudaMemcpyHostToDevice));
    CUDA_OK(cudaMemcpy(d_enc_n, enc_nonce_bit, nonces_to_bf*KEYSTREAM_SIZE, cudaMemcpyHostToDevice));
    CUDA_OK(cudaMemcpy(d_enc_p, enc_par_bit, nonces_to_bf*4, cudaMemcpyHostToDevice));

    uint64_t total = (uint64_t)num_odd*num_blocks;
    int threads = 128;
    uint64_t blocks = (total + threads - 1)/threads;

    // 1) pase de validación (acumula checksums)
    CUDA_OK(cudaMemset(d_res,0,sizeof(u64)));
    CUDA_OK(cudaMemset(d_ksum,0,sizeof(u64)));
    brute_kernel<<<blocks,threads>>>(d_odd,num_odd,d_even_bs,d_even_fb,num_blocks,
                                     nonces_to_bf,d_enc_n,d_enc_p,d_res,d_ksum,1);
    CUDA_OK(cudaDeviceSynchronize());
    u64 gpu_res_xor=0, gpu_ksum=0;
    CUDA_OK(cudaMemcpy(&gpu_res_xor,d_res,sizeof(u64),cudaMemcpyDeviceToHost));
    CUDA_OK(cudaMemcpy(&gpu_ksum,d_ksum,sizeof(u64),cudaMemcpyDeviceToHost));

    printf("\n== Validación (CPU vs GPU) ==\n");
    printf("  results XOR  CPU=%016llx  GPU=%016llx  %s\n", cpu_res_xor, gpu_res_xor, cpu_res_xor==gpu_res_xor?"OK":"MISMATCH");
    printf("  keystream    CPU=%016llx  GPU=%016llx  %s\n", cpu_ksum, gpu_ksum, cpu_ksum==gpu_ksum?"OK":"MISMATCH");
    int ok = (cpu_res_xor==gpu_res_xor)&&(cpu_ksum==gpu_ksum);

    // 2) benchmark (sin acumular; varias pasadas)
    const int REPS = 5;
    cudaEvent_t t0,t1; cudaEventCreate(&t0); cudaEventCreate(&t1);
    cudaEventRecord(t0);
    for (int r=0;r<REPS;r++)
        brute_kernel<<<blocks,threads>>>(d_odd,num_odd,d_even_bs,d_even_fb,num_blocks,
                                         nonces_to_bf,d_enc_n,d_enc_p,d_res,d_ksum,0);
    cudaEventRecord(t1); CUDA_OK(cudaEventSynchronize(t1));
    float ms=0; cudaEventElapsedTime(&ms,t0,t1);
    double keys = (double)num_odd*num_even*REPS;
    double rate = keys/(ms/1000.0);
    printf("\n== Benchmark GPU (GTX 1050, prototipo sin optimizar) ==\n");
    printf("  %llu hilos, %d reps, %.1f ms -> %.0f claves/s = %.1f millones/s (2^%.1f)\n",
           (unsigned long long)total, REPS, ms, rate, rate/1e6, log2(rate));

    printf("\n%s\n", ok? "VALIDACION OK: el port GPU coincide bit a bit con la referencia CPU."
                        : "ATENCION: checksums distintos, revisar el port.");
    return ok?0:2;
}
