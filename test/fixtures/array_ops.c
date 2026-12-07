#include <stdio.h>
void prefix_sum(int *in, int *out, int n) {
    out[0] = in[0];
    for (int i = 1; i < n; i++) out[i] = out[i-1] + in[i];
}
int range_sum(int *prefix, int l, int r) {
    return l == 0 ? prefix[r] : prefix[r] - prefix[l-1];
}
void rotate_arr(int *arr, int n, int k) {
    k = k % n;
    int tmp[64];
    for (int i = 0; i < n; i++) tmp[(i + k) % n] = arr[i];
    for (int i = 0; i < n; i++) arr[i] = tmp[i];
}
int main(void) {
    int a[] = {1, 2, 3, 4, 5, 6, 7};
    int p[7];
    prefix_sum(a, p, 7);
    printf("%d %d\n", range_sum(p, 0, 3), range_sum(p, 2, 5));
    rotate_arr(a, 7, 3);
    for (int i = 0; i < 7; i++) printf("%d ", a[i]);
    printf("\n");
    return 0;
}
