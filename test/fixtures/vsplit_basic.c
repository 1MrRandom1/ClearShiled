#include <stdio.h>

// Simple int declarations — vsplit must split these into XOR pairs.
int compute(void) {
    int x = 42;
    int y = 100;
    int z = x + y;
    return z;
}

int main(void) {
    printf("result=%d\n", compute());
    int a = 7;
    int b = 13;
    printf("sum=%d\n", a + b);
    return 0;
}
