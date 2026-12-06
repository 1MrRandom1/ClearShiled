#include <stdio.h>
#include <string.h>
int main(void) {
    const char *greeting = "hello";
    printf("greeting: %s\n", greeting);
    printf("length: %d\n", (int)strlen(greeting));
    if (strcmp(greeting, "hello") == 0) {
        printf("match\n");
    } else {
        printf("no match\n");
    }
    printf("done\n");
    return 0;
}
