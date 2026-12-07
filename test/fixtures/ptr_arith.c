#include <stdio.h>
int dot(int *a, int *b, int n) {
    int s = 0;
    for (int i = 0; i < n; i++) s += a[i] * b[i];
    return s;
}
void scale(int *arr, int n, int factor) {
    int *p = arr, *end = arr + n;
    while (p < end) *p++ *= factor;
}
int find_max(int *arr, int n) {
    int m = arr[0];
    for (int *p = arr + 1; p < arr + n; p++)
        if (*p > m) m = *p;
    return m;
}
int main(void) {
    int a[] = {1, 2, 3, 4, 5};
    int b[] = {5, 4, 3, 2, 1};
    printf("%d\n", dot(a, b, 5));
    scale(a, 5, 2);
    printf("%d %d\n", a[0], a[4]);
    int c[] = {3, 7, 1, 9, 4, 6};
    printf("%d\n", find_max(c, 6));
    return 0;
}
