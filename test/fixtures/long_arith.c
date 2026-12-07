#include <stdio.h>
#include <stdint.h>
uint64_t gcd64(uint64_t a, uint64_t b) {
    while (b) { uint64_t t = b; b = a % b; a = t; }
    return a;
}
uint64_t pow_mod(uint64_t base, uint64_t exp, uint64_t mod) {
    uint64_t result = 1;
    base %= mod;
    while (exp > 0) {
        if (exp & 1) result = result * base % mod;
        exp >>= 1;
        base = base * base % mod;
    }
    return result;
}
int main(void) {
    printf("%llu\n", (unsigned long long)gcd64(1234567890ULL, 9876543210ULL));
    printf("%llu\n", (unsigned long long)pow_mod(2ULL, 32ULL, 1000000007ULL));
    printf("%llu\n", (unsigned long long)(0xDEADBEEFCAFEBABEULL & 0xFFFFFFFF00000000ULL) >> 32);
    return 0;
}
