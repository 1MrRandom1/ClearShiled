#include <stdio.h>
#include <string.h>

/* Tests string encryption with longer, diverse strings */
int main(void) {
    const char *greeting = "Hello, World!";
    const char *path     = "/usr/local/bin/clearshield";
    const char *fmt      = "value=%d offset=%d\n";
    int x = 42, y = 7;
    printf("%s\n", greeting);
    printf("%s\n", path);
    printf(fmt, x, y);
    printf("len=%d\n", (int)strlen(greeting));
    return 0;
}
