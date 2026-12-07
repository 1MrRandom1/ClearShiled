#include <stdio.h>
int popcount(unsigned x) {
    int c = 0;
    while (x) { c += x & 1; x >>= 1; }
    return c;
}
unsigned reverse_bits(unsigned x) {
    unsigned r = 0;
    for (int i = 0; i < 32; i++) { r = (r << 1) | (x & 1); x >>= 1; }
    return r;
}
int highest_bit(unsigned x) {
    int p = -1;
    while (x) { p++; x >>= 1; }
    return p;
}
int main(void) {
    printf("%d %d %d\n", popcount(0), popcount(0xFF), popcount(0xAAAAAAAAU));
    printf("%d\n", highest_bit(1024));
    unsigned r = reverse_bits(1u);
    printf("%d\n", popcount(r));
    return 0;
}
