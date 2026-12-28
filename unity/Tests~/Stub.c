// Нативная сторона iOS для Check.cs: запоминает вызов и отвечает по просьбе теста.
#include <stdio.h>

typedef void (*Reply)(const char *status, const char *orderId, const char *reason);

static Reply open;
static int lost;
static char called[1024];

void xhub_configure(const char *serverUrl) { snprintf(called, sizeof called, "configure %s", serverUrl); }

void xhub_buy(const char *productId, const char *title, const char *description, const char *icon, const char *token, Reply callback) {
    snprintf(called, sizeof called, "buy %s|%s|%s|%s|%s", productId, title, description, icon, token ? token : "null");
    if (open && !lost) {
        callback("FAILED", NULL, "BUSY");
        return;
    }
    if (lost) open("CLOSED", NULL, NULL);
    lost = 0;
    open = callback;
}

const char *xhub_test_called(void) { return called; }

void xhub_test_lose_sheet(void) { lost = 1; }

void xhub_test_answer(const char *status, const char *orderId, const char *reason) {
    Reply reply = open;
    open = NULL;
    reply(status, orderId, reason);
}
