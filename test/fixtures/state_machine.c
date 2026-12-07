#include <stdio.h>
typedef enum { S_IDLE, S_RUN, S_PAUSE, S_STOP } State;

State transition(State cur, int event) {
    switch (cur) {
        case S_IDLE:  return event == 1 ? S_RUN   : S_IDLE;
        case S_RUN:   return event == 2 ? S_PAUSE  : (event == 3 ? S_STOP : S_RUN);
        case S_PAUSE: return event == 1 ? S_RUN   : (event == 3 ? S_STOP : S_PAUSE);
        case S_STOP:  return S_STOP;
        default:      return S_IDLE;
    }
}
int main(void) {
    State s = S_IDLE;
    int events[] = {1, 2, 1, 1, 3};
    for (int i = 0; i < 5; i++) s = transition(s, events[i]);
    printf("%d\n", (int)s);

    s = S_IDLE;
    s = transition(s, 1);
    s = transition(s, 2);
    printf("%d\n", (int)s);
    return 0;
}
