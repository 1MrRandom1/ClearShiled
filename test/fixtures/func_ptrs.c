#include <stdio.h>
int add(int a, int b) { return a + b; }
int mul(int a, int b) { return a * b; }
int apply(int (*fn)(int, int), int x, int y) { return fn(x, y); }
int main(void) {
    printf("%d %d\n", apply(add, 3, 4), apply(mul, 3, 4));
    int (*ops[2])(int, int) = { add, mul };
    printf("%d %d\n", ops[0](10, 5), ops[1](10, 5));
    return 0;
}
