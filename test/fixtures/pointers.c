#include <stdio.h>
void array_sum(int *arr, int n, int *out) {
    *out = 0;
    for (int i = 0; i < n; i++) *out += arr[i];
}
int main(void) {
    int data[5] = {10, 20, 30, 40, 50};
    int sum;
    array_sum(data, 5, &sum);
    printf("%d\n", sum);
    printf("%d %d\n", data[0], data[4]);
    int *p = data;
    printf("%d\n", *(p + 2));
    return 0;
}
