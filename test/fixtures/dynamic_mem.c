#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int main(void) {
    int n = 6;
    int *arr = (int *)malloc(n * sizeof(int));
    for (int i = 0; i < n; i++) arr[i] = (i + 1) * (i + 1);
    int sum = 0;
    for (int i = 0; i < n; i++) sum += arr[i];
    printf("%d\n", sum);
    char *s = (char *)malloc(16);
    strcpy(s, "hello");
    printf("%s %zu\n", s, strlen(s));
    free(arr);
    free(s);
    return 0;
}
