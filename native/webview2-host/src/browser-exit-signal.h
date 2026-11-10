#pragma once

#include <windows.h>
#include <algorithm>
#include <mutex>
#include <vector>

struct BrowserExitSignal {
  HANDLE event = nullptr;
  UINT32 browserProcessId = 0;
  std::mutex mutex;
  std::vector<UINT32> earlyExitedPids;
  bool overflow = false;

  void Record(UINT32 pid) {
    if (!pid) return;
    std::lock_guard<std::mutex> lock(mutex);
    if (browserProcessId) {
      if (pid == browserProcessId) SetEvent(event);
    } else if (earlyExitedPids.size() < 32) {
      earlyExitedPids.push_back(pid);
    } else {
      overflow = true;
    }
  }

  bool Bind(UINT32 pid) {
    std::lock_guard<std::mutex> lock(mutex);
    if (overflow || !pid) return false;
    browserProcessId = pid;
    if (std::find(earlyExitedPids.begin(), earlyExitedPids.end(), pid) != earlyExitedPids.end()) {
      SetEvent(event);
    }
    earlyExitedPids.clear();
    return true;
  }

  ~BrowserExitSignal() {
    if (event) CloseHandle(event);
  }
};
