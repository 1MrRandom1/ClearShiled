#include <stdio.h>
void bubble_sort(int *arr, int n) {
    for (int i = 0; i < n - 1; i++)
        for (int j = 0; j < n - i - 1; j++)
            if (arr[j] > arr[j + 1]) {
                int t = arr[j]; arr[j] = arr[j + 1]; arr[j + 1] = t;
            }
}
int main(void) {
    int a[] = {64, 34, 25, 12, 22, 11, 90};
    bubble_sort(a, 7);
    for (int i = 0; i < 7; i++) printf("%d ", a[i]);
    printf("\n");
    int b[] = {5, 4, 3, 2, 1};
    bubble_sort(b, 5);
    printf("%d\n", b[2]);
    return 0;
}
