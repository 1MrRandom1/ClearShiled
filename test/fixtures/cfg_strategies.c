#include <stdio.h>

/* Functions specifically for exercising each CFG strategy */

/* Linear flow — exercises strategy A/B/C with simple state */
int linear(int x) {
    int r = x * 2;
    r += 10;
    r -= 5;
    return r;
}

/* Branch-heavy — exercises conditional transitions */
int branches(int n) {
    if (n < 0) return -1;
    if (n == 0) return 0;
    if (n > 100) return 100;
    return n;
}

/* Loop — exercises continue/break state transitions */
int loop_sum(int n) {
    int s = 0;
    for (int i = 0; i < n; i++) {
        if (i % 2 == 0) continue;
        s += i;
    }
    return s;
}

int main(void) {
    printf("%d\n", linear(5));
    printf("%d\n", linear(0));
    printf("%d\n", branches(-5));
    printf("%d\n", branches(0));
    printf("%d\n", branches(50));
    printf("%d\n", branches(200));
    printf("%d\n", loop_sum(10));
    printf("%d\n", loop_sum(0));
    return 0;
}
