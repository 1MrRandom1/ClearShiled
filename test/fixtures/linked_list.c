#include <stdio.h>
#include <stdlib.h>
typedef struct Node { int val; struct Node *next; } Node;

Node *push(Node *head, int v) {
    Node *n = (Node *)malloc(sizeof(Node));
    n->val = v;
    n->next = head;
    return n;
}
int sum(Node *head) {
    int s = 0;
    while (head) { s += head->val; head = head->next; }
    return s;
}
void free_list(Node *head) {
    while (head) { Node *t = head->next; free(head); head = t; }
}
int main(void) {
    Node *list = NULL;
    list = push(list, 1);
    list = push(list, 2);
    list = push(list, 3);
    list = push(list, 4);
    printf("%d\n", sum(list));
    free_list(list);
    return 0;
}
