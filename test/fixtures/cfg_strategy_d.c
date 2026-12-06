#include <stdio.h>

int compute(int x) {
    int r = 0;
    if (x > 10) {
        r = x * 2;
    } else if (x > 5) {
        r = x + 10;
    } else {
        r = x;
    }
    return r;
}

int loop_sum(int n) {
    int s = 0;
    int i;
    for (i = 1; i <= n; i++) {
        s += i;
    }
    return s;
}

int main(void) {
    printf("%d\n", compute(15));
    printf("%d\n", compute(7));
    printf("%d\n", compute(3));
    printf("%d\n", loop_sum(5));
    return 0;
}
