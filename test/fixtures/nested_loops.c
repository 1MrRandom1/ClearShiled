#include <stdio.h>
int main(void) {
    int result = 0;
    for (int i = 0; i < 4; i++) {
        for (int j = 0; j < 4; j++) {
            if (j == 2) break;
            result += i + j;
        }
    }
    printf("%d\n", result);
    return 0;
}
