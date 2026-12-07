#include <stdio.h>
void histogram(int *data, int n, int *buckets, int nb, int lo, int hi) {
    for (int i = 0; i < nb; i++) buckets[i] = 0;
    int range = hi - lo;
    for (int i = 0; i < n; i++) {
        int idx = (data[i] - lo) * nb / range;
        if (idx >= 0 && idx < nb) buckets[idx]++;
    }
}
int main(void) {
    int data[] = {1, 3, 7, 2, 8, 5, 4, 6, 9, 0};
    int buckets[5];
    histogram(data, 10, buckets, 5, 0, 10);
    for (int i = 0; i < 5; i++) printf("%d ", buckets[i]);
    printf("\n");

    int arr[8] = {0};
    for (int i = 0; i < 8; i++) arr[i] = i * i;
    int sum = 0;
    for (int i = 0; i < 8; i++) sum += arr[i];
    printf("%d\n", sum);
    return 0;
}
