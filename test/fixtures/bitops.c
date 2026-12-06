#include <stdio.h>
unsigned rotate_left(unsigned x, int n) {
    return (x << n) | (x >> (32 - n));
}
int popcount(unsigned x) {
    int c = 0;
    while (x) { c += x & 1; x >>= 1; }
    return c;
}
int main(void) {
    unsigned v = 0x12345678U;
    printf("%u\n", rotate_left(v, 4));
    printf("%d\n", popcount(v));
    printf("%d\n", (int)(v & 0xFF));
    printf("%d\n", (int)((v >> 8) & 0xFF));
    return 0;
}
