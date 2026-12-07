#include <stdio.h>
long long fib_iter(int n) {
    if (n <= 1) return n;
    long long a = 0, b = 1;
    for (int i = 2; i <= n; i++) {
        long long c = a + b;
        a = b;
        b = c;
    }
    return b;
}
long long fib_rec(int n) {
    if (n <= 1) return n;
    return fib_rec(n - 1) + fib_rec(n - 2);
}
int main(void) {
    for (int i = 0; i <= 10; i++) printf("%lld ", fib_iter(i));
    printf("\n");
    printf("%lld %lld\n", fib_rec(10), fib_iter(20));
    return 0;
}
