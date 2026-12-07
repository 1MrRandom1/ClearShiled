#include <stdio.h>
typedef struct { double x; double y; } Vec2;
typedef struct { Vec2 origin; Vec2 size; } Rect;

double area(Rect r) { return r.size.x * r.size.y; }
Vec2 center(Rect r) {
    Vec2 c;
    c.x = r.origin.x + r.size.x / 2.0;
    c.y = r.origin.y + r.size.y / 2.0;
    return c;
}
int contains(Rect r, Vec2 p) {
    return p.x >= r.origin.x && p.x <= r.origin.x + r.size.x &&
           p.y >= r.origin.y && p.y <= r.origin.y + r.size.y;
}
int main(void) {
    Rect r = {{1.0, 2.0}, {4.0, 6.0}};
    printf("%.1f\n", area(r));
    Vec2 c = center(r);
    printf("%.1f %.1f\n", c.x, c.y);
    Vec2 p1 = {3.0, 4.0}, p2 = {10.0, 10.0};
    printf("%d %d\n", contains(r, p1), contains(r, p2));
    return 0;
}
