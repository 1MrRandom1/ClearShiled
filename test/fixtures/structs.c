#include <stdio.h>
typedef struct { int x; int y; } Point;
Point make_point(int x, int y) {
    Point p;
    p.x = x;
    p.y = y;
    return p;
}
int main(void) {
    Point a = make_point(3, 4);
    Point b = make_point(1, 2);
    printf("%d %d\n", a.x + b.x, a.y + b.y);
    printf("%d\n", a.x * a.x + a.y * a.y);
    return 0;
}
