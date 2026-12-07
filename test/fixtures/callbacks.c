#include <stdio.h>
#include <stdlib.h>
int cmp_asc(const void *a, const void *b) {
    return *(int *)a - *(int *)b;
}
int cmp_desc(const void *a, const void *b) {
    return *(int *)b - *(int *)a;
}
int sum_filtered(int *arr, int n, int (*pred)(int)) {
    int s = 0;
    for (int i = 0; i < n; i++) if (pred(arr[i])) s += arr[i];
    return s;
}
int is_even(int x) { return x % 2 == 0; }
int is_pos(int x) { return x > 0; }
int main(void) {
    int a[] = {5, 3, 1, 4, 2};
    qsort(a, 5, sizeof(int), cmp_asc);
    for (int i = 0; i < 5; i++) printf("%d ", a[i]);
    printf("\n");
    int b[] = {-3, 7, -1, 4, 2, -5, 6};
    printf("%d\n", sum_filtered(b, 7, is_pos));
    printf("%d\n", sum_filtered(b, 7, is_even));
    return 0;
}
