#include <stdio.h>
int classify(int n) {
    if (n < 0) return -1;
    if (n == 0) return 0;
    if (n % 15 == 0) return 4;
    if (n % 3 == 0)  return 1;
    if (n % 5 == 0)  return 2;
    return 3;
}
int search(int *arr, int n, int target) {
    int lo = 0, hi = n - 1;
    while (lo <= hi) {
        int mid = lo + (hi - lo) / 2;
        if (arr[mid] == target) return mid;
        if (arr[mid] < target) lo = mid + 1;
        else hi = mid - 1;
    }
    return -1;
}
int main(void) {
    for (int i = 0; i <= 15; i++) printf("%d ", classify(i));
    printf("\n");
    int sorted[] = {1, 3, 5, 7, 9, 11, 13, 15, 17, 19};
    printf("%d %d %d\n", search(sorted, 10, 7), search(sorted, 10, 19), search(sorted, 10, 6));
    return 0;
}
