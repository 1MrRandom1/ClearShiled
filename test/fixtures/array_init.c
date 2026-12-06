#include <stdio.h>
/* Tests array declarations with initializers — CFG must hoist to function scope */
struct Point { int x; int y; };
int main(void) {
    int nums[5] = {10, 20, 30, 40, 50};
    struct Point pts[3] = {{1,2},{3,4},{5,6}};
    int sum = 0;
    for (int i = 0; i < 5; i++) sum += nums[i];
    int sx = 0, sy = 0;
    for (int i = 0; i < 3; i++) { sx += pts[i].x; sy += pts[i].y; }
    printf("%d %d %d\n", sum, sx, sy);
    return 0;
}
