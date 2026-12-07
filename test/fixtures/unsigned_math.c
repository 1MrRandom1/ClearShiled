#include <stdio.h>
#include <stdint.h>
uint32_t fnv1a(const unsigned char *data, int len) {
    uint32_t h = 2166136261u;
    for (int i = 0; i < len; i++) h = (h ^ data[i]) * 16777619u;
    return h;
}
uint32_t rotate_left(uint32_t x, int n) {
    return (x << n) | (x >> (32 - n));
}
int main(void) {
    unsigned char msg[] = "hello";
    printf("%u\n", fnv1a(msg, 5));
    printf("%u\n", rotate_left(1u, 1));
    printf("%u\n", rotate_left(0x80000000u, 1));
    uint32_t x = 0xDEADBEEFu;
    printf("%u\n", (x >> 16) ^ (x & 0xFFFFu));
    return 0;
}
