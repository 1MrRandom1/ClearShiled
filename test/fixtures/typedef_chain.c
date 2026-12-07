#include <stdio.h>
typedef int Score;
typedef Score Grade;
typedef struct { Grade g; int weight; } Weighted;
typedef Weighted Item;

Grade compute(Item a, Item b) {
    return (Grade)((a.g * a.weight + b.g * b.weight) / (a.weight + b.weight));
}
int main(void) {
    Item x = {80, 3};
    Item y = {90, 2};
    printf("%d\n", compute(x, y));
    Score s = 95;
    printf("%d\n", (int)s);
    return 0;
}
