#include <napi.h>
#include <winsock2.h>
#include <windows.h>
#include <iphlpapi.h>
#include <wrl.h>
#include <ole2.h>
#include <cstdio>
#include <cstring>
#include <cmath>
#include <algorithm>
#include <cwchar>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>
#include "WebView2.h"
#include "WebView2EnvironmentOptions.h"
#include "bounded-capture-stream.h"
#include "browser-exit-signal.h"
#include "process-handle.h"

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Make;

namespace {

constexpr size_t kMaxFixtureBytes = 256 * 1024;
constexpr size_t kMaxCaptureBytes = 8 * 1024 * 1024;
const wchar_t kHostClass[] = L"DemoCreatorReferenceBrowserHost";
std::string ToUtf8(LPCWSTR value);

struct InputWindowThread {
  HWND window;
  DWORD threadId;
};

struct InputWindowList {
  std::vector<InputWindowThread> windows;
  bool valid = true;
};

BOOL CALLBACK CollectInputWindow(HWND window, LPARAM parameter) {
  auto* list = reinterpret_cast<InputWindowList*>(parameter);
  const DWORD threadId = GetWindowThreadProcessId(window, nullptr);
  if (!IsWindow(window) || threadId == 0) {
    list->valid = false;
    return FALSE;
  }
  list->windows.push_back({window, threadId});
  return TRUE;
}

bool EnumerateInputWindows(HWND hostWindow, DWORD hostThreadId,
                           std::vector<InputWindowThread>* windows) {
  if (!hostWindow || !IsWindow(hostWindow) || hostThreadId == 0) return false;
  windows->clear();
  InputWindowList list;
  list.windows.push_back({hostWindow, hostThreadId});
  EnumChildWindows(hostWindow, CollectInputWindow,
                   reinterpret_cast<LPARAM>(&list));
  if (!list.valid) return false;
  std::sort(list.windows.begin(), list.windows.end(),
      [](const InputWindowThread& left, const InputWindowThread& right) {
        return reinterpret_cast<UINT_PTR>(left.window) <
            reinterpret_cast<UINT_PTR>(right.window);
      });
  for (const auto& entry : list.windows) {
    if (!windows->empty() && windows->back().window == entry.window) {
      if (windows->back().threadId != entry.threadId) return false;
      continue;
    }
    windows->push_back(entry);
  }
  return true;
}

bool SameInputWindows(const std::vector<InputWindowThread>& left,
                      const std::vector<InputWindowThread>& right) {
  if (left.size() != right.size()) return false;
  for (size_t index = 0; index < left.size(); ++index) {
    if (left[index].window != right[index].window ||
        left[index].threadId != right[index].threadId) {
      return false;
    }
  }
  return true;
}

bool IsWithinWindow(HWND ancestor, HWND window) {
  return window && (window == ancestor || IsChild(ancestor, window));
}

bool ReadStableGuiInputState(DWORD threadId, HWND* focus, HWND* capture) {
  GUITHREADINFO first{};
  first.cbSize = sizeof(first);
  GUITHREADINFO second{};
  second.cbSize = sizeof(second);
  if (!GetGUIThreadInfo(threadId, &first) ||
      !GetGUIThreadInfo(threadId, &second) ||
      first.hwndFocus != second.hwndFocus ||
      first.hwndCapture != second.hwndCapture) {
    return false;
  }
  *focus = second.hwndFocus;
  *capture = second.hwndCapture;
  return true;
}

bool VerifyInputFocusAndCaptureOutsideHost(HWND hostWindow, DWORD hostThreadId) {
  std::vector<InputWindowThread> windows;
  std::vector<InputWindowThread> currentWindows;
  if (!EnumerateInputWindows(hostWindow, hostThreadId, &windows)) return false;

  for (size_t index = 0; index < windows.size(); ++index) {
    const auto& window = windows[index];
    bool firstForThread = true;
    for (size_t previous = 0; previous < index; ++previous) {
      if (windows[previous].threadId == window.threadId) {
        firstForThread = false;
        break;
      }
    }
    if (!firstForThread) continue;
    HWND focus = nullptr;
    HWND capture = nullptr;
    if (!ReadStableGuiInputState(window.threadId, &focus, &capture) ||
        (focus && (!IsWindow(focus) || IsWithinWindow(hostWindow, focus))) ||
        (capture && (!IsWindow(capture) || IsWithinWindow(hostWindow, capture)))) {
      return false;
    }
  }

  return EnumerateInputWindows(hostWindow, hostThreadId, &currentWindows) &&
      SameInputWindows(windows, currentWindows);
}

std::optional<std::string> ReadJsonStringField(
    const std::string& json,
    const std::string& field,
    size_t start,
    size_t end) {
  const std::string key = "\"" + field + "\"";
  const size_t keyPosition = json.find(key, start);
  if (keyPosition == std::string::npos || keyPosition >= end) return std::nullopt;
  if (json.find(key, keyPosition + key.size()) < end) return std::nullopt;
  size_t position = keyPosition + key.size();
  while (position < end && (json[position] == ' ' || json[position] == '\t' ||
                            json[position] == '\r' || json[position] == '\n')) {
    ++position;
  }
  if (position >= end || json[position++] != ':') return std::nullopt;
  while (position < end && (json[position] == ' ' || json[position] == '\t' ||
                            json[position] == '\r' || json[position] == '\n')) {
    ++position;
  }
  if (position >= end || json[position++] != '"') return std::nullopt;
  const size_t valueStart = position;
  while (position < end && json[position] != '"') {
    if (json[position] == '\\' || static_cast<unsigned char>(json[position]) < 0x20) {
      return std::nullopt;
    }
    ++position;
  }
  if (position >= end) return std::nullopt;
  return json.substr(valueStart, position - valueStart);
}

std::optional<std::string> TargetIdFromResult(LPCWSTR result) {
  if (!result) return std::nullopt;
  const std::string json = ToUtf8(result);
  if (json.empty() || json.size() > 16 * 1024) return std::nullopt;
  const size_t targetInfoKey = json.find("\"targetInfo\"");
  if (targetInfoKey == std::string::npos) return std::nullopt;
  size_t objectStart = json.find('{', targetInfoKey);
  if (objectStart == std::string::npos) return std::nullopt;
  size_t objectEnd = objectStart + 1;
  int depth = 1;
  bool inString = false;
  bool escaped = false;
  for (; objectEnd < json.size() && depth > 0; ++objectEnd) {
    const char value = json[objectEnd];
    if (inString) {
      if (escaped) escaped = false;
      else if (value == '\\') escaped = true;
      else if (value == '"') inString = false;
    } else if (value == '"') {
      inString = true;
    } else if (value == '{') {
      ++depth;
    } else if (value == '}') {
      --depth;
    }
  }
  if (depth != 0) return std::nullopt;
  const auto targetId = ReadJsonStringField(json, "targetId", objectStart, objectEnd);
  const auto type = ReadJsonStringField(json, "type", objectStart, objectEnd);
  if (!targetId || !type || *type != "page" || targetId->size() != 32 ||
      !std::all_of(targetId->begin(), targetId->end(), [](unsigned char value) {
        return (value >= '0' && value <= '9') ||
               (value >= 'a' && value <= 'f') ||
               (value >= 'A' && value <= 'F');
      })) {
    return std::nullopt;
  }
  return targetId;
}

std::string GetFixtureDebugListenerStatus(UINT16 port, UINT32 browserProcessId) {
  if (port == 0 || browserProcessId == 0) return "unknown";
  ULONG tableSize = 0;
  DWORD result = GetExtendedTcpTable(nullptr, &tableSize, FALSE, AF_INET,
                                     TCP_TABLE_OWNER_PID_LISTENER, 0);
  if (result != ERROR_INSUFFICIENT_BUFFER && result != NO_ERROR) return "unknown";
  if (tableSize == 0) return "absent";
  std::vector<uint8_t> tableBytes(tableSize);
  result = GetExtendedTcpTable(tableBytes.data(), &tableSize, FALSE, AF_INET,
                               TCP_TABLE_OWNER_PID_LISTENER, 0);
  if (result != NO_ERROR) return "unknown";
  const auto* table = reinterpret_cast<const MIB_TCPTABLE_OWNER_PID*>(tableBytes.data());
  size_t matchingPortCount = 0;
  for (DWORD index = 0; index < table->dwNumEntries; ++index) {
    const auto& row = table->table[index];
    if (ntohs(static_cast<u_short>(row.dwLocalPort)) != port) continue;
    ++matchingPortCount;
    if (row.dwLocalAddr != htonl(INADDR_LOOPBACK) ||
        row.dwOwningPid != browserProcessId) {
      return "foreign";
    }
  }
  return matchingPortCount == 1 ? "owned"
      : matchingPortCount == 0 ? "absent" : "unknown";
}

struct CaptureViewportMetrics {
  int expectedWidth;
  int expectedHeight;
  int pngWidth;
  int pngHeight;
  std::optional<double> scaleFactor;
  std::optional<UINT> captureDpi;
  std::optional<double> rasterizationScale;
  std::optional<HRESULT> rasterizationScaleHresult;
  std::optional<int> controllerWidth;
  std::optional<int> controllerHeight;
  std::optional<HRESULT> controllerBoundsHresult;
};

std::wstring ToWide(const std::string& value) {
  if (value.empty()) return L"";
  const int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(),
                                        static_cast<int>(value.size()), nullptr, 0);
  if (count <= 0) return L"";
  std::wstring result(static_cast<size_t>(count), L'\0');
  MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(),
                      static_cast<int>(value.size()), result.data(), count);
  return result;
}

std::string ToUtf8(LPCWSTR value) {
  if (!value) return "";
  const int count = WideCharToMultiByte(CP_UTF8, 0, value, -1, nullptr, 0, nullptr, nullptr);
  if (count <= 1) return "";
  std::string result(static_cast<size_t>(count), '\0');
  WideCharToMultiByte(CP_UTF8, 0, value, -1, result.data(), count, nullptr, nullptr);
  result.resize(static_cast<size_t>(count - 1));
  return result;
}

bool EnsureHostClass() {
  static bool registered = false;
  if (registered) return true;
  WNDCLASSEXW windowClass{};
  windowClass.cbSize = sizeof(windowClass);
  windowClass.lpfnWndProc = DefWindowProcW;
  windowClass.hInstance = GetModuleHandleW(nullptr);
  windowClass.lpszClassName = kHostClass;
  windowClass.hbrBackground = static_cast<HBRUSH>(GetStockObject(WHITE_BRUSH));
  if (!RegisterClassExW(&windowClass) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) {
    return false;
  }
  registered = true;
  return true;
}

struct Pending {
  explicit Pending(Napi::Env env) : deferred(Napi::Promise::Deferred::New(env)) {}
  Napi::Promise::Deferred deferred;
  bool settled = false;
};

using PendingPtr = std::shared_ptr<Pending>;

template <typename F>
void InJs(Napi::Env env, F&& action) {
  Napi::HandleScope scope(env);
  Napi::AsyncContext context(env, "reference-browser-host");
  Napi::CallbackScope callbackScope(env, context);
  action();
}

void Resolve(const PendingPtr& pending, Napi::Value value) {
  if (!pending || pending->settled) return;
  pending->settled = true;
  pending->deferred.Resolve(value);
}

void Reject(const PendingPtr& pending, const char* message) {
  if (!pending || pending->settled) return;
  pending->settled = true;
  Napi::Env env = pending->deferred.Env();
  pending->deferred.Reject(Napi::Error::New(env, message).Value());
}

void RejectInJs(const PendingPtr& pending, const char* message) {
  if (!pending) return;
  InJs(pending->deferred.Env(), [&] { Reject(pending, message); });
}

std::string HresultText(HRESULT result) {
  char text[11]{};
  std::snprintf(text, sizeof(text), "0x%08lX",
                static_cast<unsigned long>(static_cast<uint32_t>(result)));
  return text;
}

HRESULT LastErrorHresult() {
  const DWORD error = GetLastError();
  return error ? HRESULT_FROM_WIN32(error) : E_FAIL;
}

std::string NativeFailureMessage(const char* phase, const char* step, HRESULT result,
                                 int webErrorStatus, int httpStatus) {
  std::string message = std::string("WebView2 phase=") + phase + " step=" + step +
                        " hresult=" + HresultText(result);
  if (webErrorStatus >= 0) message += " webErrorStatus=" + std::to_string(webErrorStatus);
  if (httpStatus >= 0) message += " httpStatus=" + std::to_string(httpStatus);
  return message;
}

std::string UriScheme(LPCWSTR uri) {
  if (!uri) return "";
  size_t length = 0;
  while (length < 16 && uri[length] && uri[length] != L':') ++length;
  if (length == 0 || length == 16 || uri[length] != L':') return "";
  std::string scheme;
  scheme.reserve(length);
  for (size_t index = 0; index < length; ++index) {
    const wchar_t value = uri[index];
    if (!((value >= L'A' && value <= L'Z') || (value >= L'a' && value <= L'z') ||
          (index > 0 && value >= L'0' && value <= L'9') ||
          (index > 0 && (value == L'+' || value == L'.' || value == L'-')))) {
      return "";
    }
    scheme.push_back(static_cast<char>(value >= L'A' && value <= L'Z'
        ? value - L'A' + L'a' : value));
  }
  return scheme;
}

