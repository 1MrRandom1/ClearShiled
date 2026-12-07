#include <stdio.h>
typedef enum { RED = 1, GREEN = 2, BLUE = 4 } Color;
typedef enum { SMALL = 0, MEDIUM = 1, LARGE = 2 } Size;

int color_value(Color c) {
    switch (c) {
        case RED:   return 10;
        case GREEN: return 20;
        case BLUE:  return 40;
        default:    return 0;
    }
}
const char *size_name(Size s) {
    if (s == SMALL)  return "S";
    if (s == MEDIUM) return "M";
    return "L";
}
int main(void) {
    printf("%d\n", color_value(RED) + color_value(GREEN) + color_value(BLUE));
    printf("%d\n", RED | BLUE);
    printf("%s %s %s\n", size_name(SMALL), size_name(MEDIUM), size_name(LARGE));
    return 0;
}
