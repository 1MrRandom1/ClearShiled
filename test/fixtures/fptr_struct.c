#include <stdio.h>
typedef struct {
    int (*add)(int, int);
    int (*mul)(int, int);
    int (*sub)(int, int);
} Ops;

int op_add(int a, int b) { return a + b; }
int op_mul(int a, int b) { return a * b; }
int op_sub(int a, int b) { return a - b; }

int apply_all(Ops *o, int x, int y) {
    return o->add(x, y) + o->mul(x, y) + o->sub(x, y);
}
int main(void) {
    Ops ops = { op_add, op_mul, op_sub };
    printf("%d\n", apply_all(&ops, 4, 3));
    printf("%d\n", ops.mul(6, 7));
    return 0;
}
