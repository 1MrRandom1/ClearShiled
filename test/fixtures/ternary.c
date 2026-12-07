#include <stdio.h>
int clamp(int v, int lo, int hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}
int max3(int a, int b, int c) {
    return a > b ? (a > c ? a : c) : (b > c ? b : c);
}
int sign(int x) { return x < 0 ? -1 : (x > 0 ? 1 : 0); }

int main(void) {
    printf("%d %d %d\n", clamp(-5, 0, 10), clamp(5, 0, 10), clamp(15, 0, 10));
    printf("%d\n", max3(3, 7, 5));
    printf("%d %d %d\n", sign(-42), sign(0), sign(100));
    return 0;
}
