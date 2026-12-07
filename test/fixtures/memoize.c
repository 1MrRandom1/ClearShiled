#include <stdio.h>
#include <string.h>
#define MAXN 50
static long long cache[MAXN + 1];
static int cached[MAXN + 1];

long long fib_memo(int n) {
    if (n <= 1) return n;
    if (cached[n]) return cache[n];
    cached[n] = 1;
    cache[n] = fib_memo(n - 1) + fib_memo(n - 2);
    return cache[n];
}
int main(void) {
    memset(cached, 0, sizeof(cached));
    printf("%lld\n", fib_memo(10));
    printf("%lld\n", fib_memo(30));
    printf("%lld\n", fib_memo(40));
    return 0;
}
