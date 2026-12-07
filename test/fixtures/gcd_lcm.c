#include <stdio.h>
int gcd(int a, int b) {
    while (b) { int t = b; b = a % b; a = t; }
    return a;
}
int lcm(int a, int b) { return a / gcd(a, b) * b; }
int main(void) {
    printf("%d\n", gcd(48, 18));
    printf("%d\n", lcm(4, 6));
    printf("%d %d\n", gcd(100, 75), lcm(12, 15));
    int a = 7, b = 13;
    printf("%d %d\n", gcd(a * b, a), lcm(a, b));
    return 0;
}
