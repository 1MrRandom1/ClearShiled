#include <stdio.h>
int main(void) {
    int a = 255;
    int b = 1000;
    int c = 0x1234;
    int d = 65535;
    printf("%d %d %d %d\n", a, b, c, d);
    printf("%d\n", a + b);
    printf("%d\n", c ^ d);
    printf("%d\n", b & 0xFF);
    return 0;
}
