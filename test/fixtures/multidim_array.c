#include <stdio.h>
#define R 3
#define C 3

void mat_mul(int a[R][C], int b[R][C], int out[R][C]) {
    int i, j, k;
    for (i = 0; i < R; i++)
        for (j = 0; j < C; j++) {
            out[i][j] = 0;
            for (k = 0; k < C; k++)
                out[i][j] += a[i][k] * b[k][j];
        }
}
int main(void) {
    int a[R][C] = {{1,2,3},{4,5,6},{7,8,9}};
    int b[R][C] = {{9,8,7},{6,5,4},{3,2,1}};
    int out[R][C];
    mat_mul(a, b, out);
    printf("%d %d\n", out[0][0], out[0][2]);
    printf("%d %d\n", out[1][1], out[2][0]);
    return 0;
}
