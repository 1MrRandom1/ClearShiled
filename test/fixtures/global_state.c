#include <stdio.h>
static int counter = 0;
static int total   = 0;

void record(int val) { counter++; total += val; }
int get_count(void) { return counter; }
int get_avg(void)   { return counter ? total / counter : 0; }
void reset(void)    { counter = 0; total = 0; }

int main(void) {
    record(10); record(20); record(30);
    printf("%d %d\n", get_count(), get_avg());
    record(40);
    printf("%d\n", get_avg());
    reset();
    record(5);
    printf("%d %d\n", get_count(), get_avg());
    return 0;
}
