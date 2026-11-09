#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdio>
#include <string>
#include "process-handle.h"

int wmain(int argc, wchar_t**) {
  if (argc > 1) return 0;
  BrowserProcessHandle untracked;
  if (untracked.duplicate()) return 1;
  wchar_t executable[MAX_PATH]{};
  if (!GetModuleFileNameW(nullptr, executable, MAX_PATH)) return 2;
  std::wstring command = L"\"" + std::wstring(executable) + L"\" --child";
  STARTUPINFOW startup{};
  startup.cb = sizeof(startup);
  PROCESS_INFORMATION process{};
  if (!CreateProcessW(nullptr, command.data(), nullptr, nullptr, FALSE,
                      CREATE_SUSPENDED, nullptr, nullptr, &startup, &process)) return 3;
  BrowserProcessHandle tracked;
  const bool opened = tracked.open(process.dwProcessId);
  ResumeThread(process.hThread);
  CloseHandle(process.hThread);
  const bool exited = WaitForSingleObject(process.hProcess, 5000) == WAIT_OBJECT_0;
  CloseHandle(process.hProcess);
  if (!opened || !exited) return 4;
  for (int attempt = 0; attempt < 2; ++attempt) {
    HANDLE copy = tracked.duplicate();
    if (!copy) return 5;
    const bool confirmed = WaitForSingleObject(copy, 0) == WAIT_OBJECT_0;
    CloseHandle(copy);
    if (!confirmed) return 6;
  }
  std::puts("retained process handle confirms exit and retry");
  return 0;
}
