#include <stdio.h>
static const int PRIMES[] = {2, 3, 5, 7, 11, 13, 17, 19, 23, 29};
static const int N_PRIMES = 10;

int is_prime(int n) {
    for (int i = 0; i < N_PRIMES; i++)
        if (PRIMES[i] == n) return 1;
    for (int i = 2; i * i <= n; i++)
        if (n % i == 0) return 0;
    return n > 1;
}
int prime_sum(int limit) {
    int s = 0;
    for (int i = 0; i < N_PRIMES && PRIMES[i] <= limit; i++)
        s += PRIMES[i];
    return s;
}
int main(void) {
    printf("%d %d %d\n", is_prime(7), is_prime(10), is_prime(29));
    printf("%d\n", prime_sum(15));
    return 0;
}
