#include <stdio.h>
#include <limits.h>

/* Exercises MBA identities at boundary values: INT_MAX, INT_MIN, -1, 0 */
int add_check(int a, int b) { return a + b; }
int sub_check(int a, int b) { return a - b; }
int and_check(int a, int b) { return a & b; }
int or_check (int a, int b) { return a | b; }
int xor_check(int a, int b) { return a ^ b; }

int main(void) {
    printf("%d\n", add_check(0, 0));
    printf("%d\n", add_check(-1, 1));
    printf("%d\n", add_check(100, -100));
    printf("%d\n", sub_check(INT_MAX, INT_MAX));
    printf("%d\n", sub_check(0, INT_MIN + 1));
    printf("%d\n", and_check(-1, 0));
    printf("%d\n", or_check(0, -1));
    printf("%d\n", xor_check(-1, -1));
    printf("%d\n", xor_check(INT_MAX, INT_MAX));
    printf("%d\n", add_check(INT_MAX, 0));
    return 0;
}
