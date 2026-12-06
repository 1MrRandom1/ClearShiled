#include <stdio.h>
int classify(int x) {
    switch (x % 3) {
        case 0: return 100;
        case 1: return 200;
        case 2: return 300;
        default: return -1;
    }
}
int main(void) {
    printf("%d\n", classify(0));
    printf("%d\n", classify(1));
    printf("%d\n", classify(2));
    printf("%d\n", classify(3));
    printf("%d\n", classify(7));
    return 0;
}