std::string DataMimePrefix(LPCWSTR uri) {
  if (UriScheme(uri) != "data") return "";
  const wchar_t* metadata = uri + 5;
  size_t length = 0;
  while (length < 256 && metadata[length] && metadata[length] != L',') ++length;
  if (length == 256 || metadata[length] != L',') return "";
  size_t mimeLength = 0;
  while (mimeLength < length && metadata[mimeLength] != L';') ++mimeLength;
  if (mimeLength == 0 || mimeLength > 64) return "";
  size_t slashCount = 0;
  std::string mime;
  mime.reserve(mimeLength);
  for (size_t index = 0; index < mimeLength; ++index) {
    const wchar_t value = metadata[index];
    if (value == L'/') {
      if (index == 0 || index + 1 == mimeLength || ++slashCount > 1) return "";
    } else if (!((value >= L'A' && value <= L'Z') || (value >= L'a' && value <= L'z') ||
                 (value >= L'0' && value <= L'9') ||
                 value == L'!' || value == L'#' || value == L'$' || value == L'&' ||
                 value == L'^' || value == L'_' || value == L'.' || value == L'+' ||
                 value == L'-')) {
      return "";
    }
    mime.push_back(static_cast<char>(value >= L'A' && value <= L'Z'
        ? value - L'A' + L'a' : value));
  }
  return slashCount == 1 ? mime : "";
}

bool IsHttpAuthorUri(LPCWSTR uri) {
  if (!uri) return false;
  const std::wstring value(uri);
  return value.size() >= 8 && value.size() <= 8192 &&
      (value.compare(0, 8, L"https://") == 0 ||
       value.compare(0, 7, L"http://") == 0) &&
      value.find_first_of(L"\\\r\n") == std::wstring::npos;
}

bool IsPng(const uint8_t* data, size_t length, uint32_t* width, uint32_t* height) {
  static const uint8_t signature[] = {137, 80, 78, 71, 13, 10, 26, 10};
  if (!data || length < 24 || memcmp(data, signature, sizeof(signature)) != 0 ||
      memcmp(data + 12, "IHDR", 4) != 0) {
    return false;
  }
  *width = (static_cast<uint32_t>(data[16]) << 24) |
           (static_cast<uint32_t>(data[17]) << 16) |
           (static_cast<uint32_t>(data[18]) << 8) | data[19];
  *height = (static_cast<uint32_t>(data[20]) << 24) |
            (static_cast<uint32_t>(data[21]) << 16) |
            (static_cast<uint32_t>(data[22]) << 8) | data[23];
  return *width > 0 && *height > 0 && *width <= 32768 && *height <= 32768;
}

class ProcessWaitWorker final : public Napi::AsyncWorker {
 public:
  ProcessWaitWorker(Napi::Env env, HANDLE process, HANDLE browserExited, DWORD timeout, PendingPtr pending)
      : Napi::AsyncWorker(env), process_(process), browserExited_(browserExited),
        timeout_(timeout), pending_(std::move(pending)) {}

  ~ProcessWaitWorker() override {
    if (process_) CloseHandle(process_);
    if (browserExited_) CloseHandle(browserExited_);
  }

  void Execute() override {
    HANDLE handles[] = {process_, browserExited_};
    exited_ = WaitForMultipleObjects(2, handles, TRUE, timeout_) == WAIT_OBJECT_0;
  }

  void OnOK() override {
    Resolve(pending_, Napi::Boolean::New(Env(), exited_));
  }

  void OnError(const Napi::Error&) override {
    Resolve(pending_, Napi::Boolean::New(Env(), false));
  }

 private:
  HANDLE process_ = nullptr;
  HANDLE browserExited_ = nullptr;
  DWORD timeout_ = 0;
  bool exited_ = false;
  PendingPtr pending_;
};

class CaptureCompletionWorker final : public Napi::AsyncWorker {
 public:
  CaptureCompletionWorker(Napi::Env env, std::vector<uint8_t> bytes,
                          std::function<void(const std::vector<uint8_t>&, bool)> finish)
      : Napi::AsyncWorker(env), bytes_(std::move(bytes)), finish_(std::move(finish)) {}
  ~CaptureCompletionWorker() override {
    if (!bytes_.empty()) SecureZeroMemory(bytes_.data(), bytes_.size());
  }
  void Execute() override {}
  void OnOK() override { InJs(Env(), [&] { finish_(bytes_, true); }); }
  void OnError(const Napi::Error&) override { InJs(Env(), [&] { finish_(bytes_, false); }); }

 private:
  std::vector<uint8_t> bytes_;
  std::function<void(const std::vector<uint8_t>&, bool)> finish_;
};

}  // namespace

class WebView2Host final : public Napi::ObjectWrap<WebView2Host> {
 public:
  static Napi::Object Init(Napi::Env env, Napi::Object exports) {
    const auto constructor = DefineClass(env, "WebView2Host", {
      InstanceMethod("init", &WebView2Host::InitWebView),
      InstanceMethod("loadFixture", &WebView2Host::LoadFixture),
      InstanceMethod("loadReferenceUrl", &WebView2Host::LoadReferenceUrl),
      InstanceMethod("navigateReferenceUrl", &WebView2Host::NavigateReferenceUrl),
      InstanceMethod("setBounds", &WebView2Host::SetBounds),
      InstanceMethod("setVisible", &WebView2Host::SetVisible),
      InstanceMethod("setManualInput", &WebView2Host::SetManualInput),
      InstanceMethod("focus", &WebView2Host::Focus),
      InstanceMethod("releaseFocus", &WebView2Host::ReleaseFocus),
      InstanceMethod("captureLocal", &WebView2Host::CaptureLocal),
      InstanceMethod("pageCollectorCapabilities", &WebView2Host::PageCollectorCapabilities),
      InstanceMethod("fixtureDebugIdentity", &WebView2Host::FixtureDebugIdentity),
      InstanceMethod("fixtureDebugListenerStatus", &WebView2Host::FixtureDebugListenerStatus),
      InstanceMethod("reportCaptureViewportMismatch", &WebView2Host::ReportCaptureViewportMismatch),
      InstanceMethod("state", &WebView2Host::State),
      InstanceMethod("onTabOut", &WebView2Host::OnTabOut),
      InstanceMethod("onProcessFailure", &WebView2Host::OnProcessFailure),
      InstanceMethod("onNavigationCompleted", &WebView2Host::OnNavigationCompleted),
      InstanceMethod("onPopupAdmission", &WebView2Host::OnPopupAdmission),
      InstanceMethod("onPopupChanged", &WebView2Host::OnPopupChanged),
      InstanceMethod("cancelPopupCreation", &WebView2Host::CancelPopupCreation),
      InstanceMethod("closePopup", &WebView2Host::ClosePopup),
      InstanceMethod("approvePopup", &WebView2Host::ApprovePopup),
      InstanceMethod("onDiagnostic", &WebView2Host::OnDiagnostic),
      InstanceMethod("close", &WebView2Host::Close),
      InstanceMethod("waitForProcessExit", &WebView2Host::WaitForProcessExit)
    });
    exports.Set("WebView2Host", constructor);
    exports.Set("runtimeVersion", Napi::Function::New(env, RuntimeVersion));
    return exports;
  }

  explicit WebView2Host(const Napi::CallbackInfo& info) : Napi::ObjectWrap<WebView2Host>(info) {
    Napi::Env env = info.Env();
    if (info.Length() < 2 || info.Length() > 3 ||
        !info[0].IsBuffer() || !info[1].IsString()) {
      Napi::TypeError::New(env, "Expected the native window handle and owned profile path.")
          .ThrowAsJavaScriptException();
      return;
    }
    const auto handle = info[0].As<Napi::Buffer<uint8_t>>();
    if (handle.Length() < sizeof(HWND)) {
      Napi::TypeError::New(env, "The native window handle is invalid.").ThrowAsJavaScriptException();
      return;
    }
    parent_ = *reinterpret_cast<HWND*>(handle.Data());
    userDataFolder_ = ToWide(info[1].As<Napi::String>().Utf8Value());
    if (!parent_ || userDataFolder_.empty()) {
      Napi::TypeError::New(env, "The native window handle or owned profile path is invalid.")
          .ThrowAsJavaScriptException();
      return;
    }
    if (info.Length() == 3) {
      if (!info[2].IsObject() || info[2].IsArray()) {
        Napi::TypeError::New(env, "The fixture debugging option is invalid.")
            .ThrowAsJavaScriptException();
        return;
      }
      const auto options = info[2].As<Napi::Object>();
      const auto optionKeys = options.GetPropertyNames();
      if (optionKeys.Length() != 1 || !optionKeys.Get(uint32_t{0}).IsString()) {
        Napi::TypeError::New(env, "The fixture debugging option is invalid.")
            .ThrowAsJavaScriptException();
        return;
      }
      const std::string optionName = optionKeys.Get(uint32_t{0}).As<Napi::String>().Utf8Value();
      if (optionName == "authorReference") {
        const Napi::Value authorValue = options.Get("authorReference");
        if (!authorValue.IsBoolean() || !authorValue.As<Napi::Boolean>().Value()) {
          Napi::TypeError::New(env, "The author reference option is invalid.")
              .ThrowAsJavaScriptException();
          return;
        }
        authorReferenceEnabled_ = true;
      } else if (optionName == "fixtureDebugging") {
        const Napi::Value debuggingValue = options.Get("fixtureDebugging");
        if (!debuggingValue.IsObject() || debuggingValue.IsArray()) {
          Napi::TypeError::New(env, "The fixture debugging option is invalid.")
              .ThrowAsJavaScriptException();
          return;
        }
        const auto debugging = debuggingValue.As<Napi::Object>();
        const auto debuggingKeys = debugging.GetPropertyNames();
        const Napi::Value portValue = debugging.Get("port");
        if (debuggingKeys.Length() != 1 ||
            !debuggingKeys.Get(uint32_t{0}).IsString() ||
            debuggingKeys.Get(uint32_t{0}).As<Napi::String>().Utf8Value() != "port" ||
            !portValue.IsNumber()) {
          Napi::TypeError::New(env, "The fixture debugging option is invalid.")
              .ThrowAsJavaScriptException();
          return;
        }
        const double port = portValue.As<Napi::Number>().DoubleValue();
        if (!std::isfinite(port) || std::floor(port) != port || port < 1 || port > 65535) {
          Napi::RangeError::New(env, "The fixture debugging port is invalid.")
              .ThrowAsJavaScriptException();
          return;
        }
        fixtureDebuggingEnabled_ = true;
        fixtureDebugPort_ = static_cast<UINT16>(port);
      } else {
        Napi::TypeError::New(env, "The browser mode option is invalid.")
            .ThrowAsJavaScriptException();
        return;
      }
    }
    if (fixtureDebuggingEnabled_ && authorReferenceEnabled_) {
      Napi::TypeError::New(env, "Web browsing cannot use fixture debugging.")
          .ThrowAsJavaScriptException();
      return;
    }
  }

  ~WebView2Host() override {
    CloseNative();
    MaybeUninitializeCom();
  }

 private:
  void EmitDiagnostic(const char* phase, const char* step, std::optional<HRESULT> result,
                      const std::string& uriScheme = "", const std::string& mimePrefix = "",
                      int webErrorStatus = -1, int httpStatus = -1,
                      const CaptureViewportMetrics* viewport = nullptr) {
    if (!diagnostic_) return;
    Napi::Env env = diagnostic_.Env();
    InJs(env, [&] {
      Napi::Object event = Napi::Object::New(env);
      event.Set("phase", Napi::String::New(env, phase));
      event.Set("step", Napi::String::New(env, step));
      event.Set("hresult", result
          ? Napi::Value(Napi::String::New(env, HresultText(*result)))
          : Napi::Value(env.Null()));
      event.Set("cancelledUriScheme", uriScheme.empty()
          ? Napi::Value(env.Null()) : Napi::Value(Napi::String::New(env, uriScheme)));
      event.Set("mimePrefix", mimePrefix.empty()
          ? Napi::Value(env.Null()) : Napi::Value(Napi::String::New(env, mimePrefix)));
      event.Set("webErrorStatus", webErrorStatus < 0
          ? Napi::Value(env.Null()) : Napi::Value(Napi::Number::New(env, webErrorStatus)));
      event.Set("httpStatus", httpStatus < 0
          ? Napi::Value(env.Null()) : Napi::Value(Napi::Number::New(env, httpStatus)));
      if (viewport) {
        event.Set("expectedWidth", Napi::Number::New(env, viewport->expectedWidth));
        event.Set("expectedHeight", Napi::Number::New(env, viewport->expectedHeight));
        event.Set("pngWidth", Napi::Number::New(env, viewport->pngWidth));
        event.Set("pngHeight", Napi::Number::New(env, viewport->pngHeight));
        event.Set("scaleFactor", viewport->scaleFactor
            ? Napi::Value(Napi::Number::New(env, *viewport->scaleFactor))
            : Napi::Value(env.Null()));
        event.Set("captureDpi", viewport->captureDpi
            ? Napi::Value(Napi::Number::New(env, *viewport->captureDpi))
            : Napi::Value(env.Null()));
        event.Set("rasterizationScale", viewport->rasterizationScale
            ? Napi::Value(Napi::Number::New(env, *viewport->rasterizationScale))
            : Napi::Value(env.Null()));
        event.Set("rasterizationScaleHresult", viewport->rasterizationScaleHresult
            ? Napi::Value(Napi::String::New(env, HresultText(*viewport->rasterizationScaleHresult)))
            : Napi::Value(env.Null()));
        event.Set("controllerWidth", viewport->controllerWidth
            ? Napi::Value(Napi::Number::New(env, *viewport->controllerWidth))
            : Napi::Value(env.Null()));
        event.Set("controllerHeight", viewport->controllerHeight
            ? Napi::Value(Napi::Number::New(env, *viewport->controllerHeight))
            : Napi::Value(env.Null()));
        event.Set("controllerBoundsHresult", viewport->controllerBoundsHresult
            ? Napi::Value(Napi::String::New(env, HresultText(*viewport->controllerBoundsHresult)))
            : Napi::Value(env.Null()));
      }
      diagnostic_.Call({event});
    });
  }

