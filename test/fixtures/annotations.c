#include <stdio.h>

// @cs:none
int debug_print(int x) {
    printf("debug: %d\n", x);
    return x;
}

// @cs:critical
int critical_add(int a, int b) {
    return a + b;
}

int standard_fn(int x) {
    return x * 2 + 1;
}

int main(void) {
    int r = critical_add(3, 4);
    r = standard_fn(r);
    debug_print(r);
    printf("result: %d\n", r);
    return 0;
}
