#include <stdio.h>
int main(void) {
    int n = 1;
    int sum = 0;
    do {
        if (n % 2 == 0) { n++; continue; }
        sum += n;
        n++;
    } while (n <= 10);
    printf("%d\n", sum);
    return 0;
}
