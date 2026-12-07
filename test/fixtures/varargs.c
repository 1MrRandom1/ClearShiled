#include <stdio.h>
#include <stdarg.h>
int sum_n(int count, ...) {
    va_list ap;
    va_start(ap, count);
    int s = 0;
    for (int i = 0; i < count; i++) s += va_arg(ap, int);
    va_end(ap);
    return s;
}
int max_n(int count, ...) {
    va_list ap;
    va_start(ap, count);
    int m = va_arg(ap, int);
    for (int i = 1; i < count; i++) {
        int v = va_arg(ap, int);
        if (v > m) m = v;
    }
    va_end(ap);
    return m;
}
int main(void) {
    printf("%d\n", sum_n(4, 1, 2, 3, 4));
    printf("%d\n", sum_n(3, 10, 20, 30));
    printf("%d\n", max_n(5, 3, 7, 2, 9, 4));
    return 0;
}
