#include <stdio.h>
int add(int a, int b) { return a + b; }
int mul(int a, int b) { return a * b; }
int max(int a, int b) { return a > b ? a : b; }
int min(int a, int b) { return a < b ? a : b; }
int clamp(int v, int lo, int hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}
int main(void) {
    printf("%d\n", add(3, 4));
    printf("%d\n", mul(3, 4));
    printf("%d\n", max(10, 7));
    printf("%d\n", min(10, 7));
    printf("%d\n", clamp(5, 1, 10));
    printf("%d\n", clamp(-5, 1, 10));
    printf("%d\n", clamp(15, 1, 10));
    return 0;
}
