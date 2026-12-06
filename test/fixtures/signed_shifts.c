#include <stdio.h>
/* Tests signed right shifts — MBA must NOT substitute >> with unsigned division */
int main(void) {
    int a = -8;
    int b = -16;
    int c = -100;
    int d = 32;
    printf("%d %d %d %d\n", a >> 1, b >> 2, c >> 3, d >> 2);
    return 0;
}