  void RejectNative(const PendingPtr& pending, const char* phase, const char* step,
                    HRESULT result, int webErrorStatus = -1, int httpStatus = -1) {
    EmitDiagnostic(phase, step, result, "", "", webErrorStatus, httpStatus);
    const std::string message =
        NativeFailureMessage(phase, step, result, webErrorStatus, httpStatus);
    RejectInJs(pending, message.c_str());
  }

  Napi::Value ThrowNative(Napi::Env env, const char* phase, const char* step, HRESULT result) {
    EmitDiagnostic(phase, step, result);
    Napi::Error::New(env, NativeFailureMessage(phase, step, result, -1, -1))
        .ThrowAsJavaScriptException();
    return env.Undefined();
  }

  HRESULT FailAt(const char* step, HRESULT result) {
    if (FAILED(result)) failureStep_ = step;
    return result;
  }

  static Napi::Value RuntimeVersion(const Napi::CallbackInfo& info) {
    LPWSTR version = nullptr;
    const HRESULT result = GetAvailableCoreWebView2BrowserVersionString(nullptr, &version);
    if (FAILED(result) || !version) return info.Env().Null();
    const std::string value = ToUtf8(version);
    CoTaskMemFree(version);
    return value.empty() ? info.Env().Null() : Napi::String::New(info.Env(), value);
  }

