#include <stdio.h>

/* Functions with goto — CFG must NOT flatten these */
int search(int *arr, int n, int target) {
    int i;
    for (i = 0; i < n; i++) {
        if (arr[i] == target) goto found;
    }
    return -1;
found:
    return i;
}

/* Empty function */
void noop(void) { }

/* Single return */
int identity(int x) { return x; }

/* Void function with side effects */
void print_twice(int x) {
    printf("%d\n", x);
    printf("%d\n", x);
}

int main(void) {
    int data[5] = {10, 20, 30, 40, 50};
    printf("%d\n", search(data, 5, 30));
    printf("%d\n", search(data, 5, 99));
    noop();
    printf("%d\n", identity(42));
    print_twice(7);
    return 0;
}
