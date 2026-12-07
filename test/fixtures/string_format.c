#include <stdio.h>
#include <string.h>
void print_padded(const char *s, int width) {
    int len = (int)strlen(s);
    int pad = width - len;
    for (int i = 0; i < pad; i++) printf(" ");
    printf("%s", s);
}
int parse_int(const char *s, int *out) {
    int sign = 1, val = 0, i = 0;
    if (s[0] == '-') { sign = -1; i = 1; }
    if (!s[i]) return 0;
    while (s[i] >= '0' && s[i] <= '9') val = val * 10 + (s[i++] - '0');
    *out = sign * val;
    return 1;
}
int main(void) {
    print_padded("hi", 5);
    printf("\n");
    print_padded("hello", 5);
    printf("\n");
    int v;
    parse_int("42", &v);  printf("%d\n", v);
    parse_int("-17", &v); printf("%d\n", v);
    printf("%d %d\n", (int)strlen("test"), (int)strlen(""));
    return 0;
}