  Napi::Value InitWebView(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 0 || closed_ || initPending_) {
      Napi::TypeError::New(env, "The browser cannot be initialized in its current state.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }
    const HRESULT comResult = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    if (FAILED(comResult)) {
      return ThrowNative(env, "init", "initialize-com", comResult);
    }
    comInitialized_ = true;
    if (!parent_) {
      MaybeUninitializeCom();
      return ThrowNative(env, "init", "validate-parent-window", E_HANDLE);
    }
    if (!IsWindow(parent_)) {
      MaybeUninitializeCom();
      return ThrowNative(env, "init", "validate-parent-window",
                         HRESULT_FROM_WIN32(ERROR_INVALID_WINDOW_HANDLE));
    }
    DWORD parentProcessId = 0;
    const DWORD parentThreadId = GetWindowThreadProcessId(parent_, &parentProcessId);
    if (parentThreadId != GetCurrentThreadId() ||
        parentProcessId != GetCurrentProcessId()) {
      MaybeUninitializeCom();
      return ThrowNative(env, "init", "validate-parent-thread", E_ACCESSDENIED);
    }
    if (!EnsureHostClass()) {
      const DWORD error = GetLastError();
      MaybeUninitializeCom();
      return ThrowNative(env, "init", "register-host-class",
                         error ? HRESULT_FROM_WIN32(error) : E_FAIL);
    }

    hostWindow_ = CreateWindowExW(
        0, kHostClass, L"", WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
        0, 0, 0, 0, parent_, nullptr, GetModuleHandleW(nullptr), nullptr);
    if (!hostWindow_) {
      const DWORD error = GetLastError();
      MaybeUninitializeCom();
      return ThrowNative(env, "init", "create-child-window",
                         error ? HRESULT_FROM_WIN32(error) : E_FAIL);
    }
    inputGateThreadId_ = GetCurrentThreadId();
    EnableWindow(hostWindow_, FALSE);
    if (IsWindowEnabled(hostWindow_)) {
      DestroyWindow(hostWindow_);
      hostWindow_ = nullptr;
      MaybeUninitializeCom();
      return ThrowNative(env, "init", "disable-initial-input",
                         E_FAIL);
    }

    initPending_ = std::make_shared<Pending>(env);
    Ref();
    initRefHeld_ = true;
    const Napi::Promise promise = initPending_->deferred.Promise();
    auto options = Make<CoreWebView2EnvironmentOptions>();
    options->put_AllowSingleSignOnUsingOSPrimaryAccount(FALSE);
    if (fixtureDebuggingEnabled_) {
      const std::wstring browserArguments = L"--remote-debugging-port=" +
          std::to_wstring(fixtureDebugPort_);
      const HRESULT argumentResult =
          options->put_AdditionalBrowserArguments(browserArguments.c_str());
      if (FAILED(argumentResult)) {
        RejectNative(initPending_, "init", "set-fixture-debugging-port", argumentResult);
        FinishInitRef();
        return promise;
      }
    }
    const HRESULT result = CreateCoreWebView2EnvironmentWithOptions(
        nullptr, userDataFolder_.c_str(), options.Get(),
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [this, env](HRESULT status, ICoreWebView2Environment* environment) -> HRESULT {
              if (closed_) {
                FinishInitRef();
                return S_OK;
              }
              if (FAILED(status) || !environment) {
                RejectNative(initPending_, "init", "create-environment",
                             FAILED(status) ? status : E_FAIL);
                FinishInitRef();
                return S_OK;
              }
              environment_ = environment;
              const HRESULT exitResult = TrackBrowserEnvironment();
              if (FAILED(exitResult)) {
                RejectNative(initPending_, "init", "track-browser-environment", exitResult);
                FinishInitRef();
                return S_OK;
              }
              const HRESULT createResult = environment_->CreateCoreWebView2Controller(
                  hostWindow_,
                  Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                      [this, env](HRESULT controllerStatus, ICoreWebView2Controller* controller) -> HRESULT {
                        if (closed_) {
                            if (controller) {
                              ComPtr<ICoreWebView2> lateView;
                              if (SUCCEEDED(controller->get_CoreWebView2(&lateView)) && lateView) {
                                TrackBrowserProcess(lateView.Get());
                              }
                              controller->Close();
                            }
                            FinishInitRef();
                            return S_OK;
                          }
                        if (FAILED(controllerStatus) || !controller) {
                            RejectNative(initPending_, "init", "create-controller",
                                         FAILED(controllerStatus) ? controllerStatus : E_FAIL);
                            FinishInitRef();
                            return S_OK;
                          }
                          controller_ = controller;
                          HWND controllerParentWindow = nullptr;
                          HRESULT setupResult = FailAt(
                              "get-controller-parent-window",
                              controller_->get_ParentWindow(&controllerParentWindow));
                          if (SUCCEEDED(setupResult) &&
                              !IsOwnedControllerHost(controllerParentWindow)) {
                            setupResult = FailAt("attest-controller-parent", E_ACCESSDENIED);
                          }
                          if (SUCCEEDED(setupResult)) inputGateReady_ = true;
                          if (SUCCEEDED(setupResult)) setupResult = FailAt(
                              "get-webview", controller_->get_CoreWebView2(&webView_));
                          if (SUCCEEDED(setupResult) && webView_) {
                            setupResult = FailAt("track-browser-process", TrackBrowserProcess(webView_.Get()));
                          } else if (SUCCEEDED(setupResult)) {
                            setupResult = FailAt("get-webview", E_FAIL);
                          }
                          if (SUCCEEDED(setupResult)) setupResult = InstallPolicy();
                          if (FAILED(setupResult)) {
                            RejectNative(initPending_, "init", failureStep_, setupResult);
                            FinishInitRef();
                            return S_OK;
                        }
                        Napi::Env callbackEnv = initPending_->deferred.Env();
                        InJs(callbackEnv, [&] {
                          auto state = StateObject(callbackEnv);
                          Resolve(initPending_, state);
                        });
                        initPending_.reset();
                        FinishInitRef();
                        return S_OK;
                      }).Get());
              if (FAILED(createResult)) {
                RejectNative(initPending_, "init", "start-controller", createResult);
                FinishInitRef();
              }
              return S_OK;
            }).Get());
    if (FAILED(result)) {
      RejectNative(initPending_, "init", "start-environment", result);
      FinishInitRef();
      return promise;
    }
    return promise;
  }

  HRESULT InstallPolicy() {
    failureStep_ = "get-settings";
    ComPtr<ICoreWebView2Settings> settings;
    HRESULT result = webView_->get_Settings(&settings);
    if (FAILED(result)) return result;
    if (FAILED(result = FailAt("set-script-policy",
                               settings->put_IsScriptEnabled(
                                   authorReferenceEnabled_ ? TRUE : FALSE))) ||
        FAILED(result = FailAt("disable-web-message", settings->put_IsWebMessageEnabled(FALSE))) ||
        FAILED(result = FailAt("disable-devtools", settings->put_AreDevToolsEnabled(FALSE))) ||
        FAILED(result = FailAt("disable-context-menu", settings->put_AreDefaultContextMenusEnabled(FALSE))) ||
        FAILED(result = FailAt("disable-status-bar", settings->put_IsStatusBarEnabled(FALSE)))) {
      return result;
    }
    ComPtr<ICoreWebView2Settings2> settings2;
    if (FAILED(result = FailAt("query-host-object-settings", settings.As(&settings2))) ||
        FAILED(result = FailAt("disable-host-objects", settings2->put_AreHostObjectsAllowed(FALSE)))) {
      return result;
    }
    result = FailAt("create-blocked-response", environment_->CreateWebResourceResponse(
        nullptr, 403, L"Blocked", L"Content-Length: 0\r\n", &blockedResponse_));
    if (FAILED(result)) return result;
    if (!blockedResponse_) return FailAt("create-blocked-response", E_FAIL);
    result = FailAt("add-all-resource-filter", webView_->AddWebResourceRequestedFilter(
        L"*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL));
    if (FAILED(result)) return result;
    failureStep_ = "register-navigation-starting";
    result = webView_->add_NavigationStarting(
        Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
              LPWSTR uri = nullptr;
              const HRESULT uriResult = args->get_Uri(&uri);
              const bool fixtureNavigation = SUCCEEDED(uriResult) && uri &&
                  !authorReferenceEnabled_ && loadPending_ && !initialNavigationSeen_ &&
                  (wcscmp(uri, L"about:blank") == 0 ||
                   (UriScheme(uri) == "data" && DataMimePrefix(uri) == "text/html"));
              const bool authorNavigation = authorReferenceEnabled_ &&
                  SUCCEEDED(uriResult) && IsHttpAuthorUri(uri);
              const bool allow = SUCCEEDED(uriResult) && uri &&
                  (fixtureNavigation || authorNavigation);
              if (allow) {
                initialNavigationSeen_ = true;
                if (authorReferenceEnabled_) {
                  UINT64 navigationId = 0;
                  hasNavigationId_ = SUCCEEDED(args->get_NavigationId(&navigationId));
                  if (hasNavigationId_) navigationId_ = navigationId;
                  navigationRequested_ = false;
                  ++navigationGeneration_;
                  navigationPending_ = true;
                  navigationError_ = -1;
                }
                CoTaskMemFree(uri);
                return S_OK;
              }
              const std::string scheme = UriScheme(uri);
              const std::string mimePrefix = DataMimePrefix(uri);
              const HRESULT cancelResult = args->put_Cancel(TRUE);
              EmitDiagnostic("load", FAILED(uriResult) ? "read-navigation-uri" : "cancel-navigation",
                             FAILED(uriResult) ? uriResult : cancelResult, scheme, mimePrefix);
              CoTaskMemFree(uri);
              if (FAILED(cancelResult) && loadPending_) {
                PendingPtr pending = loadPending_;
                RejectNative(pending, "load", "cancel-navigation", cancelResult);
                loadPending_.reset();
                FinishLoadRef();
              }
              return cancelResult;
            }).Get(), &navigationToken_);
    if (FAILED(result)) return result;
    hasNavigationToken_ = true;

    failureStep_ = "register-frame-navigation-starting";
    result = webView_->add_FrameNavigationStarting(
        Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
              LPWSTR uri = nullptr;
              const HRESULT uriResult = args->get_Uri(&uri);
              if (authorReferenceEnabled_ && SUCCEEDED(uriResult) &&
                  IsHttpAuthorUri(uri)) {
                CoTaskMemFree(uri);
                return S_OK;
              }
              const std::string scheme = UriScheme(uri);
              const std::string mimePrefix = DataMimePrefix(uri);
              const HRESULT cancelResult = args->put_Cancel(TRUE);
              EmitDiagnostic("load", FAILED(uriResult) ? "read-frame-uri" : "cancel-frame-navigation",
                             FAILED(uriResult) ? uriResult : cancelResult, scheme, mimePrefix);
              CoTaskMemFree(uri);
              return cancelResult;
            }).Get(), &frameNavigationToken_);
    if (FAILED(result)) return result;
    hasFrameNavigationToken_ = true;

    failureStep_ = "register-navigation-completed";
    result = webView_->add_NavigationCompleted(
        Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs* args) -> HRESULT {
              if (authorReferenceEnabled_) {
                UINT64 navigationId = 0;
                if (navigationRequested_ || !hasNavigationId_ ||
                    FAILED(args->get_NavigationId(&navigationId)) || navigationId != navigationId_) {
                  return S_OK;
                }
              }
              BOOL succeeded = FALSE;
              HRESULT statusResult = args->get_IsSuccess(&succeeded);
              COREWEBVIEW2_WEB_ERROR_STATUS webError = COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
              const HRESULT webErrorResult = args->get_WebErrorStatus(&webError);
              navigationPending_ = false;
              navigationError_ = FAILED(statusResult) || FAILED(webErrorResult) || !succeeded
                  ? (SUCCEEDED(webErrorResult) ? static_cast<int>(webError) : 0) : -1;
              if (!loadPending_) {
                if (authorReferenceEnabled_ && SUCCEEDED(statusResult) &&
                    SUCCEEDED(webErrorResult) && succeeded) {
                  loaded_ = true;
                } else if (authorReferenceEnabled_) {
                  loaded_ = false;
                }
                if (navigationCompleted_) {
                  Napi::Env env = Env();
                  InJs(env, [&] { navigationCompleted_.Call({}); });
                }
                return S_OK;
              }
              Napi::Env env = loadPending_->deferred.Env();
              if (FAILED(statusResult) || FAILED(webErrorResult) ||
                  !succeeded || !initialNavigationSeen_) {
                const HRESULT failure = FAILED(statusResult) ? statusResult
                    : FAILED(webErrorResult) ? webErrorResult : S_OK;
                RejectNative(loadPending_, "load", "navigation-completed", failure,
                             SUCCEEDED(webErrorResult) ? static_cast<int>(webError) : -1,
                             lastHttpStatus_);
              } else {
                InJs(env, [&] {
                  loaded_ = true;
                  Resolve(loadPending_, Napi::Boolean::New(env, true));
                });
              }
              loadPending_.reset();
              FinishLoadRef();
              return S_OK;
            }).Get(), &navigationCompletedToken_);
    if (FAILED(result)) return result;
    hasNavigationCompletedToken_ = true;

    failureStep_ = "query-response-events";
    result = webView_.As(&webView2_);
    if (FAILED(result)) return result;
    failureStep_ = "register-response-received";
    result = webView2_->add_WebResourceResponseReceived(
        Callback<ICoreWebView2WebResourceResponseReceivedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2WebResourceResponseReceivedEventArgs* args) -> HRESULT {
              ComPtr<ICoreWebView2WebResourceResponseView> response;
              HRESULT responseResult = args->get_Response(&response);
              if (FAILED(responseResult) || !response) {
                EmitDiagnostic("load", "read-http-response",
                               FAILED(responseResult) ? responseResult : E_FAIL);
                return S_OK;
              }
              int statusCode = 0;
              responseResult = response->get_StatusCode(&statusCode);
              if (FAILED(responseResult)) {
                EmitDiagnostic("load", "read-http-status", responseResult);
                return S_OK;
              }
              lastHttpStatus_ = static_cast<int>(statusCode);
              return S_OK;
            }).Get(), &responseReceivedToken_);
    if (FAILED(result)) return result;
    hasResponseReceivedToken_ = true;

    failureStep_ = "register-web-resource-requested";
    result = webView_->add_WebResourceRequested(
        Callback<ICoreWebView2WebResourceRequestedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
              if (authorReferenceEnabled_) return S_OK;
              const HRESULT responseResult = blockedResponse_
                  ? args->put_Response(blockedResponse_.Get()) : E_FAIL;
              if (FAILED(responseResult)) {
                EmitDiagnostic("load", "block-web-resource", responseResult);
              }
              return responseResult;
            }).Get(), &resourceToken_);
    if (FAILED(result)) return result;
    hasResourceToken_ = true;

    failureStep_ = "register-permission-requested";
    result = webView_->add_PermissionRequested(
        Callback<ICoreWebView2PermissionRequestedEventHandler>(
            [](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* args) -> HRESULT {
              return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
            }).Get(), &permissionToken_);
    if (FAILED(result)) return result;
    hasPermissionToken_ = true;

    failureStep_ = "register-new-window-requested";
    result = webView_->add_NewWindowRequested(
        Callback<ICoreWebView2NewWindowRequestedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
              return RequestPopup(args);
            }).Get(), &newWindowToken_);
    if (FAILED(result)) return result;
    hasNewWindowToken_ = true;

    failureStep_ = "register-process-failed";
    result = webView_->add_ProcessFailed(
        Callback<ICoreWebView2ProcessFailedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs*) -> HRESULT {
              processFailed_ = true;
              loaded_ = false;
              if (!SetNativeManualInput(false)) inputGateReady_ = false;
              if (hostWindow_ && IsWindow(hostWindow_)) ShowWindow(hostWindow_, SW_HIDE);
              if (controller_) controller_->put_IsVisible(FALSE);
              Napi::Env env = Env();
              InJs(env, [&] {
                Reject(loadPending_, "The browser process failed.");
                Reject(capturePending_, "The browser process failed.");
                Reject(fixtureIdentityPending_, "The fixture target identity is unavailable.");
              });
              loadPending_.reset();
              FinishLoadRef();
              if (processFailure_) {
                InJs(env, [&] { processFailure_.Call({}); });
              }
              return S_OK;
            }).Get(), &processFailedToken_);
    if (FAILED(result)) return result;
    hasProcessFailedToken_ = true;

    failureStep_ = "register-move-focus-requested";
    result = controller_->add_MoveFocusRequested(
        Callback<ICoreWebView2MoveFocusRequestedEventHandler>(
            [this](ICoreWebView2Controller*, ICoreWebView2MoveFocusRequestedEventArgs* args) -> HRESULT {
              return HandleMoveFocusRequested(args);
            }).Get(), &moveFocusToken_);
    if (FAILED(result)) return result;
    hasMoveFocusToken_ = true;

    failureStep_ = "query-download-api";
    result = webView_.As(&webView4_);
    if (FAILED(result)) return result;
    failureStep_ = "register-download-starting";
    result = webView4_->add_DownloadStarting(
        Callback<ICoreWebView2DownloadStartingEventHandler>(
            [](ICoreWebView2*, ICoreWebView2DownloadStartingEventArgs* args) -> HRESULT {
              return args->put_Cancel(TRUE);
            }).Get(), &downloadToken_);
    if (FAILED(result)) return result;
    hasDownloadToken_ = true;

    failureStep_ = "query-certificate-api";
    result = webView_.As(&webView14_);
    if (FAILED(result)) return result;
    failureStep_ = "register-certificate-error";
    result = webView14_->add_ServerCertificateErrorDetected(
        Callback<ICoreWebView2ServerCertificateErrorDetectedEventHandler>(
            [](ICoreWebView2*, ICoreWebView2ServerCertificateErrorDetectedEventArgs* args) -> HRESULT {
              return args->put_Action(COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL);
            }).Get(), &certificateToken_);
    if (FAILED(result)) return result;
    hasCertificateToken_ = true;

    failureStep_ = "query-external-uri-api";
    result = webView_.As(&webView18_);
    if (FAILED(result)) return result;
    failureStep_ = "register-external-uri";
    result = webView18_->add_LaunchingExternalUriScheme(
        Callback<ICoreWebView2LaunchingExternalUriSchemeEventHandler>(
            [](ICoreWebView2*, ICoreWebView2LaunchingExternalUriSchemeEventArgs* args) -> HRESULT {
              return args->put_Cancel(TRUE);
            }).Get(), &externalSchemeToken_);
    if (FAILED(result)) return result;
    hasExternalSchemeToken_ = true;

    failureStep_ = "set-initial-bounds";
    RECT bounds{0, 0, width_, height_};
    if (FAILED(result = FailAt("set-initial-bounds", controller_->put_Bounds(bounds))) ||
        FAILED(result = FailAt("hide-initial-view", controller_->put_IsVisible(FALSE)))) {
      return result;
    }
    return FailAt("update-rasterization-scale", UpdateRasterizationScale());
  }

  bool PopupAdmitted(const char* phase) {
    if (!popupAdmission_) return false;
    bool admitted = false;
    Napi::Env env = popupAdmission_.Env();
    InJs(env, [&] {
      Napi::Value result = popupAdmission_.Call({Napi::String::New(env, phase)});
      if (!env.IsExceptionPending() && result.IsBoolean()) {
        admitted = result.As<Napi::Boolean>().Value();
      }
      if (env.IsExceptionPending()) env.GetAndClearPendingException();
    });
    return admitted;
  }

  void NotifyPopup() {
    if (!popupChanged_) return;
    Napi::Env env = popupChanged_.Env();
    InJs(env, [&] {
      popupChanged_.Call({});
      if (env.IsExceptionPending()) env.GetAndClearPendingException();
    });
  }

  void FailPopupHost() {
    popupUncertain_ = true;
    if (hostWindow_ && IsWindow(hostWindow_)) {
      EnableWindow(hostWindow_, FALSE);
      ShowWindow(hostWindow_, SW_HIDE);
    }
    manualInputEnabled_ = false;
    if (processFailure_) {
      Napi::Env env = processFailure_.Env();
      InJs(env, [&] { processFailure_.Call({}); });
    }
  }

  bool ShowHostWindow() {
    if (!SetWindowPos(hostWindow_, HWND_TOP, 0, 0, 0, 0,
                      SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)) return false;
    ShowWindow(hostWindow_, SW_SHOWNA);
    return true;
  }

  bool CompletePopupDeferral() {
    if (!popupDeferral_) return true;
    const HRESULT result = popupDeferral_->Complete();
    popupDeferral_.Reset();
    popupRequest_.Reset();
    if (FAILED(result)) {
      FailPopupHost();
      return false;
    }
    return true;
  }

  void FinishPopupCreation() {
    popupPending_ = false;
    popupPhase_.clear();
    for (const auto& pending : popupDrainWaiters_) {
      Napi::Env env = pending->deferred.Env();
      InJs(env, [&] { Resolve(pending, Napi::Boolean::New(env, !popupUncertain_)); });
    }
    popupDrainWaiters_.clear();
    NotifyPopup();
    if (popupRefHeld_) {
      popupRefHeld_ = false;
      Unref();
    }
  }

  HRESULT RequestPopup(ICoreWebView2NewWindowRequestedEventArgs* args) {
    HRESULT result = args->put_Handled(TRUE);
    if (FAILED(result)) {
      FailPopupHost();
      return result;
    }
    if (popupPending_ || popupController_) {
      popupNotice_ = "limit";
      NotifyPopup();
      return S_OK;
    }
    if (!authorReferenceEnabled_ || closed_ || processFailed_ || popupUncertain_ ||
        !loaded_ || !manualInputEnabled_ || !inputGateReady_ ||
        !hostWindow_ || !IsWindowVisible(hostWindow_) || !IsControllerParentOwned() ||
        !PopupAdmitted("start")) return S_OK;

    ComPtr<ICoreWebView2Deferral> deferral;
    result = args->GetDeferral(&deferral);
    if (FAILED(result) || !deferral) {
      popupNotice_ = "failed";
      NotifyPopup();
      return S_OK;
    }
    popupRequest_ = args;
    popupDeferral_ = deferral;
    popupPending_ = true;
    popupCancelled_ = false;
    popupNavigated_ = false;
    popupNotice_.clear();
    ++popupGeneration_;
    Ref();
    popupRefHeld_ = true;
    if (!SetNativeManualInput(false) || FAILED(controller_->put_IsVisible(FALSE))) {
      CompletePopupDeferral();
      FailPopupHost();
      FinishPopupCreation();
      return S_OK;
    }
    ShowWindow(hostWindow_, SW_HIDE);
    NotifyPopup();
    popupPhase_ = "authorize";
    NotifyPopup();
    return S_OK;
  }

  void PopupCreationFailed(ICoreWebView2Controller* created) {
    if (popupController_) {
      if (!ClosePopupNative(false)) FailPopupHost();
    } else if (created && FAILED(created->Close())) {
      FailPopupHost();
    }
    CompletePopupDeferral();
    if (!popupCancelled_ && !closed_ && !processFailed_ && !popupUncertain_ &&
        PopupAdmitted("ready")) {
      popupNotice_ = "failed";
      if (!SetNativeManualInput(true) || FAILED(controller_->put_IsVisible(TRUE)) ||
          !ShowHostWindow()) {
        FailPopupHost();
      }
    }
    FinishPopupCreation();
  }

  Napi::Value ApprovePopup(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 2 || !info[0].IsString() || !info[1].IsString() ||
        info[0].As<Napi::String>().Utf8Value() != std::to_string(popupGeneration_) ||
        info[1].As<Napi::String>().Utf8Value() != popupPhase_ || !popupPending_ ||
        popupCancelled_ || closed_ || processFailed_ || !PopupAdmitted("ready")) {
      return Napi::Boolean::New(env, false);
    }
    if (popupPhase_ == "authorize") {
      popupPhase_ = "creating";
      const HRESULT result = environment_->CreateCoreWebView2Controller(
          hostWindow_, Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
              [this](HRESULT status, ICoreWebView2Controller* created) -> HRESULT {
                HRESULT setup = status;
                if (SUCCEEDED(setup) && (!created || popupCancelled_ || closed_ || processFailed_ ||
                    !PopupAdmitted("ready"))) setup = E_ABORT;
                if (SUCCEEDED(setup)) {
                  popupController_ = created;
                  setup = popupController_->put_IsVisible(FALSE);
                }
                HWND parent = nullptr;
                if (SUCCEEDED(setup)) setup = popupController_->get_ParentWindow(&parent);
                if (SUCCEEDED(setup) && !IsOwnedControllerHost(parent)) setup = E_ACCESSDENIED;
                if (SUCCEEDED(setup)) setup = popupController_->get_CoreWebView2(&popupWebView_);
                if (SUCCEEDED(setup) && !popupWebView_) setup = E_FAIL;
                if (SUCCEEDED(setup)) setup = InstallPopupPolicy();
                if (SUCCEEDED(setup)) {
                  popupPhase_ = "attach";
                  NotifyPopup();
                } else {
                  PopupCreationFailed(created);
                }
                return S_OK;
              }).Get());
      if (FAILED(result)) PopupCreationFailed(nullptr);
      return Napi::Boolean::New(env, SUCCEEDED(result));
    }
    if (popupPhase_ != "attach") return Napi::Boolean::New(env, false);
    popupPhase_ = "attaching";
    HRESULT result = popupRequest_->put_NewWindow(popupWebView_.Get());
    if (SUCCEEDED(result) && !CompletePopupDeferral()) result = E_FAIL;
    if (SUCCEEDED(result) && (!popupController_ || popupCancelled_ || closed_ ||
        processFailed_ || !PopupAdmitted("ready"))) result = E_ABORT;
    if (SUCCEEDED(result) && !SetNativeManualInput(true)) result = E_FAIL;
    if (SUCCEEDED(result)) result = popupController_->put_IsVisible(TRUE);
    if (SUCCEEDED(result) && !ShowHostWindow()) result = E_FAIL;
    if (SUCCEEDED(result)) {
      FinishPopupCreation();
    } else {
      PopupCreationFailed(nullptr);
    }
    return Napi::Boolean::New(env, SUCCEEDED(result));
  }

  HRESULT HandleMoveFocusRequested(ICoreWebView2MoveFocusRequestedEventArgs* args) {
    COREWEBVIEW2_MOVE_FOCUS_REASON reason = COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC;
    args->get_Reason(&reason);
    args->put_Handled(TRUE);
    SetFocus(parent_);
    if (tabOut_ && (reason == COREWEBVIEW2_MOVE_FOCUS_REASON_NEXT ||
                    reason == COREWEBVIEW2_MOVE_FOCUS_REASON_PREVIOUS)) {
      Napi::Env env = tabOut_.Env();
      InJs(env, [&] {
        const char* direction = reason == COREWEBVIEW2_MOVE_FOCUS_REASON_NEXT ? "next" : "previous";
        tabOut_.Call({Napi::String::New(env, direction)});
      });
    }
    return S_OK;
  }

  HRESULT InstallPopupPolicy() {
    ComPtr<ICoreWebView2Settings> settings;
    HRESULT result = popupWebView_->get_Settings(&settings);
    if (SUCCEEDED(result)) result = settings->put_IsScriptEnabled(TRUE);
    if (SUCCEEDED(result)) result = settings->put_IsWebMessageEnabled(FALSE);
    if (SUCCEEDED(result)) result = settings->put_AreDevToolsEnabled(FALSE);
    if (SUCCEEDED(result)) result = settings->put_AreDefaultContextMenusEnabled(FALSE);
    if (SUCCEEDED(result)) result = settings->put_IsStatusBarEnabled(FALSE);
    ComPtr<ICoreWebView2Settings2> settings2;
    if (SUCCEEDED(result)) result = settings.As(&settings2);
    if (SUCCEEDED(result)) result = settings2->put_AreHostObjectsAllowed(FALSE);
    if (FAILED(result)) return result;

    result = popupWebView_->add_NavigationStarting(
        Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* event) -> HRESULT {
              LPWSTR uri = nullptr;
              const HRESULT hr = event->get_Uri(&uri);
              const bool allow = SUCCEEDED(hr) && uri &&
                  (IsHttpAuthorUri(uri) || (!popupNavigated_ && wcscmp(uri, L"about:blank") == 0));
              if (allow) popupNavigated_ = true;
              CoTaskMemFree(uri);
              return allow ? S_OK : event->put_Cancel(TRUE);
            }).Get(), &popupNavigationToken_);
    if (FAILED(result)) return result;
    popupHasNavigation_ = true;
    result = popupWebView_->add_FrameNavigationStarting(
        Callback<ICoreWebView2NavigationStartingEventHandler>(
            [](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* event) -> HRESULT {
              LPWSTR uri = nullptr;
              const HRESULT hr = event->get_Uri(&uri);
              const bool allow = SUCCEEDED(hr) && IsHttpAuthorUri(uri);
              CoTaskMemFree(uri);
              return allow ? S_OK : event->put_Cancel(TRUE);
            }).Get(), &popupFrameToken_);
    if (FAILED(result)) return result;
    popupHasFrame_ = true;
    result = popupWebView_->add_NavigationCompleted(
        Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs* event) -> HRESULT {
              BOOL succeeded = FALSE;
              if (FAILED(event->get_IsSuccess(&succeeded)) || !succeeded) {
                if (!ClosePopupNative(true)) FailPopupHost();
                popupNotice_ = "failed";
                NotifyPopup();
              }
              return S_OK;
            }).Get(), &popupCompletedToken_);
    if (FAILED(result)) return result;
    popupHasCompleted_ = true;
    result = popupWebView_->add_NewWindowRequested(
        Callback<ICoreWebView2NewWindowRequestedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* event) -> HRESULT {
              popupNotice_ = "limit";
              NotifyPopup();
              const HRESULT handled = event->put_Handled(TRUE);
              if (FAILED(handled)) FailPopupHost();
              return handled;
            }).Get(), &popupNestedToken_);
    if (FAILED(result)) return result;
    popupHasNested_ = true;
    result = popupWebView_->add_PermissionRequested(
        Callback<ICoreWebView2PermissionRequestedEventHandler>(
            [](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* event) -> HRESULT {
              return event->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
            }).Get(), &popupPermissionToken_);
    if (FAILED(result)) return result;
    popupHasPermission_ = true;
    result = popupWebView_->add_WindowCloseRequested(
        Callback<ICoreWebView2WindowCloseRequestedEventHandler>(
            [this](ICoreWebView2*, IUnknown*) -> HRESULT {
              if (!ClosePopupNative(true)) FailPopupHost();
              NotifyPopup();
              return S_OK;
            }).Get(), &popupCloseToken_);
    if (FAILED(result)) return result;
    popupHasClose_ = true;
    result = popupWebView_->add_ProcessFailed(
        Callback<ICoreWebView2ProcessFailedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs*) -> HRESULT {
              FailPopupHost();
              return S_OK;
            }).Get(), &popupProcessToken_);
    if (FAILED(result)) return result;
    popupHasProcess_ = true;
    result = popupWebView_.As(&popup4_);
    if (SUCCEEDED(result)) result = popup4_->add_DownloadStarting(
        Callback<ICoreWebView2DownloadStartingEventHandler>(
            [](ICoreWebView2*, ICoreWebView2DownloadStartingEventArgs* event) -> HRESULT {
              return event->put_Cancel(TRUE);
            }).Get(), &popupDownloadToken_);
    if (FAILED(result)) return result;
    popupHasDownload_ = true;
    result = popupWebView_.As(&popup14_);
    if (SUCCEEDED(result)) result = popup14_->add_ServerCertificateErrorDetected(
        Callback<ICoreWebView2ServerCertificateErrorDetectedEventHandler>(
            [](ICoreWebView2*, ICoreWebView2ServerCertificateErrorDetectedEventArgs* event) -> HRESULT {
              return event->put_Action(COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL);
            }).Get(), &popupCertToken_);
    if (FAILED(result)) return result;
    popupHasCert_ = true;
    result = popupWebView_.As(&popup18_);
    if (SUCCEEDED(result)) result = popup18_->add_LaunchingExternalUriScheme(
        Callback<ICoreWebView2LaunchingExternalUriSchemeEventHandler>(
            [](ICoreWebView2*, ICoreWebView2LaunchingExternalUriSchemeEventArgs* event) -> HRESULT {
              return event->put_Cancel(TRUE);
            }).Get(), &popupExternalToken_);
    if (FAILED(result)) return result;
    popupHasExternal_ = true;
    result = popupController_->add_MoveFocusRequested(
        Callback<ICoreWebView2MoveFocusRequestedEventHandler>(
            [this](ICoreWebView2Controller*, ICoreWebView2MoveFocusRequestedEventArgs* args) -> HRESULT {
              return HandleMoveFocusRequested(args);
            }).Get(), &popupMoveFocusToken_);
    if (FAILED(result)) return result;
    popupHasMoveFocus_ = true;
    RECT bounds{0, 0, width_, height_};
    result = popupController_->put_Bounds(bounds);
    ComPtr<ICoreWebView2Controller3> popup3;
    if (SUCCEEDED(result)) result = popupController_.As(&popup3);
    const UINT dpi = GetDpiForWindow(hostWindow_);
    if (SUCCEEDED(result)) result = popup3->put_RasterizationScale(
        dpi > 0 ? static_cast<double>(dpi) / 96.0 : 1.0);
    return result;
  }

  bool ClosePopupNative(bool restore) {
    bool ok = true;
    if (popupWebView_) {
      if (popupHasNavigation_ && FAILED(popupWebView_->remove_NavigationStarting(popupNavigationToken_))) ok = false;
      if (popupHasFrame_ && FAILED(popupWebView_->remove_FrameNavigationStarting(popupFrameToken_))) ok = false;
      if (popupHasCompleted_ && FAILED(popupWebView_->remove_NavigationCompleted(popupCompletedToken_))) ok = false;
      if (popupHasNested_ && FAILED(popupWebView_->remove_NewWindowRequested(popupNestedToken_))) ok = false;
      if (popupHasPermission_ && FAILED(popupWebView_->remove_PermissionRequested(popupPermissionToken_))) ok = false;
      if (popupHasClose_ && FAILED(popupWebView_->remove_WindowCloseRequested(popupCloseToken_))) ok = false;
      if (popupHasProcess_ && FAILED(popupWebView_->remove_ProcessFailed(popupProcessToken_))) ok = false;
    }
    if (popupHasDownload_ && FAILED(popup4_->remove_DownloadStarting(popupDownloadToken_))) ok = false;
    if (popupHasCert_ && FAILED(popup14_->remove_ServerCertificateErrorDetected(popupCertToken_))) ok = false;
    if (popupHasExternal_ && FAILED(popup18_->remove_LaunchingExternalUriScheme(popupExternalToken_))) ok = false;
    if (popupHasMoveFocus_ && FAILED(popupController_->remove_MoveFocusRequested(popupMoveFocusToken_))) ok = false;
    if (popupController_ && FAILED(popupController_->Close())) ok = false;
    popup4_.Reset();
    popup14_.Reset();
    popup18_.Reset();
    popupWebView_.Reset();
    popupController_.Reset();
    popupHasNavigation_ = popupHasFrame_ = popupHasCompleted_ = popupHasNested_ = popupHasPermission_ = false;
    popupHasClose_ = popupHasProcess_ = popupHasDownload_ = popupHasCert_ = popupHasExternal_ = false;
    popupHasMoveFocus_ = false;
    popupNotice_.clear();
    if (restore && ok && !closed_ && !processFailed_ && IsWindowVisible(hostWindow_) &&
        FAILED(controller_->put_IsVisible(TRUE))) ok = false;
    return ok;
  }

  Napi::Value LoadFixture(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 1 || !info[0].IsString() || !webView_ || closed_ ||
        loaded_ || loadPending_) {
      Napi::TypeError::New(env, "A registered fixture is required before loading.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }
    const std::string utf8 = info[0].As<Napi::String>().Utf8Value();
    if (utf8.empty() || utf8.size() > kMaxFixtureBytes) {
      Napi::RangeError::New(env, "The local fixture is invalid.").ThrowAsJavaScriptException();
      return env.Undefined();
    }
    const std::wstring html = ToWide(utf8);
    if (html.empty()) {
      Napi::TypeError::New(env, "The local fixture is not valid UTF-8.").ThrowAsJavaScriptException();
      return env.Undefined();
    }
    loadPending_ = std::make_shared<Pending>(env);
    initialNavigationSeen_ = false;
    lastHttpStatus_ = -1;
    Ref();
    loadRefHeld_ = true;
    const Napi::Promise promise = loadPending_->deferred.Promise();
    const HRESULT result = webView_->NavigateToString(html.c_str());
    if (FAILED(result)) {
      RejectNative(loadPending_, "load", "navigate-to-string", result);
      loadPending_.reset();
      FinishLoadRef();
      return promise;
    }
    return promise;
  }

  Napi::Value LoadReferenceUrl(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const std::wstring uri = info.Length() == 1 && info[0].IsString()
        ? ToWide(info[0].As<Napi::String>().Utf8Value()) : std::wstring();
    if (!authorReferenceEnabled_ || !IsHttpAuthorUri(uri.c_str()) ||
        !webView_ || closed_ || loaded_ || loadPending_) {
      Napi::TypeError::New(env, "The saved author reference URL is invalid.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }
    loadPending_ = std::make_shared<Pending>(env);
    initialNavigationSeen_ = false;
    lastHttpStatus_ = -1;
    Ref();
    loadRefHeld_ = true;
    const Napi::Promise promise = loadPending_->deferred.Promise();
    const HRESULT result = webView_->Navigate(uri.c_str());
    if (FAILED(result)) {
      RejectNative(loadPending_, "load", "navigate-to-reference", result);
      loadPending_.reset();
      FinishLoadRef();
      return promise;
    }
    return promise;
  }

  Napi::Value NavigateReferenceUrl(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    const std::wstring uri = info.Length() == 1 && info[0].IsString()
        ? ToWide(info[0].As<Napi::String>().Utf8Value()) : std::wstring();
    if (!authorReferenceEnabled_ || !IsHttpAuthorUri(uri.c_str()) ||
        !webView_ || closed_ || processFailed_ || loadPending_ || popupPending_ || popupController_) {
      return Napi::Boolean::New(env, false);
    }
    navigationRequested_ = true;
    navigationPending_ = true;
    navigationError_ = -1;
    const HRESULT result = webView_->Navigate(uri.c_str());
    if (FAILED(result)) {
      navigationRequested_ = false;
      navigationPending_ = false;
      navigationError_ = 0;
      loaded_ = false;
    }
    return Napi::Boolean::New(env, SUCCEEDED(result));
  }

  Napi::Value SetBounds(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 4 || !webView_) {
      Napi::TypeError::New(env, "The browser bounds are invalid.").ThrowAsJavaScriptException();
      return env.Undefined();
    }
    int values[4]{};
    for (size_t index = 0; index < 4; ++index) {
      if (!info[index].IsNumber()) {
        Napi::TypeError::New(env, "The browser bounds are invalid.").ThrowAsJavaScriptException();
        return env.Undefined();
      }
      const double value = info[index].As<Napi::Number>().DoubleValue();
      if (value < 0 || value > 32768 || value != static_cast<int>(value)) {
        Napi::RangeError::New(env, "The browser bounds are outside the allowed range.")
            .ThrowAsJavaScriptException();
        return env.Undefined();
      }
      values[index] = static_cast<int>(value);
    }
    x_ = values[0];
    y_ = values[1];
    width_ = values[2];
    height_ = values[3];
    if (!hostWindow_ || !IsWindow(hostWindow_) ||
        !SetWindowPos(hostWindow_, HWND_TOP, x_, y_, width_, height_,
                      SWP_NOACTIVATE | (IsWindowVisible(hostWindow_) ? 0 : SWP_NOZORDER))) {
      return Napi::Boolean::New(env, false);
    }
    if (controller_) {
      RECT bounds{0, 0, width_, height_};
      if (FAILED(controller_->put_Bounds(bounds)) ||
          FAILED(controller_->NotifyParentWindowPositionChanged()) ||
          FAILED(UpdateRasterizationScale())) {
        return Napi::Boolean::New(env, false);
      }
      if (popupController_ &&
          (FAILED(popupController_->put_Bounds(bounds)) ||
           FAILED(popupController_->NotifyParentWindowPositionChanged()))) {
        return Napi::Boolean::New(env, false);
      }
    }
    return Napi::Boolean::New(env, true);
  }

  Napi::Value SetVisible(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 1 || !info[0].IsBoolean()) {
      Napi::TypeError::New(env, "The browser visibility value is invalid.").ThrowAsJavaScriptException();
      return env.Undefined();
    }
    const bool visible = info[0].As<Napi::Boolean>().Value() &&
                         width_ > 0 && height_ > 0 && !closed_;
    if (!hostWindow_ || !IsWindow(hostWindow_)) return Napi::Boolean::New(env, false);
    if (visible && (!loaded_ || !inputGateReady_ || processFailed_)) {
      return Napi::Boolean::New(env, false);
    }
    if (!visible && !SetNativeManualInput(false)) {
      return Napi::Boolean::New(env, false);
    }
    if (!visible) ShowWindow(hostWindow_, SW_HIDE);
    if (controller_ && FAILED(controller_->put_IsVisible(
        visible && !popupController_ && !popupPending_ ? TRUE : FALSE))) {
      return Napi::Boolean::New(env, false);
    }
    if (popupController_ &&
        FAILED(popupController_->put_IsVisible(visible ? TRUE : FALSE))) {
      return Napi::Boolean::New(env, false);
    }
    if (visible && !popupPending_ && !ShowHostWindow()) return Napi::Boolean::New(env, false);
    return Napi::Boolean::New(env, true);
  }

  Napi::Value SetManualInput(const Napi::CallbackInfo& info) {
    if (info.Length() != 1 || !info[0].IsBoolean()) {
      Napi::TypeError::New(info.Env(), "The browser input gate request is invalid.")
          .ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    if (popupPending_ && info[0].As<Napi::Boolean>().Value()) {
      return Napi::Boolean::New(info.Env(), false);
    }
    return Napi::Boolean::New(
        info.Env(), SetNativeManualInput(info[0].As<Napi::Boolean>().Value()));
  }

  bool IsOwnedControllerHost(HWND controllerParentWindow) const {
    if (!parent_ || !hostWindow_ || !IsWindow(parent_) || !IsWindow(hostWindow_) ||
        controllerParentWindow != hostWindow_ || inputGateThreadId_ == 0 ||
        GetParent(hostWindow_) != parent_ || !IsChild(parent_, hostWindow_)) {
      return false;
    }
    DWORD parentProcessId = 0;
    DWORD hostProcessId = 0;
    return GetWindowThreadProcessId(parent_, &parentProcessId) == inputGateThreadId_ &&
        GetWindowThreadProcessId(hostWindow_, &hostProcessId) == inputGateThreadId_ &&
        parentProcessId == GetCurrentProcessId() &&
        hostProcessId == parentProcessId;
  }

  bool IsControllerParentOwned() {
    if (!controller_) return false;
    HWND controllerParentWindow = nullptr;
    return SUCCEEDED(controller_->get_ParentWindow(&controllerParentWindow)) &&
        IsOwnedControllerHost(controllerParentWindow);
  }

  bool SetNativeManualInput(bool enabled) {
    const auto fail = [this](const char* step) {
      inputGateReady_ = false;
      manualInputEnabled_ = false;
      if (hostWindow_ && IsWindow(hostWindow_)) EnableWindow(hostWindow_, FALSE);
      EmitDiagnostic("input-gate", step, std::nullopt);
      return false;
    };
    if (!hostWindow_ || !IsWindow(hostWindow_)) return fail("invalid-host");

    if (!enabled) {
      manualInputEnabled_ = false;
      EnableWindow(hostWindow_, FALSE);
      if (IsWindowEnabled(hostWindow_)) return fail("input-state");
      if (GetCurrentThreadId() != inputGateThreadId_) return fail("host-thread");
      if (!inputGateReady_) return fail("unready-gate");
      if (!IsControllerParentOwned()) return fail("controller-parent");
      bool inputOutsideHost = false;
      for (int attempt = 0; attempt < 3 && !inputOutsideHost; ++attempt) {
        inputOutsideHost = VerifyInputFocusAndCaptureOutsideHost(hostWindow_, inputGateThreadId_);
      }
      if (!inputOutsideHost) {
        return fail("focus-capture");
      }
      return true;
    }

    if (!loaded_ && !closed_ && !processFailed_) {
      SetNativeManualInput(false);
      return false;
    }
    if (!loaded_ || closed_ || processFailed_) return fail("unavailable-state");
    if (GetCurrentThreadId() != inputGateThreadId_) return fail("host-thread");
    if (!inputGateReady_) return fail("unready-gate");
    if (!IsControllerParentOwned()) return fail("controller-parent");
    if (!parent_ || !IsWindowEnabled(parent_)) {
      return fail("invalid-host");
    }
    EnableWindow(hostWindow_, TRUE);
    if (!IsWindowEnabled(hostWindow_)) return fail("input-state");
    manualInputEnabled_ = true;
    return true;
  }

  Napi::Value Focus(const Napi::CallbackInfo& info) {
    if (info.Length() != 0 || !controller_ || closed_ || !loaded_ ||
        !inputGateReady_ || !manualInputEnabled_) {
      return Napi::Boolean::New(info.Env(), false);
    }
    ICoreWebView2Controller* target = popupController_ ? popupController_.Get() : controller_.Get();
    return Napi::Boolean::New(info.Env(),
      SUCCEEDED(target->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC)));
  }

  Napi::Value FixtureDebugIdentity(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 0 || !fixtureDebuggingEnabled_ ||
        !webView_ || closed_ || processFailed_ || browserProcessId_ == 0 ||
        fixtureIdentityPending_) {
      Napi::Error::New(env, "The fixture target identity is unavailable.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }
    fixtureIdentityPending_ = std::make_shared<Pending>(env);
    Ref();
    fixtureIdentityRefHeld_ = true;
    const Napi::Promise promise = fixtureIdentityPending_->deferred.Promise();
    // This fixed query returns only the native-owned page target identity.
    const HRESULT result = webView_->CallDevToolsProtocolMethod(
        L"Target.getTargetInfo", L"{}",
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [this, env](HRESULT status, LPCWSTR response) -> HRESULT {
              // Clear the pending state before settling: settling drains microtasks,
              // and the continuation can request the identity again.
              const PendingPtr pending = fixtureIdentityPending_;
              fixtureIdentityPending_.reset();
              FinishFixtureIdentityRef();
              if (!pending) return S_OK;
              if (closed_ || processFailed_ || FAILED(status)) {
                if (FAILED(status)) {
                  RejectNative(pending, "init", "read-fixture-debug-identity", status);
                } else {
                  RejectInJs(pending, "The fixture target identity is unavailable.");
                }
              } else {
                const auto targetId = TargetIdFromResult(response);
                if (!targetId) {
                  RejectInJs(pending, "The fixture target identity is unavailable.");
                } else {
                  InJs(env, [&] {
                    Napi::Object identity = Napi::Object::New(env);
                    identity.Set("processId", Napi::Number::New(env, browserProcessId_));
                    identity.Set("targetId", Napi::String::New(env, *targetId));
                    Resolve(pending, identity);
                  });
                }
              }
              return S_OK;
            }).Get());
    if (FAILED(result)) {
      RejectNative(fixtureIdentityPending_, "init", "start-fixture-debug-identity", result);
      fixtureIdentityPending_.reset();
      FinishFixtureIdentityRef();
    }
    return promise;
  }

  Napi::Value FixtureDebugListenerStatus(const Napi::CallbackInfo& info) {
    if (info.Length() != 0) {
      Napi::TypeError::New(info.Env(), "The fixture listener status request is invalid.")
          .ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    const std::string status = fixtureDebuggingEnabled_
        ? GetFixtureDebugListenerStatus(fixtureDebugPort_, browserProcessId_)
        : "unknown";
    return Napi::String::New(info.Env(), status);
  }

  Napi::Value ReleaseFocus(const Napi::CallbackInfo& info) {
    if (info.Length() != 0) return Napi::Boolean::New(info.Env(), false);
    const HWND focused = SetFocus(parent_);
    return Napi::Boolean::New(info.Env(), focused != nullptr || GetFocus() == parent_);
  }

  Napi::Value PageCollectorCapabilities(const Napi::CallbackInfo& info) {
    if (info.Length() != 0) {
      Napi::TypeError::New(info.Env(), "The page collector capability request is invalid.")
          .ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    Napi::Object capabilities = Napi::Object::New(info.Env());
    capabilities.Set("viewportRevision", "unsupported");
    capabilities.Set("textVisibility", "unsupported");
    return capabilities;
  }

  Napi::Value CaptureLocal(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 0 || !webView_ || closed_ || !loaded_ || processFailed_ ||
        popupPending_ || popupController_ ||
        capturePending_) {
      Napi::TypeError::New(env, "The local browser capture is not available.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }
    ComPtr<IStream> stream;
    if (FAILED(BoundedCaptureStream::Create(kMaxCaptureBytes, &stream))) {
      Napi::Error::New(env, "The local capture buffer could not be created.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }
    capturePending_ = std::make_shared<Pending>(env);
    Ref();
    captureRefHeld_ = true;
    const Napi::Promise promise = capturePending_->deferred.Promise();
    const HRESULT result = webView_->CapturePreview(
        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, stream.Get(),
        Callback<ICoreWebView2CapturePreviewCompletedHandler>(
            [this, env, stream](HRESULT captureResult) -> HRESULT {
              auto pending = capturePending_;
              if (!pending) {
                FinishCaptureRef();
                return S_OK;
              }
              if (closed_ || processFailed_ || FAILED(captureResult)) {
                QueueCaptureCompletion(env, pending, {}, "The local browser capture failed.",
                                       FAILED(captureResult) ? std::optional<HRESULT>(captureResult) : std::nullopt);
                return S_OK;
              }
              STATSTG stat{};
              HGLOBAL memory = nullptr;
              if (static_cast<BoundedCaptureStream*>(stream.Get())->Exceeded() ||
                  FAILED(stream->Stat(&stat, STATFLAG_NONAME)) ||
                  stat.cbSize.QuadPart <= 0 ||
                  stat.cbSize.QuadPart > static_cast<ULONGLONG>(kMaxCaptureBytes) ||
                  FAILED(static_cast<BoundedCaptureStream*>(stream.Get())->GetMemory(&memory))) {
                QueueCaptureCompletion(env, pending, {}, "The browser capture exceeds the 8 MiB limit.", std::nullopt);
                return S_OK;
              }
              const size_t length = static_cast<size_t>(stat.cbSize.QuadPart);
              auto* bytes = static_cast<uint8_t*>(GlobalLock(memory));
              uint32_t width = 0;
              uint32_t height = 0;
              if (!bytes || !IsPng(bytes, length, &width, &height)) {
                if (bytes) {
                  SecureZeroMemory(bytes, length);
                  GlobalUnlock(memory);
                }
                QueueCaptureCompletion(env, pending, {}, "The browser returned an invalid PNG.", std::nullopt);
                return S_OK;
              }
              std::vector<uint8_t> resultBytes(bytes, bytes + length);
              SecureZeroMemory(bytes, length);
              GlobalUnlock(memory);
              QueueCaptureCompletion(env, pending, std::move(resultBytes), nullptr, std::nullopt);
              return S_OK;
            }).Get());
    if (FAILED(result)) {
      EmitDiagnostic("capture", "capture-preview-start", result);
      Reject(capturePending_, "The local browser capture could not be started.");
      capturePending_.reset();
      FinishCaptureRef();
      return promise;
    }
    return promise;
  }

  void QueueCaptureCompletion(Napi::Env env, PendingPtr pending, std::vector<uint8_t> bytes,
                              const char* error, std::optional<HRESULT> diagnostic) {
      Napi::HandleScope scope(env);
      auto* worker = new CaptureCompletionWorker(env, std::move(bytes),
          [this, env, pending, error, diagnostic](const std::vector<uint8_t>& result, bool workerSucceeded) {
            if (diagnostic) EmitDiagnostic("capture", "capture-preview", diagnostic);
            const bool current = capturePending_ == pending && !closed_ && !processFailed_;
            if (capturePending_ == pending) capturePending_.reset();
            FinishCaptureRef();
            if (!current || !workerSucceeded) {
              Reject(pending, "The local browser capture failed.");
            } else if (error) {
              Reject(pending, error);
            } else {
              Resolve(pending, Napi::Buffer<uint8_t>::Copy(env, result.data(), result.size()));
            }
          });
      worker->Queue();
  }

  Napi::Value ReportCaptureViewportMismatch(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 5 || !info[4].IsNumber() && !info[4].IsNull()) {
      Napi::TypeError::New(env, "The capture viewport metrics are invalid.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }

    int values[4]{};
    for (size_t index = 0; index < 4; ++index) {
      if (!info[index].IsNumber()) {
        Napi::TypeError::New(env, "The capture viewport metrics are invalid.")
            .ThrowAsJavaScriptException();
        return env.Undefined();
      }
      const double value = info[index].As<Napi::Number>().DoubleValue();
      if (!std::isfinite(value) || value < 1 || value > 32768 ||
          value != static_cast<int>(value)) {
        Napi::RangeError::New(env, "The capture viewport metrics are invalid.")
            .ThrowAsJavaScriptException();
        return env.Undefined();
      }
      values[index] = static_cast<int>(value);
    }

    CaptureViewportMetrics viewport;
    viewport.expectedWidth = values[0];
    viewport.expectedHeight = values[1];
    viewport.pngWidth = values[2];
    viewport.pngHeight = values[3];
    if (info[4].IsNumber()) {
      const double scaleFactor = info[4].As<Napi::Number>().DoubleValue();
      if (!std::isfinite(scaleFactor) || scaleFactor < 0.5 || scaleFactor > 4) {
        Napi::RangeError::New(env, "The capture viewport metrics are invalid.")
            .ThrowAsJavaScriptException();
        return env.Undefined();
      }
      viewport.scaleFactor = scaleFactor;
    }

    if (hostWindow_ && IsWindow(hostWindow_)) {
      const UINT dpi = GetDpiForWindow(hostWindow_);
      if (dpi > 0) viewport.captureDpi = dpi;
    }

    if (controller_) {
      ComPtr<ICoreWebView2Controller3> controller3;
      HRESULT result = controller_.As(&controller3);
      viewport.rasterizationScaleHresult = result;
      if (SUCCEEDED(result) && controller3) {
        double scale;
        result = controller3->get_RasterizationScale(&scale);
        viewport.rasterizationScaleHresult = result;
        if (SUCCEEDED(result)) viewport.rasterizationScale = scale;
      }

      RECT bounds{};
      result = controller_->get_Bounds(&bounds);
      viewport.controllerBoundsHresult = result;
      if (SUCCEEDED(result)) {
        viewport.controllerWidth = bounds.right - bounds.left;
        viewport.controllerHeight = bounds.bottom - bounds.top;
      }
    }

    EmitDiagnostic("capture", "viewport-mismatch", std::nullopt, "", "", -1, -1,
                   &viewport);
    return env.Undefined();
  }

  Napi::Value State(const Napi::CallbackInfo& info) {
    if (info.Length() != 0) {
      Napi::TypeError::New(info.Env(), "The browser state request is invalid.")
          .ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    return StateObject(info.Env());
  }

  Napi::Object StateObject(Napi::Env env) {
    auto state = Napi::Object::New(env);
    state.Set("ready", Napi::Boolean::New(env, webView_ && controller_ && !closed_));
    state.Set("loaded", Napi::Boolean::New(env, loaded_));
    state.Set("processFailed", Napi::Boolean::New(env, processFailed_));
    state.Set("inputGateReady", Napi::Boolean::New(env, inputGateReady_));
    state.Set("manualInputEnabled", Napi::Boolean::New(env, manualInputEnabled_));
    state.Set("navigationGeneration", Napi::Number::New(env, navigationGeneration_));
    state.Set("navigationPending", Napi::Boolean::New(env, navigationPending_));
    state.Set("navigationError", Napi::Number::New(env, navigationError_));
    state.Set("popupStatus", Napi::String::New(env,
        popupPending_ ? "initializing" : popupController_ ? "open" : "none"));
    state.Set("popupGeneration", Napi::String::New(env, std::to_string(popupGeneration_)));
    state.Set("popupPhase", Napi::String::New(env, popupPhase_));
    state.Set("popupNotice", Napi::String::New(env, popupNotice_));
    return state;
  }

  Napi::Value OnPopupAdmission(const Napi::CallbackInfo& info) {
    if (info.Length() != 1 || !info[0].IsFunction()) {
      Napi::TypeError::New(info.Env(), "A popup admission listener is required.").ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    popupAdmission_ = Napi::Persistent(info[0].As<Napi::Function>());
    return info.Env().Undefined();
  }

  Napi::Value OnPopupChanged(const Napi::CallbackInfo& info) {
    if (info.Length() != 1 || !info[0].IsFunction()) {
      Napi::TypeError::New(info.Env(), "A popup state listener is required.").ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    popupChanged_ = Napi::Persistent(info[0].As<Napi::Function>());
    return info.Env().Undefined();
  }

  Napi::Value CancelPopupCreation(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto pending = std::make_shared<Pending>(env);
    auto promise = pending->deferred.Promise();
    if (info.Length() != 0) {
      Reject(pending, "The popup cancellation request is invalid.");
      return promise;
    }
    if (!popupPending_) {
      Resolve(pending, Napi::Boolean::New(env, !popupUncertain_));
      return promise;
    }
    popupCancelled_ = true;
    popupDrainWaiters_.push_back(pending);
    CompletePopupDeferral();
    if (popupPhase_ == "authorize" || popupPhase_ == "attach") {
      if (popupController_ && !ClosePopupNative(false)) FailPopupHost();
      FinishPopupCreation();
    }
    return promise;
  }

  Napi::Value ClosePopup(const Napi::CallbackInfo& info) {
    if (info.Length() != 1 || !info[0].IsString() ||
        info[0].As<Napi::String>().Utf8Value() != std::to_string(popupGeneration_) ||
        !popupController_ || popupPending_ || closed_) {
      return Napi::Boolean::New(info.Env(), false);
    }
    const bool ok = ClosePopupNative(true);
    if (!ok) FailPopupHost();
    NotifyPopup();
    return Napi::Boolean::New(info.Env(), ok);
  }

  Napi::Value OnTabOut(const Napi::CallbackInfo& info) {
    if (info.Length() != 1 || !info[0].IsFunction()) {
      Napi::TypeError::New(info.Env(), "A tab-out listener is required.")
          .ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    tabOut_ = Napi::Persistent(info[0].As<Napi::Function>());
    return info.Env().Undefined();
  }

  Napi::Value OnProcessFailure(const Napi::CallbackInfo& info) {
    if (info.Length() != 1 || !info[0].IsFunction()) {
      Napi::TypeError::New(info.Env(), "A process-failure listener is required.")
          .ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    processFailure_ = Napi::Persistent(info[0].As<Napi::Function>());
    return info.Env().Undefined();
  }

  Napi::Value OnNavigationCompleted(const Napi::CallbackInfo& info) {
    if (info.Length() != 1 || !info[0].IsFunction()) {
      Napi::TypeError::New(info.Env(), "A navigation listener is required.")
          .ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    navigationCompleted_ = Napi::Persistent(info[0].As<Napi::Function>());
    return info.Env().Undefined();
  }

  Napi::Value OnDiagnostic(const Napi::CallbackInfo& info) {
    if (info.Length() != 1 || !info[0].IsFunction()) {
      Napi::TypeError::New(info.Env(), "A diagnostic listener is required.")
          .ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    diagnostic_ = Napi::Persistent(info[0].As<Napi::Function>());
    return info.Env().Undefined();
  }

  Napi::Value Close(const Napi::CallbackInfo& info) {
    if (info.Length() != 0) {
      Napi::TypeError::New(info.Env(), "The browser close request is invalid.")
          .ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    if (closed_) return Napi::Boolean::New(info.Env(), false);
    closed_ = true;
    InJs(info.Env(), [&] {
      Reject(initPending_, "The browser was closed.");
      Reject(loadPending_, "The browser was closed.");
      Reject(capturePending_, "The browser was closed.");
      Reject(fixtureIdentityPending_, "The fixture target identity is unavailable.");
    });
    initPending_.reset();
    loadPending_.reset();
    capturePending_.reset();
    fixtureIdentityPending_.reset();
    return Napi::Boolean::New(info.Env(), CloseNative());
  }

  HRESULT TrackBrowserEnvironment() {
    if (!environment_) return E_FAIL;
    HRESULT result = environment_.As(&exitEnvironment_);
    if (FAILED(result)) return result;
    auto signal = std::make_shared<BrowserExitSignal>();
    signal->event = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!signal->event) return HRESULT_FROM_WIN32(GetLastError());
    result = exitEnvironment_->add_BrowserProcessExited(
        Callback<ICoreWebView2BrowserProcessExitedEventHandler>(
            [signal](ICoreWebView2Environment*, ICoreWebView2BrowserProcessExitedEventArgs* args) -> HRESULT {
              UINT32 exitedPid = 0;
              if (args && SUCCEEDED(args->get_BrowserProcessId(&exitedPid))) signal->Record(exitedPid);
              return S_OK;
            }).Get(), &browserExitedToken_);
    if (FAILED(result)) return result;
    browserExitSignal_ = std::move(signal);
    return S_OK;
  }

  HRESULT TrackBrowserProcess(ICoreWebView2* view) {
    HRESULT result = view->get_BrowserProcessId(&browserProcessId_);
    if (FAILED(result)) return result;
    if (!browserExitSignal_ || !browserExitSignal_->Bind(browserProcessId_)) return E_FAIL;
    if (!browserProcess_.open(browserProcessId_)) {
      const DWORD error = GetLastError();
      return HRESULT_FROM_WIN32(error ? error : ERROR_GEN_FAILURE);
    }
    return S_OK;
  }

  Napi::Value WaitForProcessExit(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 1 || !info[0].IsNumber()) {
      Napi::TypeError::New(env, "The process wait limit is invalid.").ThrowAsJavaScriptException();
      return env.Undefined();
    }
    const double limit = info[0].As<Napi::Number>().DoubleValue();
    if (!std::isfinite(limit) || limit < 0 || limit > 5000 ||
        limit != static_cast<DWORD>(limit)) {
      return Napi::Boolean::New(env, false);
    }
    HANDLE process = browserProcess_.duplicate();
    if (!process) {
      return Napi::Boolean::New(env, false);
    }
    HANDLE browserExited = nullptr;
    if (!browserExitSignal_ || !DuplicateHandle(
        GetCurrentProcess(), browserExitSignal_->event, GetCurrentProcess(),
        &browserExited, SYNCHRONIZE, FALSE, 0)) {
      CloseHandle(process);
      return Napi::Boolean::New(env, false);
    }
    auto pending = std::make_shared<Pending>(env);
    auto* worker = new ProcessWaitWorker(env, process, browserExited, static_cast<DWORD>(limit), pending);
    worker->Queue();
    return pending->deferred.Promise();
  }

  HRESULT UpdateRasterizationScale() {
    if (!controller_ || !hostWindow_) return E_FAIL;
    ComPtr<ICoreWebView2Controller3> controller3;
    HRESULT result = controller_.As(&controller3);
    if (FAILED(result)) return result;
    const UINT dpi = GetDpiForWindow(hostWindow_);
    const double scale = dpi > 0 ? static_cast<double>(dpi) / 96.0 : 1.0;
    result = controller3->put_RasterizationScale(scale);
    if (SUCCEEDED(result) && popupController_) {
      ComPtr<ICoreWebView2Controller3> popup3;
      result = popupController_.As(&popup3);
      if (SUCCEEDED(result)) result = popup3->put_RasterizationScale(scale);
    }
    return result;
  }

  bool CloseNative() {
    if (closeAttempted_) return nativeCloseSucceeded_;
    bool succeeded = true;
    // WebView2 closes with its parent window; it then reports ERROR_INVALID_STATE for handler removal.
    const bool closedWithParent = hostWindow_ && !IsWindow(hostWindow_);
    auto Removed = [closedWithParent](HRESULT hr) {
      return SUCCEEDED(hr) || (closedWithParent && hr == HRESULT_FROM_WIN32(ERROR_INVALID_STATE));
    };
    closed_ = true;
    if (hostWindow_ && IsWindow(hostWindow_)) {
      manualInputEnabled_ = false;
      EnableWindow(hostWindow_, FALSE);
      if (IsWindowEnabled(hostWindow_)) succeeded = false;
    }
    if (webView_) {
      if (hasNavigationToken_ && !Removed(webView_->remove_NavigationStarting(navigationToken_))) succeeded = false;
      if (hasFrameNavigationToken_ && !Removed(webView_->remove_FrameNavigationStarting(frameNavigationToken_))) succeeded = false;
      if (hasNavigationCompletedToken_ && !Removed(webView_->remove_NavigationCompleted(navigationCompletedToken_))) succeeded = false;
      if (hasResourceToken_ && !Removed(webView_->remove_WebResourceRequested(resourceToken_))) succeeded = false;
      if (hasPermissionToken_ && !Removed(webView_->remove_PermissionRequested(permissionToken_))) succeeded = false;
      if (hasNewWindowToken_ && !Removed(webView_->remove_NewWindowRequested(newWindowToken_))) succeeded = false;
      if (hasProcessFailedToken_ && !Removed(webView_->remove_ProcessFailed(processFailedToken_))) succeeded = false;
    }
    if (webView4_ && hasDownloadToken_ &&
        !Removed(webView4_->remove_DownloadStarting(downloadToken_))) succeeded = false;
    if (webView14_ && hasCertificateToken_ &&
        !Removed(webView14_->remove_ServerCertificateErrorDetected(certificateToken_))) {
      succeeded = false;
    }
    if (webView18_ && hasExternalSchemeToken_ &&
        !Removed(webView18_->remove_LaunchingExternalUriScheme(externalSchemeToken_))) {
      succeeded = false;
    }
    if (webView2_ && hasResponseReceivedToken_ &&
        !Removed(webView2_->remove_WebResourceResponseReceived(responseReceivedToken_))) {
      succeeded = false;
    }
    if (controller_ && hasMoveFocusToken_ &&
        !Removed(controller_->remove_MoveFocusRequested(moveFocusToken_))) {
      succeeded = false;
    }
    if (popupPending_ || popupUncertain_) succeeded = false;
    if (popupController_ && !ClosePopupNative(false)) succeeded = false;
    if (controller_ && FAILED(controller_->Close())) succeeded = false;
    webView_.Reset();
    webView2_.Reset();
    webView4_.Reset();
    webView14_.Reset();
    webView18_.Reset();
    controller_.Reset();
    environment_.Reset();
    blockedResponse_.Reset();
    if (hostWindow_) {
      // The host is a child window; Windows already destroyed it if the owner window closed first.
      if (!IsWindow(hostWindow_) || DestroyWindow(hostWindow_)) {
        inputGateReady_ = false;
        hostWindow_ = nullptr;
      } else {
        succeeded = false;
      }
    }
    tabOut_.Reset();
    processFailure_.Reset();
    navigationCompleted_.Reset();
    popupAdmission_.Reset();
    popupChanged_.Reset();
    diagnostic_.Reset();
    FinishLoadRef();
    loaded_ = false;
    closeAttempted_ = true;
    nativeCloseSucceeded_ = succeeded;
    MaybeUninitializeCom();
    return succeeded;
  }

  void FinishInitRef() {
    if (initRefHeld_) {
      initRefHeld_ = false;
      Unref();
    }
    initPending_.reset();
    MaybeUninitializeCom();
  }

  void FinishLoadRef() {
    if (loadRefHeld_) {
      loadRefHeld_ = false;
      Unref();
    }
    MaybeUninitializeCom();
  }

  void FinishCaptureRef() {
    if (captureRefHeld_) {
      captureRefHeld_ = false;
      Unref();
    }
    MaybeUninitializeCom();
  }

  void FinishFixtureIdentityRef() {
    if (fixtureIdentityRefHeld_) {
      fixtureIdentityRefHeld_ = false;
      Unref();
    }
    MaybeUninitializeCom();
  }

  void MaybeUninitializeCom() {
    if (comInitialized_ && nativeCloseSucceeded_ &&
        !initRefHeld_ && !loadRefHeld_ && !captureRefHeld_ &&
        !fixtureIdentityRefHeld_ && !popupRefHeld_) {
      comInitialized_ = false;
      CoUninitialize();
    }
  }

  HWND parent_ = nullptr;
  HWND hostWindow_ = nullptr;
  std::wstring userDataFolder_;
  ComPtr<ICoreWebView2Environment> environment_;
  ComPtr<ICoreWebView2Environment5> exitEnvironment_;
  std::shared_ptr<BrowserExitSignal> browserExitSignal_;
  EventRegistrationToken browserExitedToken_{};
  ComPtr<ICoreWebView2WebResourceResponse> blockedResponse_;
  ComPtr<ICoreWebView2Controller> controller_;
  ComPtr<ICoreWebView2> webView_;
  ComPtr<ICoreWebView2Controller> popupController_;
  ComPtr<ICoreWebView2> popupWebView_;
  ComPtr<ICoreWebView2_4> popup4_;
  ComPtr<ICoreWebView2_14> popup14_;
  ComPtr<ICoreWebView2_18> popup18_;
  ComPtr<ICoreWebView2NewWindowRequestedEventArgs> popupRequest_;
  ComPtr<ICoreWebView2Deferral> popupDeferral_;
  Napi::FunctionReference popupAdmission_;
  Napi::FunctionReference popupChanged_;
  std::vector<PendingPtr> popupDrainWaiters_;
  std::string popupNotice_;
  std::string popupPhase_;
  uint64_t popupGeneration_ = 0;
  EventRegistrationToken popupNavigationToken_{};
  EventRegistrationToken popupFrameToken_{};
  EventRegistrationToken popupCompletedToken_{};
  EventRegistrationToken popupNestedToken_{};
  EventRegistrationToken popupPermissionToken_{};
  EventRegistrationToken popupDownloadToken_{};
  EventRegistrationToken popupCertToken_{};
  EventRegistrationToken popupExternalToken_{};
  EventRegistrationToken popupMoveFocusToken_{};
  EventRegistrationToken popupCloseToken_{};
  EventRegistrationToken popupProcessToken_{};
  bool popupPending_ = false;
  bool popupCancelled_ = false;
  bool popupUncertain_ = false;
  bool popupRefHeld_ = false;
  bool popupNavigated_ = false;
  bool popupHasNavigation_ = false;
  bool popupHasFrame_ = false;
  bool popupHasCompleted_ = false;
  bool popupHasNested_ = false;
  bool popupHasPermission_ = false;
  bool popupHasClose_ = false;
  bool popupHasProcess_ = false;
  bool popupHasDownload_ = false;
  bool popupHasCert_ = false;
  bool popupHasExternal_ = false;
  bool popupHasMoveFocus_ = false;
  ComPtr<ICoreWebView2_2> webView2_;
  ComPtr<ICoreWebView2_4> webView4_;
  ComPtr<ICoreWebView2_14> webView14_;
  ComPtr<ICoreWebView2_18> webView18_;
  Napi::FunctionReference tabOut_;
  Napi::FunctionReference processFailure_;
  Napi::FunctionReference navigationCompleted_;
  Napi::FunctionReference diagnostic_;
  PendingPtr initPending_;
  PendingPtr loadPending_;
  PendingPtr capturePending_;
  PendingPtr fixtureIdentityPending_;
  EventRegistrationToken navigationToken_{};
  EventRegistrationToken frameNavigationToken_{};
  EventRegistrationToken navigationCompletedToken_{};
  EventRegistrationToken responseReceivedToken_{};
  EventRegistrationToken resourceToken_{};
  EventRegistrationToken permissionToken_{};
  EventRegistrationToken newWindowToken_{};
  EventRegistrationToken processFailedToken_{};
  EventRegistrationToken moveFocusToken_{};
  EventRegistrationToken downloadToken_{};
  EventRegistrationToken certificateToken_{};
  EventRegistrationToken externalSchemeToken_{};
  UINT32 browserProcessId_ = 0;
  BrowserProcessHandle browserProcess_;
  UINT16 fixtureDebugPort_ = 0;
  DWORD inputGateThreadId_ = 0;
  int x_ = 0;
  int y_ = 0;
  int width_ = 0;
  int height_ = 0;
  int lastHttpStatus_ = -1;
  const char* failureStep_ = "initialize";
  bool comInitialized_ = false;
  bool initRefHeld_ = false;
  bool loadRefHeld_ = false;
  bool captureRefHeld_ = false;
  bool fixtureIdentityRefHeld_ = false;
  bool closed_ = false;
  bool closeAttempted_ = false;
  bool nativeCloseSucceeded_ = false;
  bool loaded_ = false;
  bool processFailed_ = false;
  bool fixtureDebuggingEnabled_ = false;
  bool authorReferenceEnabled_ = false;
  uint32_t navigationGeneration_ = 0;
  bool inputGateReady_ = false;
  bool manualInputEnabled_ = false;
  bool initialNavigationSeen_ = false;
  bool navigationPending_ = false;
  bool navigationRequested_ = false;
  bool hasNavigationId_ = false;
  UINT64 navigationId_ = 0;
  int navigationError_ = -1;
  bool hasNavigationToken_ = false;
  bool hasFrameNavigationToken_ = false;
  bool hasNavigationCompletedToken_ = false;
  bool hasResponseReceivedToken_ = false;
  bool hasResourceToken_ = false;
  bool hasPermissionToken_ = false;
  bool hasNewWindowToken_ = false;
  bool hasProcessFailedToken_ = false;
  bool hasMoveFocusToken_ = false;
  bool hasDownloadToken_ = false;
  bool hasCertificateToken_ = false;
  bool hasExternalSchemeToken_ = false;
};

Napi::Object InitAll(Napi::Env env, Napi::Object exports) {
  return WebView2Host::Init(env, exports);
}

NODE_API_MODULE(webview2_host, InitAll)
