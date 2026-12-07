#include <stdio.h>
#include <string.h>
int count_char(const char *s, char c) {
    int n = 0;
    while (*s) { if (*s++ == c) n++; }
    return n;
}
void reverse(char *s) {
    int n = (int)strlen(s);
    for (int i = 0, j = n - 1; i < j; i++, j--) {
        char t = s[i]; s[i] = s[j]; s[j] = t;
    }
}
int starts_with(const char *s, const char *prefix) {
    while (*prefix) { if (*s++ != *prefix++) return 0; }
    return 1;
}
int main(void) {
    printf("%d\n", count_char("hello world", 'l'));
    char buf[16];
    strcpy(buf, "abcde");
    reverse(buf);
    printf("%s\n", buf);
    printf("%d %d\n", starts_with("foobar", "foo"), starts_with("foobar", "baz"));
    return 0;
}
