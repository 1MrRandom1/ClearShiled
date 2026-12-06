#include <stdio.h>
#include <math.h>

double circle_area(double r) {
    return 3.14159265358979 * r * r;
}

double clamp_f(double v, double lo, double hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

int main(void) {
    printf("%.2f\n", circle_area(1.0));
    printf("%.2f\n", circle_area(2.5));
    printf("%.2f\n", clamp_f(-1.0, 0.0, 10.0));
    printf("%.2f\n", clamp_f(5.0, 0.0, 10.0));
    printf("%.2f\n", clamp_f(15.0, 0.0, 10.0));
    return 0;
}
