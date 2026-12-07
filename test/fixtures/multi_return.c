#include <stdio.h>
int grade(int score) {
    if (score >= 90) return 4;
    if (score >= 80) return 3;
    if (score >= 70) return 2;
    if (score >= 60) return 1;
    return 0;
}
int steps_to_one(int n) {
    int steps = 0;
    while (n != 1) {
        if (n % 2 == 0) n /= 2;
        else n = 3 * n + 1;
        steps++;
        if (steps > 1000) return -1;
    }
    return steps;
}
int main(void) {
    int scores[] = {95, 83, 72, 61, 50};
    for (int i = 0; i < 5; i++) printf("%d ", grade(scores[i]));
    printf("\n");
    printf("%d %d %d\n", steps_to_one(1), steps_to_one(6), steps_to_one(27));
    return 0;
}
