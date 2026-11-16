#include <windows.h>
#include <filesystem>
#include <string>
#include <vector>
#include <cwctype>
#include <atomic>
#include <thread>

namespace {

constexpr DWORD kResourceLimitExitCode = 0xE001;
constexpr DWORD kCleanupUnconfirmedExitCode = 0xE002;
constexpr SIZE_T kCommittedMemoryLimit = 2ull * 1024 * 1024 * 1024;
constexpr SIZE_T kFoundryMemoryLimit = 4ull * 1024 * 1024 * 1024;
constexpr DWORD kCleanupDeadlineMs = 15000;

class UniqueHandle {
 public:
  explicit UniqueHandle(HANDLE value = nullptr) : value_(value) {}
  UniqueHandle(const UniqueHandle&) = delete;
  UniqueHandle& operator=(const UniqueHandle&) = delete;
  UniqueHandle(UniqueHandle&& other) noexcept : value_(other.release()) {}
  UniqueHandle& operator=(UniqueHandle&& other) noexcept {
    if (this != &other) {
      if (value_ && value_ != INVALID_HANDLE_VALUE) CloseHandle(value_);
      value_ = other.release();
    }
    return *this;
  }
  ~UniqueHandle() {
    if (value_ && value_ != INVALID_HANDLE_VALUE) CloseHandle(value_);
  }
  HANDLE get() const { return value_; }
  HANDLE release() {
    HANDLE value = value_;
    value_ = nullptr;
    return value;
  }

