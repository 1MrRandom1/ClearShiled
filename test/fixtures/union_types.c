#include <stdio.h>

typedef union {
    int   i;
    float f;
    unsigned char bytes[4];
} Num;

int main(void) {
    Num n;
    n.i = 0x3F800000;  /* 1.0f in IEEE-754 */
    printf("int=%d\n", n.i);
    printf("byte0=%d\n", (int)n.bytes[0]);

    n.f = 2.0f;
    /* 2.0f = 0x40000000 */
    printf("int_of_2f=%d\n", n.i);
    return 0;
}
