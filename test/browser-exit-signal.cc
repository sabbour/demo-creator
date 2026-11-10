#include "../native/webview2-host/src/browser-exit-signal.h"
#include <cassert>

int main() {
  BrowserExitSignal early;
  early.event = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  assert(early.event);
  early.Record(42);
  assert(early.Bind(42));
  assert(WaitForSingleObject(early.event, 0) == WAIT_OBJECT_0);

  BrowserExitSignal other;
  other.event = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  assert(other.event);
  other.Record(41);
  assert(other.Bind(42));
  assert(WaitForSingleObject(other.event, 0) == WAIT_TIMEOUT);
  other.Record(41);
  assert(WaitForSingleObject(other.event, 0) == WAIT_TIMEOUT);
  other.Record(42);
  assert(WaitForSingleObject(other.event, 0) == WAIT_OBJECT_0);

  BrowserExitSignal overflow;
  overflow.event = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  assert(overflow.event);
  for (UINT32 i = 1; i <= 33; ++i) overflow.Record(i);
  assert(!overflow.Bind(1));
  assert(WaitForSingleObject(overflow.event, 0) == WAIT_TIMEOUT);
}