 private:
  HANDLE value_;
};

std::wstring Lower(std::wstring value) {
  for (wchar_t& character : value) {
    character = static_cast<wchar_t>(std::towlower(character));
  }
  return value;
}

bool IsAbsoluteDrivePath(const std::wstring& value) {
  return value.size() >= 3 &&
      std::iswalpha(value[0]) &&
      value[1] == L':' &&
      (value[2] == L'\\' || value[2] == L'/');
}

bool IsExpectedControlPipeName(const std::wstring& pipeName) {
  const std::wstring normalized = Lower(pipeName);
  if (normalized.rfind(L"\\\\.\\pipe\\demo-creator-voice-", 0) != 0 ||
      normalized.size() != 64) {
    return false;
  }
  for (size_t index = 28; index < normalized.size(); ++index) {
    const size_t uuidIndex = index - 28;
    if (uuidIndex == 8 || uuidIndex == 13 || uuidIndex == 18 || uuidIndex == 23) {
      if (normalized[index] != L'-') return false;
    } else if (!std::iswxdigit(normalized[index])) {
      return false;
    }
  }
  return true;
}

bool IsExpectedFoundryInvocation(int argc, wchar_t** argv, std::wstring* executable) {
  if (argc != 6 || !IsAbsoluteDrivePath(argv[1]) ||
      !IsAbsoluteDrivePath(argv[2]) || !IsAbsoluteDrivePath(argv[3]) ||
      !IsAbsoluteDrivePath(argv[4])) {
    return false;
  }
  const std::filesystem::path executablePath(argv[1]);
  const std::filesystem::path workerPath(argv[2]);
  const std::wstring executableName = Lower(executablePath.filename().wstring());
  if ((executableName != L"electron.exe" && executableName != L"demo creator.exe") ||
      Lower(workerPath.filename().wstring()) != L"voice-foundry-worker.mjs") {
    return false;
  }
  if (!IsExpectedControlPipeName(argv[5])) return false;
  std::error_code error;
  const auto workingDirectory = std::filesystem::current_path(error);
  if (error || Lower(workerPath.parent_path().lexically_normal().wstring()) !=
      Lower(workingDirectory.lexically_normal().wstring())) {
    return false;
  }
  *executable = executablePath.lexically_normal().wstring();
  return true;
}

bool IsExpectedInvocation(int argc, wchar_t** argv, std::wstring* executable) {
  if (argc != 18 || !IsAbsoluteDrivePath(argv[1]) ||
      !IsAbsoluteDrivePath(argv[3]) ||
      !IsExpectedControlPipeName(argv[17])) {
    return false;
  }
  const std::filesystem::path executablePath(argv[1]);
  const std::filesystem::path modelPath(argv[3]);
  if (Lower(executablePath.filename().wstring()) != L"whisper-cli.exe" ||
      Lower(modelPath.filename().wstring()) != L"ggml-base.bin") {
    return false;
  }

  std::error_code error;
  const std::filesystem::path workingDirectory =
      std::filesystem::current_path(error);
  if (error ||
      Lower(executablePath.parent_path().lexically_normal().wstring()) !=
          Lower(workingDirectory.lexically_normal().wstring())) {
    return false;
  }

  const wchar_t* expected[] = {
      L"--model", argv[3], L"--file", L"-", L"--threads", L"2",
      L"--processors", L"1", L"--no-gpu", L"--language", L"auto",
      L"--duration", L"120000", L"--no-timestamps", L"--no-prints"};
  for (int index = 0; index < 15; ++index) {
    if (std::wstring(argv[index + 2]) != expected[index]) return false;
  }

  *executable = executablePath.lexically_normal().wstring();
  return true;
}

std::wstring QuoteArgument(const std::wstring& value) {
  if (value.find_first_of(L" \t\"") == std::wstring::npos) return value;

  std::wstring result = L"\"";
  size_t backslashes = 0;
  for (wchar_t character : value) {
    if (character == L'\\') {
      ++backslashes;
      continue;
    }
    if (character == L'"') {
      result.append(backslashes * 2 + 1, L'\\');
      result.push_back(L'"');
      backslashes = 0;
      continue;
    }
    result.append(backslashes, L'\\');
    backslashes = 0;
    result.push_back(character);
  }
  result.append(backslashes * 2, L'\\');
  result.push_back(L'"');
  return result;
}

bool DuplicateInheritedHandle(HANDLE source, UniqueHandle* duplicate) {
  if (!source || source == INVALID_HANDLE_VALUE) return false;
  HANDLE value = nullptr;
  if (!DuplicateHandle(GetCurrentProcess(), source, GetCurrentProcess(),
                       &value, 0, TRUE, DUPLICATE_SAME_ACCESS)) {
    return false;
  }
  *duplicate = UniqueHandle(value);
  return true;
}

bool DrainJobMessages(HANDLE completionPort, bool* resourceViolation) {
  for (;;) {
    DWORD message = 0;
    ULONG_PTR key = 0;
    OVERLAPPED* overlapped = nullptr;
    const BOOL received = GetQueuedCompletionStatus(
        completionPort, &message, &key, &overlapped, 0);
    if (!received) {
      return GetLastError() == WAIT_TIMEOUT;
    }
    if (message == JOB_OBJECT_MSG_PROCESS_MEMORY_LIMIT ||
        message == JOB_OBJECT_MSG_JOB_MEMORY_LIMIT) {
      *resourceViolation = true;
    }
  }
}

DWORD RunFoundry(int argc, wchar_t** argv, const std::wstring& executable);
void MonitorFoundryControl(HANDLE controlPipe, HANDLE job, std::atomic<bool>* rootExited);
DWORD WaitForJobProcesses(HANDLE job, DWORD timeoutMs);

DWORD RunWhisper(int argc, wchar_t** argv) {
  std::wstring executable;
  const bool foundry = IsExpectedFoundryInvocation(argc, argv, &executable);
  if (!foundry && !IsExpectedInvocation(argc, argv, &executable)) return ERROR_INVALID_PARAMETER;
  if (foundry) return RunFoundry(argc, argv, executable);

  UniqueHandle controlPipe(CreateFileW(
      argv[17], GENERIC_READ, 0, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
  if (!controlPipe.get()) return GetLastError();
  DWORD serverProcessId = 0;
  DWORD clientProcessId = 0;
  if (!GetNamedPipeServerProcessId(controlPipe.get(), &serverProcessId) ||
      !GetNamedPipeClientProcessId(controlPipe.get(), &clientProcessId) ||
      clientProcessId != GetCurrentProcessId() ||
      serverProcessId == 0) {
    return ERROR_ACCESS_DENIED;
  }

  UniqueHandle job(CreateJobObjectW(nullptr, nullptr));
  UniqueHandle completionPort(CreateIoCompletionPort(
      INVALID_HANDLE_VALUE, nullptr, 0, 1));
  if (!job.get() || !completionPort.get()) return GetLastError();

  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags =
      JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE |
      JOB_OBJECT_LIMIT_PROCESS_MEMORY |
      JOB_OBJECT_LIMIT_JOB_MEMORY;
  limits.ProcessMemoryLimit = foundry ? kFoundryMemoryLimit : kCommittedMemoryLimit;
  limits.JobMemoryLimit = foundry ? kFoundryMemoryLimit : kCommittedMemoryLimit;
  if (!SetInformationJobObject(
          job.get(), JobObjectExtendedLimitInformation, &limits,
          sizeof(limits))) {
    return GetLastError();
  }

  JOBOBJECT_ASSOCIATE_COMPLETION_PORT association{};
  association.CompletionKey = job.get();
  association.CompletionPort = completionPort.get();
  if (!SetInformationJobObject(
          job.get(), JobObjectAssociateCompletionPortInformation,
          &association, sizeof(association))) {
    return GetLastError();
  }

  UniqueHandle childInput;
  UniqueHandle childOutput;
  UniqueHandle childError;
  if (!DuplicateInheritedHandle(GetStdHandle(STD_INPUT_HANDLE), &childInput) ||
      !DuplicateInheritedHandle(GetStdHandle(STD_OUTPUT_HANDLE), &childOutput) ||
      !DuplicateInheritedHandle(GetStdHandle(STD_ERROR_HANDLE), &childError)) {
    return GetLastError();
  }
  HANDLE inheritedHandles[] = {
      childInput.get(), childOutput.get(), childError.get()};

  SIZE_T attributeBytes = 0;
  if (InitializeProcThreadAttributeList(nullptr, 2, 0, &attributeBytes) ||
      GetLastError() != ERROR_INSUFFICIENT_BUFFER ||
      attributeBytes == 0) {
    return GetLastError();
  }
  std::vector<unsigned char> attributeStorage(attributeBytes);
  auto* attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(
      attributeStorage.data());
  if (!InitializeProcThreadAttributeList(
          attributes, 2, 0, &attributeBytes)) {
    return GetLastError();
  }

  if (!UpdateProcThreadAttribute(
      attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inheritedHandles,
      sizeof(inheritedHandles), nullptr, nullptr)) {
    const DWORD error = GetLastError();
    DeleteProcThreadAttributeList(attributes);
    return error;
  }
  HANDLE jobList[] = {job.get()};
  if (!UpdateProcThreadAttribute(
          attributes, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, jobList,
          sizeof(jobList), nullptr, nullptr)) {
    const DWORD error = GetLastError();
    DeleteProcThreadAttributeList(attributes);
    return error;
  }

  STARTUPINFOEXW startup{};
  startup.StartupInfo.cb = sizeof(startup);
  startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  startup.StartupInfo.hStdInput = childInput.get();
  startup.StartupInfo.hStdOutput = childOutput.get();
  startup.StartupInfo.hStdError = childError.get();
  startup.lpAttributeList = attributes;

  std::wstring commandLine = QuoteArgument(executable);
  for (int index = 2; index < argc - 1; ++index) {
    commandLine.push_back(L' ');
    commandLine += QuoteArgument(argv[index]);
  }
  std::vector<wchar_t> mutableCommandLine(
      commandLine.begin(), commandLine.end());
  mutableCommandLine.push_back(L'\0');

  PROCESS_INFORMATION processInfo{};
  const BOOL created = CreateProcessW(
      executable.c_str(), mutableCommandLine.data(), nullptr, nullptr, TRUE,
      CREATE_SUSPENDED | CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT,
      nullptr, nullptr, &startup.StartupInfo, &processInfo);
  DeleteProcThreadAttributeList(attributes);
  if (!created) return GetLastError();

  UniqueHandle process(processInfo.hProcess);
  UniqueHandle thread(processInfo.hThread);
  std::atomic<bool> rootExited{false};
  std::thread controlMonitor(MonitorFoundryControl, controlPipe.get(),
                             job.get(), &rootExited);
  if (ResumeThread(thread.get()) == static_cast<DWORD>(-1)) {
    const DWORD error = GetLastError();
    TerminateJobObject(job.get(), error);
    WaitForSingleObject(process.get(), INFINITE);
    rootExited.store(true);
    const DWORD drained = WaitForJobProcesses(job.get(), kCleanupDeadlineMs);
    CancelSynchronousIo(controlMonitor.native_handle());
    controlMonitor.join();
    return drained == ERROR_SUCCESS ? error : kCleanupUnconfirmedExitCode;
  }

  if (WaitForSingleObject(process.get(), INFINITE) != WAIT_OBJECT_0) {
    const DWORD error = GetLastError();
    TerminateJobObject(job.get(), error);
    rootExited.store(true);
    const DWORD drained = WaitForJobProcesses(job.get(), kCleanupDeadlineMs);
    CancelSynchronousIo(controlMonitor.native_handle());
    controlMonitor.join();
    return drained == ERROR_SUCCESS ? error : kCleanupUnconfirmedExitCode;
  }

  rootExited.store(true);
  TerminateJobObject(job.get(), ERROR_PROCESS_ABORTED);
  const DWORD drained = WaitForJobProcesses(job.get(), kCleanupDeadlineMs);
  CancelSynchronousIo(controlMonitor.native_handle());
  controlMonitor.join();
  if (drained != ERROR_SUCCESS) return kCleanupUnconfirmedExitCode;

  bool resourceViolation = false;
  if (!DrainJobMessages(completionPort.get(), &resourceViolation)) {
    return GetLastError();
  }
  DWORD exitCode = ERROR_PROCESS_ABORTED;
  if (!GetExitCodeProcess(process.get(), &exitCode)) return GetLastError();
  if (resourceViolation || exitCode == ERROR_NOT_ENOUGH_MEMORY) {
    return kResourceLimitExitCode;
  }
  return exitCode;
}

bool WriteAll(HANDLE output, const char* data, DWORD length) {
  DWORD offset = 0;
  while (offset < length) {
    DWORD written = 0;
    if (!WriteFile(output, data + offset, length - offset, &written, nullptr) ||
        written == 0) {
      return false;
    }
    offset += written;
  }
  return true;
}

void RelayPipe(HANDLE input, HANDLE output, HANDLE job) {
  char buffer[8192];
  for (;;) {
    DWORD bytesRead = 0;
    if (!ReadFile(input, buffer, sizeof(buffer), &bytesRead, nullptr) ||
        bytesRead == 0) {
      break;
    }
    if (!WriteAll(output, buffer, bytesRead)) {
      TerminateJobObject(job, ERROR_BROKEN_PIPE);
      break;
    }
  }
}

void RelayInput(HANDLE input, HANDLE output, HANDLE job) {
  RelayPipe(input, output, job);
  CloseHandle(output);
}

void MonitorFoundryControl(
    HANDLE controlPipe,
    HANDLE job,
    std::atomic<bool>* rootExited) {
  char command = 0;
  DWORD bytesRead = 0;
  const BOOL received = ReadFile(controlPipe, &command, 1, &bytesRead, nullptr);
  if ((!received || bytesRead == 0 || command != 'T') && rootExited->load()) return;
  if (!rootExited->load()) TerminateJobObject(job, ERROR_PROCESS_ABORTED);
}

DWORD WaitForJobProcesses(HANDLE job, DWORD timeoutMs) {
  const ULONGLONG deadline = GetTickCount64() + timeoutMs;
  for (;;) {
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION accounting{};
    if (!QueryInformationJobObject(
            job, JobObjectBasicAccountingInformation, &accounting,
            sizeof(accounting), nullptr)) {
      return GetLastError();
    }
    if (accounting.ActiveProcesses == 0) return ERROR_SUCCESS;
    if (GetTickCount64() >= deadline) return WAIT_TIMEOUT;
    Sleep(10);
  }
}

DWORD RunFoundry(int argc, wchar_t** argv, const std::wstring& executable) {
  UniqueHandle controlPipe(CreateFileW(
      argv[5], GENERIC_READ, 0, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
  if (!controlPipe.get()) return GetLastError();

  DWORD serverProcessId = 0;
  DWORD clientProcessId = 0;
  if (!GetNamedPipeServerProcessId(controlPipe.get(), &serverProcessId) ||
      !GetNamedPipeClientProcessId(controlPipe.get(), &clientProcessId) ||
      clientProcessId != GetCurrentProcessId() ||
      serverProcessId == 0) {
    return ERROR_ACCESS_DENIED;
  }

  UniqueHandle job(CreateJobObjectW(nullptr, nullptr));
  UniqueHandle completionPort(CreateIoCompletionPort(
      INVALID_HANDLE_VALUE, nullptr, 0, 1));
  if (!job.get() || !completionPort.get()) return GetLastError();

  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags =
      JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE |
      JOB_OBJECT_LIMIT_PROCESS_MEMORY |
      JOB_OBJECT_LIMIT_JOB_MEMORY;
  limits.ProcessMemoryLimit = kFoundryMemoryLimit;
  limits.JobMemoryLimit = kFoundryMemoryLimit;
  if (!SetInformationJobObject(
          job.get(), JobObjectExtendedLimitInformation, &limits,
          sizeof(limits))) {
    return GetLastError();
  }
  JOBOBJECT_ASSOCIATE_COMPLETION_PORT association{};
  association.CompletionKey = job.get();
  association.CompletionPort = completionPort.get();
  if (!SetInformationJobObject(
          job.get(), JobObjectAssociateCompletionPortInformation,
          &association, sizeof(association))) {
    return GetLastError();
  }

  SECURITY_ATTRIBUTES security{};
  security.nLength = sizeof(security);
  security.bInheritHandle = TRUE;
  HANDLE childInputReadValue = nullptr;
  HANDLE childInputWriteValue = nullptr;
  HANDLE childOutputReadValue = nullptr;
  HANDLE childOutputWriteValue = nullptr;
  HANDLE childErrorReadValue = nullptr;
  HANDLE childErrorWriteValue = nullptr;
  if (!CreatePipe(&childInputReadValue, &childInputWriteValue, &security, 0) ||
      !CreatePipe(&childOutputReadValue, &childOutputWriteValue, &security, 0) ||
      !CreatePipe(&childErrorReadValue, &childErrorWriteValue, &security, 0)) {
    const DWORD error = GetLastError();
    if (childInputReadValue) CloseHandle(childInputReadValue);
    if (childInputWriteValue) CloseHandle(childInputWriteValue);
    if (childOutputReadValue) CloseHandle(childOutputReadValue);
    if (childOutputWriteValue) CloseHandle(childOutputWriteValue);
    if (childErrorReadValue) CloseHandle(childErrorReadValue);
    if (childErrorWriteValue) CloseHandle(childErrorWriteValue);
    return error;
  }
  UniqueHandle childInputRead(childInputReadValue);
  UniqueHandle childOutputWrite(childOutputWriteValue);
  UniqueHandle childErrorWrite(childErrorWriteValue);
  UniqueHandle childOutputRead(childOutputReadValue);
  UniqueHandle childErrorRead(childErrorReadValue);
  UniqueHandle childInputWrite(childInputWriteValue);
  if (!SetHandleInformation(childInputWrite.get(), HANDLE_FLAG_INHERIT, 0) ||
      !SetHandleInformation(childOutputRead.get(), HANDLE_FLAG_INHERIT, 0) ||
      !SetHandleInformation(childErrorRead.get(), HANDLE_FLAG_INHERIT, 0)) {
    return GetLastError();
  }

  HANDLE inheritedHandles[] = {
      childInputRead.get(), childOutputWrite.get(), childErrorWrite.get()};
  SIZE_T attributeBytes = 0;
  if (InitializeProcThreadAttributeList(nullptr, 2, 0, &attributeBytes) ||
      GetLastError() != ERROR_INSUFFICIENT_BUFFER ||
      attributeBytes == 0) {
    return GetLastError();
  }
  std::vector<unsigned char> attributeStorage(attributeBytes);
  auto* attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(
      attributeStorage.data());
  if (!InitializeProcThreadAttributeList(
          attributes, 2, 0, &attributeBytes)) {
    return GetLastError();
  }
  if (!UpdateProcThreadAttribute(
          attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inheritedHandles,
          sizeof(inheritedHandles), nullptr, nullptr)) {
    const DWORD error = GetLastError();
    DeleteProcThreadAttributeList(attributes);
    return error;
  }
  HANDLE jobList[] = {job.get()};
  if (!UpdateProcThreadAttribute(
          attributes, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, jobList,
          sizeof(jobList), nullptr, nullptr)) {
    const DWORD error = GetLastError();
    DeleteProcThreadAttributeList(attributes);
    return error;
  }

  STARTUPINFOEXW startup{};
  startup.StartupInfo.cb = sizeof(startup);
  startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  startup.StartupInfo.hStdInput = childInputRead.get();
  startup.StartupInfo.hStdOutput = childOutputWrite.get();
  startup.StartupInfo.hStdError = childErrorWrite.get();
  startup.lpAttributeList = attributes;
  std::wstring commandLine = QuoteArgument(executable);
  for (int index = 2; index < 5; ++index) {
    commandLine.push_back(L' ');
    commandLine += QuoteArgument(argv[index]);
  }
  std::vector<wchar_t> mutableCommandLine(commandLine.begin(), commandLine.end());
  mutableCommandLine.push_back(L'\0');

  PROCESS_INFORMATION processInfo{};
  const BOOL created = CreateProcessW(
      executable.c_str(), mutableCommandLine.data(), nullptr, nullptr, TRUE,
      CREATE_SUSPENDED | CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT,
      nullptr, nullptr, &startup.StartupInfo, &processInfo);
  DeleteProcThreadAttributeList(attributes);
  if (!created) return GetLastError();
  UniqueHandle process(processInfo.hProcess);
  UniqueHandle thread(processInfo.hThread);
  childInputRead = UniqueHandle();
  childOutputWrite = UniqueHandle();
  childErrorWrite = UniqueHandle();

  std::atomic<bool> rootExited{false};
  std::thread inputRelay(RelayInput, GetStdHandle(STD_INPUT_HANDLE),
                         childInputWrite.release(), job.get());
  std::thread outputRelay(RelayPipe, childOutputRead.get(),
                          GetStdHandle(STD_OUTPUT_HANDLE), job.get());
  std::thread errorRelay(RelayPipe, childErrorRead.get(),
                         GetStdHandle(STD_ERROR_HANDLE), job.get());
  std::thread controlMonitor(MonitorFoundryControl, controlPipe.get(),
                             job.get(), &rootExited);
  if (ResumeThread(thread.get()) == static_cast<DWORD>(-1)) {
    const DWORD error = GetLastError();
    TerminateJobObject(job.get(), error);
    WaitForSingleObject(process.get(), INFINITE);
    rootExited.store(true);
    const DWORD drained = WaitForJobProcesses(job.get(), kCleanupDeadlineMs);
    CancelSynchronousIo(inputRelay.native_handle());
    CancelSynchronousIo(outputRelay.native_handle());
    CancelSynchronousIo(errorRelay.native_handle());
    CancelSynchronousIo(controlMonitor.native_handle());
    inputRelay.join();
    outputRelay.join();
    errorRelay.join();
    controlMonitor.join();
    return drained == ERROR_SUCCESS ? error : kCleanupUnconfirmedExitCode;
  }
  if (WaitForSingleObject(process.get(), INFINITE) != WAIT_OBJECT_0) {
    const DWORD error = GetLastError();
    TerminateJobObject(job.get(), error);
    rootExited.store(true);
    const DWORD drained = WaitForJobProcesses(job.get(), kCleanupDeadlineMs);
    CancelSynchronousIo(inputRelay.native_handle());
    CancelSynchronousIo(outputRelay.native_handle());
    CancelSynchronousIo(errorRelay.native_handle());
    CancelSynchronousIo(controlMonitor.native_handle());
    inputRelay.join();
    outputRelay.join();
    errorRelay.join();
    controlMonitor.join();
    return drained == ERROR_SUCCESS ? error : kCleanupUnconfirmedExitCode;
  }

  rootExited.store(true);
  TerminateJobObject(job.get(), ERROR_PROCESS_ABORTED);
  const DWORD drained = WaitForJobProcesses(job.get(), kCleanupDeadlineMs);
  CancelSynchronousIo(inputRelay.native_handle());
  CancelSynchronousIo(outputRelay.native_handle());
  CancelSynchronousIo(errorRelay.native_handle());
  CancelSynchronousIo(controlMonitor.native_handle());
  inputRelay.join();
  outputRelay.join();
  errorRelay.join();
  controlMonitor.join();
  if (drained != ERROR_SUCCESS) return kCleanupUnconfirmedExitCode;

  bool resourceViolation = false;
  if (!DrainJobMessages(completionPort.get(), &resourceViolation)) return GetLastError();
  DWORD exitCode = ERROR_PROCESS_ABORTED;
  if (!GetExitCodeProcess(process.get(), &exitCode)) return GetLastError();
  if (resourceViolation || exitCode == ERROR_NOT_ENOUGH_MEMORY) {
    return kResourceLimitExitCode;
  }
  return exitCode;
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
  ExitProcess(RunWhisper(argc, argv));
}
