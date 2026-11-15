#include <windows.h>
#include <filesystem>
#include <fstream>
#include <string>

namespace {

bool ReadInput() {
  char buffer[65536];
  DWORD bytesRead = 0;
  HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
  for (;;) {
    if (!ReadFile(input, buffer, sizeof(buffer), &bytesRead, nullptr)) {
      return GetLastError() == ERROR_BROKEN_PIPE || GetLastError() == ERROR_HANDLE_EOF;
    }
    if (bytesRead == 0) return true;
  }
}

bool StartGrandchild(const std::filesystem::path& pidPath) {
  wchar_t executable[MAX_PATH]{};
  const DWORD length = GetModuleFileNameW(nullptr, executable, MAX_PATH);
  if (length == 0 || length == MAX_PATH) return false;

  std::wstring commandLine = L"\"" + std::wstring(executable) + L"\" --tree-child";
  STARTUPINFOW startup{};
  startup.cb = sizeof(startup);
  PROCESS_INFORMATION process{};
  if (!CreateProcessW(executable, commandLine.data(), nullptr, nullptr, FALSE,
                      CREATE_NO_WINDOW, nullptr, nullptr, &startup, &process)) {
    return false;
  }
  CloseHandle(process.hThread);
  std::wofstream pidFile(pidPath);
  if (!pidFile) {
    TerminateProcess(process.hProcess, ERROR_WRITE_FAULT);
    WaitForSingleObject(process.hProcess, INFINITE);
    CloseHandle(process.hProcess);
    return false;
  }
  pidFile << process.dwProcessId;
  pidFile.close();
  CloseHandle(process.hProcess);
  return true;
}

int Run(int argc, wchar_t** argv) {
  if (argc == 2 && std::wstring(argv[1]) == L"--tree-child") {
    Sleep(INFINITE);
    return 0;
  }
  if (argc != 16 || std::wstring(argv[1]) != L"--model") {
    return ERROR_INVALID_PARAMETER;
  }
  const std::filesystem::path modelPath(argv[2]);
  std::wifstream model(modelPath);
  std::wstring mode;
  std::getline(model, mode);
  if (!ReadInput()) return ERROR_READ_FAULT;

  if (mode == L"memory") {
    constexpr SIZE_T allocationBytes = 2ull * 1024 * 1024 * 1024 + 16 * 1024 * 1024;
    void* memory = VirtualAlloc(nullptr, allocationBytes, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE);
    if (memory) {
      VirtualFree(memory, 0, MEM_RELEASE);
      return ERROR_SUCCESS;
    }
    return ERROR_NOT_ENOUGH_MEMORY;
  }
  if (mode == L"tree") {
    std::filesystem::path pidPath = modelPath;
    pidPath += L".pid";
    if (!StartGrandchild(pidPath)) return ERROR_PROCESS_ABORTED;
    Sleep(INFINITE);
  }
  return ERROR_INVALID_PARAMETER;
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
  return Run(argc, argv);
}
