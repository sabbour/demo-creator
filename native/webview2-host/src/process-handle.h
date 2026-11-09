#pragma once
#include <windows.h>

class BrowserProcessHandle {
 public:
  BrowserProcessHandle() = default;
  BrowserProcessHandle(const BrowserProcessHandle&) = delete;
  BrowserProcessHandle& operator=(const BrowserProcessHandle&) = delete;
  ~BrowserProcessHandle() {
    if (handle_) CloseHandle(handle_);
  }

  bool open(DWORD processId) {
    if (handle_) return false;
    handle_ = OpenProcess(SYNCHRONIZE, FALSE, processId);
    return handle_ != nullptr;
  }

  HANDLE duplicate() const {
    HANDLE copy = nullptr;
    if (!handle_ || !DuplicateHandle(GetCurrentProcess(), handle_, GetCurrentProcess(),
                                      &copy, 0, FALSE, DUPLICATE_SAME_ACCESS)) {
      return nullptr;
    }
    return copy;
  }

 private:
  HANDLE handle_ = nullptr;
};
