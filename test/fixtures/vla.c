#include <stdio.h>
#include <stdlib.h>

// Function with a variable-length array — CFG must skip it.
int sum_vla(int n) {
    int arr[n];
    for (int i = 0; i < n; i++) arr[i] = i + 1;
    int s = 0;
    for (int i = 0; i < n; i++) s += arr[i];
    return s;
}

// Normal function alongside — CFG should still flatten this one.
int factorial(int n) {
    if (n <= 1) return 1;
    return n * factorial(n - 1);
}

int main(void) {
    printf("sum(5)=%d\n", sum_vla(5));
    printf("sum(10)=%d\n", sum_vla(10));
    printf("fact(6)=%d\n", factorial(6));
    return 0;
}
