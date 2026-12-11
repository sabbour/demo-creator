#include <napi.h>
#include <winsock2.h>
#include <windows.h>
#include <iphlpapi.h>
#include <wrl.h>
#include <ole2.h>
#include <cstdio>
#include <cstring>
#include <cmath>
#include <climits>
#include <algorithm>
#include <cwchar>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>
#include <utility>
#include <cstdlib>
#include "WebView2.h"
#include "WebView2EnvironmentOptions.h"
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

bool ReleaseHostInputFocusAndCapture(HWND hostWindow, HWND parentWindow, DWORD hostThreadId) {
  if (!hostWindow || !IsWindow(hostWindow) || hostThreadId == 0 ||
      GetCurrentThreadId() != hostThreadId) {
    return false;
  }
  std::vector<InputWindowThread> windows;
  if (!EnumerateInputWindows(hostWindow, hostThreadId, &windows)) return false;

  const HWND topParent = parentWindow ? GetAncestor(parentWindow, GA_ROOT) : nullptr;
  const auto isParentActive = [parentWindow, topParent]() {
    if (!parentWindow || !IsWindow(parentWindow) || !IsWindowEnabled(parentWindow) || !topParent) {
      return false;
    }
    const HWND foreground = GetForegroundWindow();
    const HWND active = GetActiveWindow();
    return foreground == topParent && (active == topParent || active == parentWindow);
  };

  const auto releaseCurrentThreadInput = [hostWindow, parentWindow, &isParentActive]() {
    const HWND currentCapture = GetCapture();
    if (currentCapture && IsWithinWindow(hostWindow, currentCapture)) {
      ReleaseCapture();
    }
    const HWND currentFocus = GetFocus();
    if (currentFocus && IsWithinWindow(hostWindow, currentFocus)) {
      if (isParentActive()) SetFocus(parentWindow);
      const HWND afterFocus = GetFocus();
      if (afterFocus && IsWithinWindow(hostWindow, afterFocus)) {
        SetFocus(nullptr);
      }
    }
  };

  for (size_t index = 0; index < windows.size(); ++index) {
    const DWORD threadId = windows[index].threadId;
    bool firstForThread = true;
    for (size_t previous = 0; previous < index; ++previous) {
      if (windows[previous].threadId == threadId) {
        firstForThread = false;
        break;
      }
    }
    if (!firstForThread) continue;

    GUITHREADINFO info{};
    info.cbSize = sizeof(info);
    if (!GetGUIThreadInfo(threadId, &info)) return false;

    const bool ownsCapture = info.hwndCapture && IsWithinWindow(hostWindow, info.hwndCapture);
    const bool ownsFocus = info.hwndFocus && IsWithinWindow(hostWindow, info.hwndFocus);
    if (!ownsCapture && !ownsFocus) continue;

    if (ownsCapture && IsWindow(info.hwndCapture)) {
      SendMessageTimeoutW(info.hwndCapture, WM_CANCELMODE, 0, 0,
                          SMTO_ABORTIFHUNG | SMTO_BLOCK, 50, nullptr);
    }

    if (threadId == hostThreadId) {
      releaseCurrentThreadInput();
      continue;
    }

    // Re-read after WM_CANCELMODE so we avoid AttachThreadInput when capture/focus already cleared.
    GUITHREADINFO afterCancel{};
    afterCancel.cbSize = sizeof(afterCancel);
    if (!GetGUIThreadInfo(threadId, &afterCancel)) return false;
    const bool stillOwnsCapture =
        afterCancel.hwndCapture && IsWithinWindow(hostWindow, afterCancel.hwndCapture);
    const bool stillOwnsFocus =
        afterCancel.hwndFocus && IsWithinWindow(hostWindow, afterCancel.hwndFocus);
    if (!stillOwnsCapture && !stillOwnsFocus) continue;

    if (!AttachThreadInput(hostThreadId, threadId, TRUE)) return false;
    releaseCurrentThreadInput();
    if (!AttachThreadInput(hostThreadId, threadId, FALSE)) return false;
  }

  bool inputOutsideHost = false;
  for (int attempt = 0; attempt < 3 && !inputOutsideHost; ++attempt) {
    inputOutsideHost = VerifyInputFocusAndCaptureOutsideHost(hostWindow, hostThreadId);
  }
  return inputOutsideHost;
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

struct JsonObjectSpan {
  size_t start;
  size_t end;
};

std::optional<JsonObjectSpan> FindJsonObjectValueAfterKey(
    const std::string& json, const std::string& field, size_t start) {
  size_t position = start;
  while (position < json.size()) {
    if (json[position] != '"') {
      ++position;
      continue;
    }
    const size_t keyStart = position + 1;
    size_t keyEnd = keyStart;
    bool escaped = false;
    for (; keyEnd < json.size(); ++keyEnd) {
      if (escaped) escaped = false;
      else if (json[keyEnd] == '\\') escaped = true;
      else if (json[keyEnd] == '"') break;
    }
    if (keyEnd >= json.size()) return std::nullopt;
    const bool matches = !escaped &&
        keyEnd - keyStart == field.size() &&
        json.compare(keyStart, field.size(), field) == 0;
    size_t valueStart = keyEnd + 1;
    while (valueStart < json.size() &&
           (json[valueStart] == ' ' || json[valueStart] == '\t' ||
            json[valueStart] == '\r' || json[valueStart] == '\n')) {
      ++valueStart;
    }
    if (matches && valueStart < json.size() && json[valueStart++] == ':') {
      while (valueStart < json.size() &&
             (json[valueStart] == ' ' || json[valueStart] == '\t' ||
              json[valueStart] == '\r' || json[valueStart] == '\n')) {
        ++valueStart;
      }
      if (valueStart < json.size() && json[valueStart] == '{') {
        size_t objectEnd = valueStart;
        int depth = 0;
        bool inString = false;
        bool objectEscaped = false;
        for (; objectEnd < json.size(); ++objectEnd) {
          const char value = json[objectEnd];
          if (inString) {
            if (objectEscaped) objectEscaped = false;
            else if (value == '\\') objectEscaped = true;
            else if (value == '"') inString = false;
          } else if (value == '"') {
            inString = true;
          } else if (value == '{') {
            ++depth;
          } else if (value == '}' && --depth == 0) {
            return JsonObjectSpan{valueStart, objectEnd + 1};
          }
        }
        return std::nullopt;
      }
    }
    position = keyEnd + 1;
  }
  return std::nullopt;
}

std::optional<std::string> ReadJsonObjectStringField(
    const std::string& json, const std::string& field,
    size_t objectStart, size_t objectEnd) {
  size_t position = objectStart;
  int objectDepth = 0;
  int arrayDepth = 0;
  std::optional<std::string> result;
  while (position < objectEnd) {
    if (json[position] == '"') {
      const size_t keyStart = position + 1;
      size_t keyEnd = keyStart;
      bool escaped = false;
      for (; keyEnd < objectEnd; ++keyEnd) {
        if (escaped) escaped = false;
        else if (json[keyEnd] == '\\') escaped = true;
        else if (json[keyEnd] == '"') break;
      }
      if (keyEnd >= objectEnd) return std::nullopt;
      const bool matches = !escaped && objectDepth == 1 && arrayDepth == 0 &&
          keyEnd - keyStart == field.size() &&
          json.compare(keyStart, field.size(), field) == 0;
      size_t afterKey = keyEnd + 1;
      while (afterKey < objectEnd &&
             (json[afterKey] == ' ' || json[afterKey] == '\t' ||
              json[afterKey] == '\r' || json[afterKey] == '\n')) {
        ++afterKey;
      }
      if (matches && afterKey < objectEnd && json[afterKey++] == ':') {
        while (afterKey < objectEnd &&
               (json[afterKey] == ' ' || json[afterKey] == '\t' ||
                json[afterKey] == '\r' || json[afterKey] == '\n')) {
          ++afterKey;
        }
        if (afterKey >= objectEnd || json[afterKey++] != '"' || result) {
          return std::nullopt;
        }
        const size_t valueStart = afterKey;
        while (afterKey < objectEnd && json[afterKey] != '"') {
          if (json[afterKey] == '\\' ||
              static_cast<unsigned char>(json[afterKey]) < 0x20) {
            return std::nullopt;
          }
          ++afterKey;
        }
        if (afterKey >= objectEnd) return std::nullopt;
        result = json.substr(valueStart, afterKey - valueStart);
        position = afterKey + 1;
        continue;
      }
      position = keyEnd + 1;
    } else {
      if (json[position] == '{') ++objectDepth;
      else if (json[position] == '}') --objectDepth;
      else if (json[position] == '[') ++arrayDepth;
      else if (json[position] == ']') --arrayDepth;
      ++position;
    }
  }
  return result;
}

std::optional<uint32_t> ReadJsonUint32Field(
    const std::string& json,
    const std::string& field) {
  const std::string key = "\"" + field + "\"";
  const size_t keyPosition = json.find(key);
  if (keyPosition == std::string::npos ||
      json.find(key, keyPosition + key.size()) != std::string::npos) {
    return std::nullopt;
  }
  size_t position = keyPosition + key.size();
  while (position < json.size() && (json[position] == ' ' || json[position] == '\t' ||
                                   json[position] == '\r' || json[position] == '\n')) {
    ++position;
  }
  if (position >= json.size() || json[position++] != ':') return std::nullopt;
  while (position < json.size() && (json[position] == ' ' || json[position] == '\t' ||
                                   json[position] == '\r' || json[position] == '\n')) {
    ++position;
  }
  if (position >= json.size() || json[position] < '0' || json[position] > '9') {
    return std::nullopt;
  }
  uint64_t value = 0;
  while (position < json.size() && json[position] >= '0' && json[position] <= '9') {
    value = value * 10 + static_cast<uint64_t>(json[position++] - '0');
    if (value > UINT32_MAX) return std::nullopt;
  }
  if (position < json.size() && json[position] != ',' && json[position] != '}' &&
      json[position] != ' ' && json[position] != '\t' &&
      json[position] != '\r' && json[position] != '\n') {
    return std::nullopt;
  }
  return static_cast<uint32_t>(value);
}

std::optional<std::string> ReadJsonNumberField(const std::string& json,
                                                const std::string& field) {
  const std::string key = "\"" + field + "\"";
  const size_t keyPosition = json.find(key);
  if (keyPosition == std::string::npos ||
      json.find(key, keyPosition + key.size()) != std::string::npos) {
    return std::nullopt;
  }
  size_t position = keyPosition + key.size();
  while (position < json.size() && (json[position] == ' ' || json[position] == '\t' ||
                                   json[position] == '\r' || json[position] == '\n')) {
    ++position;
  }
  if (position >= json.size() || json[position++] != ':') return std::nullopt;
  while (position < json.size() && (json[position] == ' ' || json[position] == '\t' ||
                                   json[position] == '\r' || json[position] == '\n')) {
    ++position;
  }
  const size_t valueStart = position;
  while (position < json.size() &&
         ((json[position] >= '0' && json[position] <= '9') ||
          json[position] == '-' || json[position] == '+' ||
          json[position] == '.' || json[position] == 'e' || json[position] == 'E')) {
    ++position;
  }
  if (position == valueStart ||
      (position < json.size() && json[position] != ',' && json[position] != '}' &&
       json[position] != ' ' && json[position] != '\t' &&
       json[position] != '\r' && json[position] != '\n')) {
    return std::nullopt;
  }
  const std::string value = json.substr(valueStart, position - valueStart);
  char* end = nullptr;
  const double parsed = std::strtod(value.c_str(), &end);
  if (!end || *end != '\0' || !std::isfinite(parsed)) return std::nullopt;
  return value;
}

std::optional<bool> ReadJsonBooleanField(const std::string& json,
                                         const std::string& field) {
  const std::string key = "\"" + field + "\"";
  const size_t keyPosition = json.find(key);
  if (keyPosition == std::string::npos ||
      json.find(key, keyPosition + key.size()) != std::string::npos) {
    return std::nullopt;
  }
  size_t position = keyPosition + key.size();
  while (position < json.size() && (json[position] == ' ' || json[position] == '\t' ||
                                   json[position] == '\r' || json[position] == '\n')) {
    ++position;
  }
  if (position >= json.size() || json[position++] != ':') return std::nullopt;
  while (position < json.size() && (json[position] == ' ' || json[position] == '\t' ||
                                   json[position] == '\r' || json[position] == '\n')) {
    ++position;
  }
  const bool value = json.compare(position, 4, "true") == 0;
  const bool falseValue = json.compare(position, 5, "false") == 0;
  if (!value && !falseValue) return std::nullopt;
  position += value ? 4 : 5;
  if (position < json.size() && json[position] != ',' && json[position] != '}' &&
      json[position] != ' ' && json[position] != '\t' &&
      json[position] != '\r' && json[position] != '\n') {
    return std::nullopt;
  }
  return value;
}

std::string JsonQuote(const std::string& value) {
  std::string quoted = "\"";
  quoted.reserve(value.size() + 2);
  for (const unsigned char character : value) {
    if (character == '"' || character == '\\') {
      quoted.push_back('\\');
      quoted.push_back(static_cast<char>(character));
    } else if (character < 0x20) {
      static constexpr char hex[] = "0123456789abcdef";
      quoted += "\\u00";
      quoted.push_back(hex[character >> 4]);
      quoted.push_back(hex[character & 0x0f]);
    } else {
      quoted.push_back(static_cast<char>(character));
    }
  }
  quoted.push_back('"');
  return quoted;
}

std::optional<std::string> DecodeBase64(
    const std::string& value, size_t maxBytes = 192 * 1024) {
  if (value.empty() || value.size() > (maxBytes * 4 / 3 + 4) ||
      value.size() % 4 != 0) {
    return std::nullopt;
  }
  auto Decode = [](char character) -> int {
    if (character >= 'A' && character <= 'Z') return character - 'A';
    if (character >= 'a' && character <= 'z') return character - 'a' + 26;
    if (character >= '0' && character <= '9') return character - '0' + 52;
    if (character == '+') return 62;
    if (character == '/') return 63;
    return -1;
  };
  std::string decoded;
  decoded.reserve(value.size() * 3 / 4);
  for (size_t index = 0; index < value.size(); index += 4) {
    const int a = Decode(value[index]);
    const int b = Decode(value[index + 1]);
    const int c = value[index + 2] == '=' ? 0 : Decode(value[index + 2]);
    const int d = value[index + 3] == '=' ? 0 : Decode(value[index + 3]);
    const bool last = index + 4 == value.size();
    if (a < 0 || b < 0 || c < 0 || d < 0 ||
        (value[index + 2] == '=' && (!last || value[index + 3] != '=')) ||
        (value[index + 3] == '=' && !last)) {
      return std::nullopt;
    }
    decoded.push_back(static_cast<char>((a << 2) | (b >> 4)));
    if (value[index + 2] != '=') {
      decoded.push_back(static_cast<char>((b << 4) | (c >> 2)));
    }
    if (value[index + 3] != '=') {
      decoded.push_back(static_cast<char>((c << 6) | d));
    }
  }
  return decoded;
}

bool IsSafeFrameId(const std::string& value) {
  return !value.empty() && value.size() <= 256 &&
      std::all_of(value.begin(), value.end(), [](unsigned char character) {
        return (character >= 'a' && character <= 'z') ||
            (character >= 'A' && character <= 'Z') ||
            (character >= '0' && character <= '9') ||
            character == '-' || character == '_' || character == '.';
      });
}

struct PageFrameEntry {
  std::string id;
  std::optional<std::string> parentId;
};

struct PageReadRun {
  std::vector<PageFrameEntry> frames;
  std::string rootOrigin;
  std::string title;
  std::string text;
  std::string widthCss;
  std::string heightCss;
  std::string dpr;
  size_t nodeVisits = 0;
  bool crossOriginFrame = false;
};

std::optional<std::vector<PageFrameEntry>> ReadPageFrameTree(
    const std::string& json) {
  std::vector<PageFrameEntry> entries;
  size_t position = 0;
  while (const auto object = FindJsonObjectValueAfterKey(json, "frame", position)) {
    const auto id = ReadJsonObjectStringField(
        json, "id", object->start, object->end);
    const auto parentId = ReadJsonObjectStringField(
        json, "parentId", object->start, object->end);
    if (!id || !IsSafeFrameId(*id) || entries.size() >= 16) {
      return std::nullopt;
    }
    if (std::any_of(entries.begin(), entries.end(), [&id](const PageFrameEntry& entry) {
          return entry.id == *id;
        })) {
      return std::nullopt;
    }
    entries.push_back({*id, parentId});
    position = object->end;
  }
  if (entries.empty()) return std::nullopt;
  const PageFrameEntry* root = nullptr;
  for (const auto& entry : entries) {
    if (!entry.parentId) {
      if (root) return std::nullopt;
      root = &entry;
    }
  }
  if (!root) return std::nullopt;

  std::vector<PageFrameEntry> ordered;
  ordered.push_back(*root);
  for (size_t parentIndex = 0; parentIndex < ordered.size(); ++parentIndex) {
    for (const auto& entry : entries) {
      if (entry.parentId && *entry.parentId == ordered[parentIndex].id) {
        if (std::any_of(ordered.begin(), ordered.end(), [&entry](const PageFrameEntry& item) {
              return item.id == entry.id;
            })) {
          return std::nullopt;
        }
        ordered.push_back(entry);
      }
    }
  }
  if (ordered.size() != entries.size()) return std::nullopt;
  return ordered;
}

std::optional<std::string> ReadRootFrameId(const std::string& json) {
  size_t position = 0;
  while (const auto object = FindJsonObjectValueAfterKey(json, "frame", position)) {
    const auto parentId = ReadJsonObjectStringField(
        json, "parentId", object->start, object->end);
    const auto id = ReadJsonObjectStringField(
        json, "id", object->start, object->end);
    if (!parentId && id && IsSafeFrameId(*id)) return id;
    position = object->end;
  }
  return std::nullopt;
}

std::string PageCollectorScript(
    bool includeText, uint64_t revision, size_t documentsEncountered,
    const std::string& expectedOrigin) {
  std::string script = R"JS((() => {
      const expectedOrigin = EXPECTED_ORIGIN;
    const actualOrigin = window.location.origin;
      if (expectedOrigin && actualOrigin !== expectedOrigin) {
      return btoa(unescape(encodeURIComponent(JSON.stringify({ crossOrigin: true }))));
    }
    const result = {
      pageRevision: 0,
      text: "",
      title: document.title,
      origin: actualOrigin,
      documentsEncountered: DOCUMENTS,
      omissions: ["form-value", "canvas"],
      viewport: {
        widthCss: window.innerWidth,
        heightCss: window.innerHeight,
        dpr: window.devicePixelRatio
      }
    };
    let visits = 0;
    if (!Number.isFinite(result.viewport.widthCss) ||
        !Number.isFinite(result.viewport.heightCss) ||
        !Number.isFinite(result.viewport.dpr) ||
        result.viewport.widthCss < 1 || result.viewport.heightCss < 1 ||
        result.viewport.dpr <= 0) return { error: "unavailable" };
    if ()JS";
  script += includeText ? "true" : "false";
  script += R"JS() {
      const maxNodes = 20000;
      const maxBytes = 65536;
      const parts = [];
      const omissions = new Set(result.omissions);
      const encoder = new TextEncoder();
      let bytes = 0;
      const hidden = (element, view) => {
        for (let current = element; current; current = current.parentElement) {
          const style = view.getComputedStyle(current);
          if (current.hidden || current.getAttribute("aria-hidden") === "true" ||
              style.display === "none" || style.visibility === "hidden" ||
              style.visibility === "collapse" || style.contentVisibility === "hidden" ||
              Number(style.opacity) === 0) return true;
          if (style.transform !== "none" || style.clipPath !== "none" ||
              style.filter !== "none" || style.perspective !== "none") {
            throw new Error();
          }
        }
        return false;
      };
      const intersect = (left, top, right, bottom, clip) => ({
        left: Math.max(left, clip.left),
        top: Math.max(top, clip.top),
        right: Math.min(right, clip.right),
        bottom: Math.min(bottom, clip.bottom)
      });
      const currentFrameContext = () => {
        const edges = [];
        let child = window;
        try {
          while (child !== child.top) {
            const parent = child.parent;
            const element = child.frameElement;
            if (!element || parent.location.origin !== result.origin) {
              return { crossOrigin: true };
            }
            edges.push({ child, parent, element });
            child = parent;
          }
        } catch {
          return { crossOrigin: true };
        }
        edges.reverse();
        let clip = {
          left: 0, top: 0, right: child.innerWidth, bottom: child.innerHeight
        };
        const frameChain = [];
        for (const edge of edges) {
          const { child, parent, element } = edge;
          if (hidden(element, parent)) return { hidden: true };
          const rect = element.getBoundingClientRect();
          const left = rect.left + element.clientLeft;
          const top = rect.top + element.clientTop;
          const width = element.clientWidth;
          const height = element.clientHeight;
          const scaleX = width / child.innerWidth;
          const scaleY = height / child.innerHeight;
          if (![left, top, width, height, scaleX, scaleY].every(Number.isFinite) ||
              width < 1 || height < 1 || child.innerWidth < 1 ||
              child.innerHeight < 1 || Math.abs(scaleX - 1) > 0.01 ||
              Math.abs(scaleY - 1) > 0.01 ||
              Math.abs(rect.width - element.offsetWidth) > 1 ||
              Math.abs(rect.height - element.offsetHeight) > 1) throw new Error();
          let frameClip = intersect(
            left, top, left + width, top + height, clip
          );
          frameClip = intersect(frameClip.left, frameClip.top,
            frameClip.right, frameClip.bottom, {
              left: 0, top: 0, right: parent.innerWidth, bottom: parent.innerHeight
            });
          for (let current = element.parentElement; current; current = current.parentElement) {
            const style = parent.getComputedStyle(current);
            if (style.transform !== "none" || style.clipPath !== "none" ||
                style.filter !== "none" || style.perspective !== "none") throw new Error();
            if (style.overflowX !== "visible" || style.overflowY !== "visible") {
              const bounds = current.getBoundingClientRect();
              const clipLeft = bounds.left + current.clientLeft;
              const clipTop = bounds.top + current.clientTop;
              const clipRight = clipLeft + current.clientWidth;
              const clipBottom = clipTop + current.clientHeight;
              frameClip = {
                left: style.overflowX === "visible" ? frameClip.left :
                  Math.max(frameClip.left, clipLeft),
                right: style.overflowX === "visible" ? frameClip.right :
                  Math.min(frameClip.right, clipRight),
                top: style.overflowY === "visible" ? frameClip.top :
                  Math.max(frameClip.top, clipTop),
                bottom: style.overflowY === "visible" ? frameClip.bottom :
                  Math.min(frameClip.bottom, clipBottom)
              };
            }
          }
          if (frameClip.right <= frameClip.left || frameClip.bottom <= frameClip.top) {
            return { hidden: true };
          }
          const childClip = {
            left: (frameClip.left - left) / scaleX,
            top: (frameClip.top - top) / scaleY,
            right: (frameClip.right - left) / scaleX,
            bottom: (frameClip.bottom - top) / scaleY
          };
          frameChain.push({ doc: parent.document, element, left, top, scaleX, scaleY });
          clip = childClip;
        }
        return { clip, frameChain };
      };
      const visible = (range, owner, doc, view, clip, frameChain) => {
        const rects = [...range.getClientRects()];
        if (!rects.length) return false;
        let visibleRects = 0;
        let outsideRects = 0;
        for (const rect of rects) {
          if (rect.width <= 0 || rect.height <= 0) continue;
          if (rect.right <= 0 || rect.bottom <= 0 ||
              rect.left >= view.innerWidth || rect.top >= view.innerHeight) {
            outsideRects++;
            continue;
          }
          if (rect.left < 0 || rect.top < 0 ||
              rect.right > view.innerWidth || rect.bottom > view.innerHeight) {
            throw new Error();
          }
          if (frameChain.length) {
            const clipped = intersect(rect.left, rect.top, rect.right, rect.bottom, clip);
            if (clipped.right <= clipped.left || clipped.bottom <= clipped.top) {
              outsideRects++;
              continue;
            }
            if (clipped.left !== rect.left || clipped.top !== rect.top ||
                clipped.right !== rect.right || clipped.bottom !== rect.bottom) throw new Error();
          }
          let clippedOut = false;
          for (let current = owner.parentElement; current; current = current.parentElement) {
            const style = view.getComputedStyle(current);
            if (style.overflowX !== "visible" || style.overflowY !== "visible") {
              const clip = current.getBoundingClientRect();
              if (rect.right <= clip.left || rect.bottom <= clip.top ||
                  rect.left >= clip.right || rect.top >= clip.bottom) {
                clippedOut = true;
                break;
              }
              if (rect.left < clip.left || rect.top < clip.top ||
                  rect.right > clip.right || rect.bottom > clip.bottom) throw new Error();
            }
          }
          if (clippedOut) {
            outsideRects++;
            continue;
          }
          visibleRects++;
          const inset = Math.min(1, rect.width / 4, rect.height / 4);
          for (const [x, y] of [
            [rect.left + rect.width / 2, rect.top + rect.height / 2],
            [rect.left + inset, rect.top + inset],
            [rect.right - inset, rect.top + inset],
            [rect.left + inset, rect.bottom - inset],
            [rect.right - inset, rect.bottom - inset]
          ]) {
            const target = doc.elementFromPoint(x, y);
            if (!target || !(owner === target || owner.contains(target) || target.contains(owner))) {
              throw new Error();
            }
            let pointX = x;
            let pointY = y;
            for (let index = frameChain.length - 1; index >= 0; index--) {
              const frame = frameChain[index];
              pointX = frame.left + pointX * frame.scaleX;
              pointY = frame.top + pointY * frame.scaleY;
              if (frame.doc.elementFromPoint(pointX, pointY) !== frame.element) {
                throw new Error();
              }
            }
          }
        }
        if (visibleRects && outsideRects) throw new Error();
        return visibleRects > 0;
      };
      const collect = (doc, view, clip, frameChain) => {
        if (!doc.documentElement ||
            (doc.readyState !== "interactive" && doc.readyState !== "complete")) {
          throw new Error();
        }
        const stack = [doc.documentElement];
        while (stack.length) {
          if (++visits > maxNodes) throw new Error();
          const node = stack.pop();
          if (node.nodeType === Node.ELEMENT_NODE) {
            const element = node;
            const tag = element.tagName;
            if (tag === "IFRAME" || tag === "FRAME") continue;
            if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD"].includes(tag) ||
                ["INPUT", "TEXTAREA", "SELECT", "OPTION"].includes(tag) ||
                element.isContentEditable || hidden(element, view)) continue;
            if (tag === "CANVAS") continue;
            const children = element.childNodes;
            if (children.length > maxNodes - visits) throw new Error();
            for (let index = children.length - 1; index >= 0; index--) {
              stack.push(children[index]);
            }
          } else if (node.nodeType === Node.TEXT_NODE) {
            const owner = node.parentElement;
            if (!owner || hidden(owner, view)) continue;
            for (let offset = 0; offset < node.length;) {
              let end = Math.min(node.length, offset + 64);
              if (end < node.length &&
                  node.data.charCodeAt(end - 1) >= 0xd800 &&
                  node.data.charCodeAt(end - 1) <= 0xdbff &&
                  node.data.charCodeAt(end) >= 0xdc00 &&
                  node.data.charCodeAt(end) <= 0xdfff) end--;
              const range = doc.createRange();
              range.setStart(node, offset);
              range.setEnd(node, end);
              const chunk = node.substringData(offset, end - offset);
              if (visible(range, owner, doc, view, clip, frameChain)) {
                const length = encoder.encode(chunk).length;
                bytes += length;
                if (bytes > maxBytes) throw new Error();
                parts.push(chunk);
              }
              offset = end;
            }
          }
        }
      };
      try {
        const frameContext = currentFrameContext();
        if (frameContext.crossOrigin) {
          return btoa(unescape(encodeURIComponent(JSON.stringify({ crossOrigin: true }))));
        }
        if (!frameContext.hidden) {
          collect(document, window, frameContext.clip, frameContext.frameChain);
        }
      } catch {
        return { error: "unavailable" };
      }
      result.omissions = [...omissions];
      result.text = parts.join("");
      result.viewport.utf8Bytes = bytes;
    }
    result.pageRevision = REVISION;
    const encodeText = (value) => btoa(unescape(encodeURIComponent(value)));
    const serialized = JSON.stringify({
      textBase64: encodeText(result.text),
      titleBase64: encodeText(result.title),
      originBase64: encodeText(result.origin),
      widthCss: result.viewport.widthCss,
      heightCss: result.viewport.heightCss,
      dpr: result.viewport.dpr,
      nodeVisits: visits,
      documentsEncountered: result.documentsEncountered
    });
    if (new TextEncoder().encode(serialized).length > 128 * 1024) {
      return { error: "unavailable" };
    }
    return btoa(unescape(encodeURIComponent(serialized)));
  })())JS";
  const std::string revisionMarker = "REVISION";
  const size_t revisionPosition = script.find(revisionMarker);
  if (revisionPosition != std::string::npos) {
    script.replace(revisionPosition, revisionMarker.size(), std::to_string(revision));
  }
  const std::string documentsMarker = "DOCUMENTS";
  const size_t documentsPosition = script.find(documentsMarker);
  if (documentsPosition != std::string::npos) {
    script.replace(documentsPosition, documentsMarker.size(),
        std::to_string(documentsEncountered));
  }
  const std::string originMarker = "EXPECTED_ORIGIN";
  const size_t originPosition = script.find(originMarker);
  if (originPosition != std::string::npos) {
    script.replace(originPosition, originMarker.size(), JsonQuote(expectedOrigin));
  }
  return script;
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
      InstanceMethod("loadReferenceBlank", &WebView2Host::LoadReferenceBlank),
      InstanceMethod("loadReferenceUrl", &WebView2Host::LoadReferenceUrl),
      InstanceMethod("navigateReferenceUrl", &WebView2Host::NavigateReferenceUrl),
      InstanceMethod("goBack", &WebView2Host::GoBack),
      InstanceMethod("goForward", &WebView2Host::GoForward),
      InstanceMethod("reloadReference", &WebView2Host::ReloadReference),
      InstanceMethod("setBounds", &WebView2Host::SetBounds),
      InstanceMethod("setZoomFactor", &WebView2Host::SetZoomFactor),
      InstanceMethod("setVisible", &WebView2Host::SetVisible),
      InstanceMethod("setManualInput", &WebView2Host::SetManualInput),
      InstanceMethod("focus", &WebView2Host::Focus),
      InstanceMethod("releaseFocus", &WebView2Host::ReleaseFocus),
      InstanceMethod("captureLocal", &WebView2Host::CaptureLocal),
      InstanceMethod("pageCollectorCapabilities", &WebView2Host::PageCollectorCapabilities),
      InstanceMethod("initializePageTracker", &WebView2Host::InitializePageTracker),
      InstanceMethod("readPageInfo", &WebView2Host::ReadPageInfo),
      InstanceMethod("readVisiblePage", &WebView2Host::ReadVisiblePage),
      InstanceMethod("pageRevision", &WebView2Host::PageRevision),
      InstanceMethod("currentUri", &WebView2Host::CurrentUri),
      InstanceMethod("isPageStampCurrent", &WebView2Host::IsPageStampCurrent),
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
      const bool agentControlOption =
          optionKeys.Length() == 2 && options.HasOwnProperty("authorReference") &&
          options.HasOwnProperty("agentControlPort");
      if ((optionKeys.Length() != 1 && !agentControlOption) ||
          !optionKeys.Get(uint32_t{0}).IsString()) {
        Napi::TypeError::New(env, "The fixture debugging option is invalid.")
            .ThrowAsJavaScriptException();
        return;
      }
      const std::string optionName = agentControlOption
          ? std::string("authorReference")
          : optionKeys.Get(uint32_t{0}).As<Napi::String>().Utf8Value();
      if (optionName == "authorReference") {
        const Napi::Value authorValue = options.Get("authorReference");
        if (!authorValue.IsBoolean() || !authorValue.As<Napi::Boolean>().Value()) {
          Napi::TypeError::New(env, "The author reference option is invalid.")
              .ThrowAsJavaScriptException();
          return;
        }
        if (agentControlOption) {
          const Napi::Value portValue = options.Get("agentControlPort");
          const double port = portValue.IsNumber()
              ? portValue.As<Napi::Number>().DoubleValue()
              : -1;
          if (!std::isfinite(port) || std::floor(port) != port || port < 1 || port > 65535) {
            Napi::RangeError::New(env, "The agent control port is invalid.")
                .ThrowAsJavaScriptException();
            return;
          }
          agentControlPort_ = static_cast<UINT16>(port);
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
  Napi::Value NavigateHistory(const Napi::CallbackInfo& info, int action) {
    Napi::Env env = info.Env();
    if (info.Length() != 0) {
      Napi::TypeError::New(env, "The browser navigation action has invalid arguments.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }
    if (!authorReferenceEnabled_ || !webView_ || closed_ || processFailed_ ||
        loadPending_ || navigationPending_ || popupPending_ || popupController_) {
      return Napi::Boolean::New(env, false);
    }
    if (action == 0 || action == 1) {
      BOOL available = FALSE;
      const HRESULT result = action == 0
          ? webView_->get_CanGoBack(&available)
          : webView_->get_CanGoForward(&available);
      if (FAILED(result)) return ThrowNative(env, "navigate", "read-history-state", result);
      if (!available) return Napi::Boolean::New(env, false);
    } else if (!loaded_) {
      return Napi::Boolean::New(env, false);
    }

    navigationRequested_ = true;
    navigationPending_ = true;
    navigationError_ = -1;
    const HRESULT result = action == 0
        ? webView_->GoBack()
        : action == 1 ? webView_->GoForward() : webView_->Reload();
    if (FAILED(result)) {
      navigationRequested_ = false;
      navigationPending_ = false;
      navigationError_ = 0;
      return ThrowNative(env, "navigate", "start-history-navigation", result);
    }
    return Napi::Boolean::New(env, true);
  }

  void EmitDiagnostic(const char* phase, const char* step, std::optional<HRESULT> result,
                      const std::string& uriScheme = "", const std::string& mimePrefix = "",
                      int webErrorStatus = -1, int httpStatus = -1,
                      const CaptureViewportMetrics* viewport = nullptr,
                      UINT64 navigationId = 0, const char* navigationKind = "",
                      int isErrorPage = -1, int processFailedKind = -1,
                      int processFailedReason = -1, int processFailedExitCode = INT_MIN) {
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
      if (navigationId != 0) {
        event.Set("navigationId", Napi::String::New(env, std::to_string(navigationId)));
        event.Set("navigationKind", Napi::String::New(env, navigationKind));
      }
      if (isErrorPage >= 0) {
        event.Set("isErrorPage", Napi::Boolean::New(env, isErrorPage != 0));
      }
      if (processFailedKind >= 0) {
        event.Set("processFailedKind", Napi::Number::New(env, processFailedKind));
      }
      if (processFailedReason >= 0) {
        event.Set("processFailedReason", Napi::Number::New(env, processFailedReason));
      }
      if (processFailedExitCode != INT_MIN) {
        event.Set("processFailedExitCode", Napi::Number::New(env, processFailedExitCode));
      }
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

  bool AdvancePageRevision(bool mainNavigation) {
    constexpr uint64_t maximumSafeInteger = 9007199254740991ULL;
    if (pageRevision_ >= maximumSafeInteger ||
        (mainNavigation && navigationGeneration_ >= maximumSafeInteger)) {
      processFailed_ = true;
      loaded_ = false;
      if (!SetNativeManualInput(false)) inputGateReady_ = false;
      if (hostWindow_ && IsWindow(hostWindow_)) ShowWindow(hostWindow_, SW_HIDE);
      if (controller_) controller_->put_IsVisible(FALSE);
      return false;
    }
    ++pageRevision_;
    if (mainNavigation) ++navigationGeneration_;
    return true;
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
    const HRESULT ssoResult = options->put_AllowSingleSignOnUsingOSPrimaryAccount(
        authorReferenceEnabled_ ? TRUE : FALSE);
    if (FAILED(ssoResult)) {
      RejectNative(initPending_, "init", "set-os-account-sso", ssoResult);
      FinishInitRef();
      return promise;
    }
    EmitDiagnostic("init", authorReferenceEnabled_
        ? "os-account-sso-enabled" : "os-account-sso-disabled", ssoResult);
    // Grayscale text anti-aliasing matches the Pack preview, which uses the
    // same switch, so source and preview captures compare like for like.
    std::wstring browserArguments = L"--disable-lcd-text";
    if (fixtureDebuggingEnabled_ || agentControlPort_ != 0) {
      // Chromium binds the debugging port to loopback. Main connects Playwright
      // to it only while the author shares the page with the agent.
      browserArguments += L" --remote-debugging-port=" +
          std::to_wstring(fixtureDebuggingEnabled_ ? fixtureDebugPort_ : agentControlPort_) +
          L" --remote-debugging-address=127.0.0.1";
      if (agentControlPort_ != 0) {
        browserArguments +=
            L" --disable-background-timer-throttling"
            L" --disable-renderer-backgrounding"
            L" --disable-backgrounding-occluded-windows";
      }
    }
    const HRESULT argumentResult =
        options->put_AdditionalBrowserArguments(browserArguments.c_str());
    if (FAILED(argumentResult)) {
      RejectNative(initPending_, "init", "set-browser-arguments", argumentResult);
      FinishInitRef();
      return promise;
    }
    environmentCreationStarted_ = true;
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
    if (!authorReferenceEnabled_) {
      result = FailAt("add-all-resource-filter", webView_->AddWebResourceRequestedFilter(
          L"*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL));
      if (FAILED(result)) return result;
    }
    failureStep_ = "register-navigation-starting";
    result = webView_->add_NavigationStarting(
        Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
              LPWSTR uri = nullptr;
              const HRESULT uriResult = args->get_Uri(&uri);
              UINT64 diagnosticNavigationId = 0;
              const bool hasDiagnosticNavigationId =
                  SUCCEEDED(args->get_NavigationId(&diagnosticNavigationId));
              EmitDiagnostic("load", "navigation-starting", std::nullopt, "", "", -1, -1,
                             nullptr, hasDiagnosticNavigationId ? diagnosticNavigationId : 0,
                             "main");
              const bool fixtureNavigation = SUCCEEDED(uriResult) && uri &&
                  !authorReferenceEnabled_ && loadPending_ && !initialNavigationSeen_ &&
                  (wcscmp(uri, L"about:blank") == 0 ||
                   (UriScheme(uri) == "data" && DataMimePrefix(uri) == "text/html"));
              const bool initialAuthorBlank = SUCCEEDED(uriResult) && uri &&
                  authorReferenceEnabled_ && loadPending_ && !initialNavigationSeen_ &&
                  wcscmp(uri, L"about:blank") == 0;
              const bool authorNavigation = authorReferenceEnabled_ &&
                  SUCCEEDED(uriResult) && (IsHttpAuthorUri(uri) || initialAuthorBlank);
              const bool allow = SUCCEEDED(uriResult) && uri &&
                  (fixtureNavigation || authorNavigation);
              if (allow) {
                initialNavigationSeen_ = true;
                if (authorReferenceEnabled_) {
                  UINT64 navigationId = 0;
                  hasNavigationId_ = SUCCEEDED(args->get_NavigationId(&navigationId));
                  if (hasNavigationId_) navigationId_ = navigationId;
                  navigationRequested_ = false;
                  if (!AdvancePageRevision(true)) {
                    CoTaskMemFree(uri);
                    args->put_Cancel(TRUE);
                    return S_OK;
                  }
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
              UINT64 diagnosticNavigationId = 0;
              const bool hasDiagnosticNavigationId =
                  SUCCEEDED(args->get_NavigationId(&diagnosticNavigationId));
              EmitDiagnostic("load", "frame-navigation-starting", std::nullopt, "", "", -1, -1,
                             nullptr, hasDiagnosticNavigationId ? diagnosticNavigationId : 0,
                             "frame");
              const bool allowFrame = authorReferenceEnabled_ && SUCCEEDED(uriResult) && uri &&
                  (IsHttpAuthorUri(uri) ||
                   wcscmp(uri, L"about:blank") == 0 ||
                   wcscmp(uri, L"about:srcdoc") == 0);
              if (allowFrame) {
                if (!AdvancePageRevision(false)) {
                  CoTaskMemFree(uri);
                  return args->put_Cancel(TRUE);
                }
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

    failureStep_ = "register-content-loading";
    result = webView_->add_ContentLoading(
        Callback<ICoreWebView2ContentLoadingEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2ContentLoadingEventArgs* args) -> HRESULT {
              UINT64 navigationId = 0;
              BOOL isErrorPage = FALSE;
              const bool hasNavigationId = SUCCEEDED(args->get_NavigationId(&navigationId));
              const bool hasErrorPage = SUCCEEDED(args->get_IsErrorPage(&isErrorPage));
              EmitDiagnostic("load", "content-loading", std::nullopt, "", "", -1, -1, nullptr,
                             hasNavigationId ? navigationId : 0, "main",
                             hasErrorPage ? static_cast<int>(isErrorPage) : -1);
              return S_OK;
            }).Get(), &contentLoadingToken_);
    if (FAILED(result)) return result;
    hasContentLoadingToken_ = true;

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
            [this](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
              COREWEBVIEW2_PROCESS_FAILED_KIND kind;
              const HRESULT kindResult = args->get_ProcessFailedKind(&kind);
              ComPtr<ICoreWebView2ProcessFailedEventArgs2> extended;
              COREWEBVIEW2_PROCESS_FAILED_REASON reason;
              int exitCode = INT_MIN;
              bool hasReason = false;
              bool hasExitCode = false;
              if (SUCCEEDED(args->QueryInterface(IID_PPV_ARGS(&extended)))) {
                hasReason = SUCCEEDED(extended->get_Reason(&reason));
                INT32 nativeExitCode = 0;
                hasExitCode = SUCCEEDED(extended->get_ExitCode(&nativeExitCode));
                if (hasExitCode) exitCode = static_cast<int>(nativeExitCode);
              }
              EmitDiagnostic(
                  "process", "process-failed", std::nullopt, "", "", -1, -1, nullptr, 0, "",
                  -1, SUCCEEDED(kindResult) ? static_cast<int>(kind) : -1,
                  hasReason ? static_cast<int>(reason) : -1, exitCode);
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
                Reject(pageReadPending_, "The page could not be read safely.");
              });
              loadPending_.reset();
              pageReadPending_.reset();
              FinishLoadRef();
              FinishPageReadRef();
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

  Napi::Value GoBack(const Napi::CallbackInfo& info) {
    return NavigateHistory(info, 0);
  }

  Napi::Value GoForward(const Napi::CallbackInfo& info) {
    return NavigateHistory(info, 1);
  }

  Napi::Value ReloadReference(const Napi::CallbackInfo& info) {
    return NavigateHistory(info, 2);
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

  Napi::Value LoadReferenceBlank(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 0 || !authorReferenceEnabled_ || !webView_ || closed_ ||
        loaded_ || loadPending_) {
      Napi::TypeError::New(env, "The empty author browser cannot be loaded.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }
    loadPending_ = std::make_shared<Pending>(env);
    initialNavigationSeen_ = false;
    lastHttpStatus_ = -1;
    Ref();
    loadRefHeld_ = true;
    const Napi::Promise promise = loadPending_->deferred.Promise();
    const HRESULT result = webView_->Navigate(L"about:blank");
    if (FAILED(result)) {
      RejectNative(loadPending_, "load", "navigate-to-empty-reference", result);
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

  Napi::Value SetZoomFactor(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 1 || !info[0].IsNumber() || !controller_) {
      Napi::TypeError::New(env, "The browser scale is invalid.").ThrowAsJavaScriptException();
      return env.Undefined();
    }
    const double zoomFactor = info[0].As<Napi::Number>().DoubleValue();
    if (!std::isfinite(zoomFactor) || zoomFactor <= 0 || zoomFactor > 1) {
      Napi::RangeError::New(env, "The browser scale is outside the allowed range.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }
    return Napi::Boolean::New(env, SUCCEEDED(controller_->put_ZoomFactor(zoomFactor)));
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
    const bool keepBackgroundCompositor =
        !visible && agentControlPort_ != 0 && loaded_ && !closed_ && !processFailed_ &&
        !popupController_ && !popupPending_;
    if (controller_ && FAILED(controller_->put_IsVisible(
        ((visible || keepBackgroundCompositor) && !popupController_ && !popupPending_) ? TRUE : FALSE))) {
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
    if (info.Length() != 0 || !IsControllerParentOwned()) {
      return Napi::Boolean::New(info.Env(), false);
    }
    return Napi::Boolean::New(
        info.Env(), ReleaseHostInputFocusAndCapture(hostWindow_, parent_, inputGateThreadId_));
  }

  Napi::Value PageCollectorCapabilities(const Napi::CallbackInfo& info) {
    if (info.Length() != 0) {
      Napi::TypeError::New(info.Env(), "The page collector capability request is invalid.")
          .ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    Napi::Object capabilities = Napi::Object::New(info.Env());
    const char* status = authorReferenceEnabled_ ? "supported" : "unsupported";
    capabilities.Set("viewportRevision", status);
    capabilities.Set("textVisibility", status);
    return capabilities;
  }

  Napi::Value InitializePageTracker(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (info.Length() != 0 || !authorReferenceEnabled_ || !webView_ ||
        !loaded_ || closed_ || processFailed_ || navigationPending_ ||
        popupPending_ || popupController_) {
      Napi::Error::New(env, "The page revision tracker is unavailable.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }
    pageTrackerInitialized_ = true;
    auto result = Napi::Promise::Deferred::New(env);
    result.Resolve(env.Undefined());
    return result.Promise();
  }

  Napi::Value PageRevision(const Napi::CallbackInfo& info) {
    if (info.Length() != 0 || !authorReferenceEnabled_ ||
        !pageTrackerInitialized_ || closed_ || processFailed_ ||
        pageRevision_ == 0 || pageRevision_ > 9007199254740991ULL) {
      Napi::Error::New(info.Env(), "The native page revision is unavailable.")
          .ThrowAsJavaScriptException();
      return info.Env().Undefined();
    }
    return Napi::Number::New(info.Env(), static_cast<double>(pageRevision_));
  }

  Napi::Value CurrentUri(const Napi::CallbackInfo& info) {
    if (info.Length() != 0 || !authorReferenceEnabled_ || !webView_ ||
        closed_ || processFailed_) {
      return info.Env().Null();
    }
    LPWSTR source = nullptr;
    if (FAILED(webView_->get_Source(&source)) || !source) return info.Env().Null();
    const std::string uri = ToUtf8(source);
    CoTaskMemFree(source);
    return uri.empty() ? info.Env().Null() : Napi::String::New(info.Env(), uri);
  }

  Napi::Value IsPageStampCurrent(const Napi::CallbackInfo& info) {
    if (info.Length() != 1 || !info[0].IsObject() || info[0].IsArray()) {
      return Napi::Boolean::New(info.Env(), false);
    }
    const auto stamp = info[0].As<Napi::Object>();
    const auto keys = stamp.GetPropertyNames();
    if (keys.Length() != 6 || !stamp.Get("browserId").IsString() ||
        !stamp.Get("ownerGeneration").IsNumber() ||
        !stamp.Get("connectionRevision").IsNumber() ||
        !stamp.Get("navigationGeneration").IsNumber() ||
        !stamp.Get("pageRevision").IsNumber() ||
        !stamp.Get("controlEpoch").IsNumber()) {
      return Napi::Boolean::New(info.Env(), false);
    }
    const double navigationGeneration = stamp.Get("navigationGeneration")
        .As<Napi::Number>().DoubleValue();
    const double pageRevision = stamp.Get("pageRevision").As<Napi::Number>().DoubleValue();
    return Napi::Boolean::New(info.Env(),
        authorReferenceEnabled_ && pageTrackerInitialized_ && webView_ &&
        !closed_ && !processFailed_ && !navigationPending_ &&
        std::isfinite(navigationGeneration) &&
        navigationGeneration == static_cast<double>(navigationGeneration_) &&
        std::isfinite(pageRevision) &&
        pageRevision >= 1 && pageRevision <= 9007199254740991.0);
  }

  Napi::Value ReadPageInfo(const Napi::CallbackInfo& info) {
    return StartPageRead(info, false);
  }

  Napi::Value ReadVisiblePage(const Napi::CallbackInfo& info) {
    return StartPageRead(info, true);
  }

  Napi::Value StartPageRead(const Napi::CallbackInfo& info, bool includeText) {
    Napi::Env env = info.Env();
    if (info.Length() != 0 || !authorReferenceEnabled_ ||
        !pageTrackerInitialized_ || !webView_ || !loaded_ ||
        closed_ || processFailed_ || navigationPending_ ||
        popupPending_ || popupController_ || pageReadPending_ ||
        pageRevision_ == 0 || pageRevision_ > 9007199254740991ULL) {
      Napi::Error::New(env, "The page could not be read safely.")
          .ThrowAsJavaScriptException();
      return env.Undefined();
    }
    auto pending = std::make_shared<Pending>(env);
    pageReadPending_ = pending;
    pageReadIncludesText_ = includeText;
    pageReadRevision_ = pageRevision_;
    pageReadNavigationGeneration_ = navigationGeneration_;
    Ref();
    pageReadRefHeld_ = true;
    const Napi::Promise promise = pending->deferred.Promise();
    auto run = std::make_shared<PageReadRun>();
    const HRESULT result = webView_->CallDevToolsProtocolMethod(
        L"Page.getFrameTree", L"{}",
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [this, env, pending, run](HRESULT status, LPCWSTR response) -> HRESULT {
              if (pageReadPending_ != pending) return S_OK;
              if (FAILED(status) || !response || closed_ || processFailed_) {
                FinishPageRead(env, pending, nullptr);
                return S_OK;
              }
              const std::string tree = ToUtf8(response);
              if (pageReadIncludesText_ && tree.size() > 64 * 1024) {
                FinishPageRead(env, pending, nullptr);
                return S_OK;
              }
              const auto frameId = ReadRootFrameId(tree);
              if (!frameId || !IsSafeFrameId(*frameId)) {
                FinishPageRead(env, pending, nullptr);
                return S_OK;
              }
              if (pageReadIncludesText_) {
                auto frames = ReadPageFrameTree(tree);
                if (!frames || frames->empty() || frames->front().id != *frameId) {
                  FinishPageRead(env, pending, nullptr);
                  return S_OK;
                }
                run->frames = std::move(*frames);
              } else {
                run->frames.push_back({*frameId, std::nullopt});
              }
              StartPageWorld(env, pending, run, 0);
              return S_OK;
            }).Get());
    if (FAILED(result)) FinishPageRead(env, pending, nullptr);
    return promise;
  }

  void StartPageWorld(
      Napi::Env env, PendingPtr pending, std::shared_ptr<PageReadRun> run,
      size_t frameIndex) {
    if (pageReadPending_ != pending || closed_ || processFailed_ ||
        navigationPending_ || pageReadRevision_ != pageRevision_ ||
        pageReadNavigationGeneration_ != navigationGeneration_) {
      FinishPageRead(env, pending, nullptr);
      return;
    }
    if (frameIndex >= run->frames.size()) {
      FinishPageRead(env, pending, nullptr);
      return;
    }
    const std::string& frameId = run->frames[frameIndex].id;
    const std::string parameters = "{\"frameId\":" + JsonQuote(frameId) +
        ",\"worldName\":\"DemoCreatorFixedPageCollector\",\"grantUniveralAccess\":false}";
    const HRESULT result = webView_->CallDevToolsProtocolMethod(
        L"Page.createIsolatedWorld", ToWide(parameters).c_str(),
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [this, env, pending, run, frameIndex](HRESULT status, LPCWSTR response) -> HRESULT {
              if (pageReadPending_ != pending) return S_OK;
              if (FAILED(status) || !response || closed_ || processFailed_ ||
                  navigationPending_ || pageReadRevision_ != pageRevision_ ||
                  pageReadNavigationGeneration_ != navigationGeneration_) {
                FinishPageRead(env, pending, nullptr);
                return S_OK;
              }
              const auto contextId = ReadJsonUint32Field(ToUtf8(response), "executionContextId");
              if (!contextId || *contextId == 0) {
                FinishPageRead(env, pending, nullptr);
                return S_OK;
              }
              StartPageEvaluation(env, pending, run, frameIndex, *contextId);
              return S_OK;
            }).Get());
    if (FAILED(result)) FinishPageRead(env, pending, nullptr);
  }

  void StartPageEvaluation(
      Napi::Env env, PendingPtr pending, std::shared_ptr<PageReadRun> run,
      size_t frameIndex, uint32_t contextId) {
    if (pageReadPending_ != pending || closed_ || processFailed_ ||
        navigationPending_ || pageReadRevision_ != pageRevision_ ||
        pageReadNavigationGeneration_ != navigationGeneration_) {
      FinishPageRead(env, pending, nullptr);
      return;
    }
    const size_t documentsEncountered = pageReadIncludesText_ ? run->frames.size() : 1;
    const std::string expectedOrigin = frameIndex == 0 ? "" : run->rootOrigin;
    const std::string expression = PageCollectorScript(
        pageReadIncludesText_, pageReadRevision_, documentsEncountered, expectedOrigin);
    const std::string parameters = "{\"expression\":" + JsonQuote(expression) +
        ",\"contextId\":" + std::to_string(contextId) +
        ",\"returnByValue\":true,\"awaitPromise\":true}";
    const HRESULT evaluateResult = webView_->CallDevToolsProtocolMethod(
        L"Runtime.evaluate", ToWide(parameters).c_str(),
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [this, env, pending, run, frameIndex](HRESULT status, LPCWSTR response) -> HRESULT {
              if (pageReadPending_ != pending) return S_OK;
              if (FAILED(status) || !response || closed_ || processFailed_ ||
                  navigationPending_ || pageReadRevision_ != pageRevision_ ||
                  pageReadNavigationGeneration_ != navigationGeneration_) {
                FinishPageRead(env, pending, nullptr);
                return S_OK;
              }
              const std::string protocolResult = ToUtf8(response);
              const auto encoded = ReadJsonStringField(
                  protocolResult, "value", 0, protocolResult.size());
              if (!encoded) {
                FinishPageRead(env, pending, nullptr);
                return S_OK;
              }
              const auto decoded = DecodeBase64(*encoded);
              if (!decoded || decoded->size() > 128 * 1024 ||
                  decoded->size() < 2 || decoded->front() != '{' ||
                  decoded->back() != '}') {
                FinishPageRead(env, pending, nullptr);
                return S_OK;
              }
              const auto crossOrigin = ReadJsonBooleanField(*decoded, "crossOrigin");
              if (crossOrigin && *crossOrigin) {
                if (frameIndex == 0) {
                  FinishPageRead(env, pending, nullptr);
                  return S_OK;
                }
                run->crossOriginFrame = true;
              } else {
                const auto nodeVisits = ReadJsonUint32Field(*decoded, "nodeVisits");
                const auto textBase64 = ReadJsonStringField(
                    *decoded, "textBase64", 0, decoded->size());
                std::optional<std::string> text;
                if (textBase64) {
                  if (textBase64->empty()) text = std::string();
                  else text = DecodeBase64(*textBase64);
                }
                if (!nodeVisits || *nodeVisits > 20000 - run->nodeVisits ||
                    !text || text->size() > 65536 - run->text.size()) {
                  FinishPageRead(env, pending, nullptr);
                  return S_OK;
                }
                run->nodeVisits += *nodeVisits;
                run->text += *text;
                if (frameIndex == 0) {
                  const auto titleBase64 = ReadJsonStringField(
                      *decoded, "titleBase64", 0, decoded->size());
                  const auto originBase64 = ReadJsonStringField(
                      *decoded, "originBase64", 0, decoded->size());
                  const auto widthCss = ReadJsonNumberField(*decoded, "widthCss");
                  const auto heightCss = ReadJsonNumberField(*decoded, "heightCss");
                  const auto dpr = ReadJsonNumberField(*decoded, "dpr");
                  std::optional<std::string> title;
                  if (titleBase64) {
                    if (titleBase64->empty()) title = std::string();
                    else title = DecodeBase64(*titleBase64);
                  }
                  const auto origin = originBase64 ? DecodeBase64(*originBase64) : std::nullopt;
                  if (!title || !origin || origin->empty() ||
                      !widthCss || !heightCss || !dpr ||
                      std::strtod(widthCss->c_str(), nullptr) <= 0 ||
                      std::strtod(heightCss->c_str(), nullptr) <= 0 ||
                      std::strtod(dpr->c_str(), nullptr) <= 0) {
                    FinishPageRead(env, pending, nullptr);
                    return S_OK;
                  }
                  run->title = *title;
                  run->rootOrigin = *origin;
                  run->widthCss = *widthCss;
                  run->heightCss = *heightCss;
                  run->dpr = *dpr;
                } else if (run->rootOrigin.empty()) {
                  FinishPageRead(env, pending, nullptr);
                  return S_OK;
                }
              }
              if (frameIndex + 1 < run->frames.size()) {
                StartPageWorld(env, pending, run, frameIndex + 1);
                return S_OK;
              }
              const size_t documentsEncountered =
                  pageReadIncludesText_ ? run->frames.size() : 1;
              std::string pageResult =
                  "{\"text\":" + JsonQuote(run->text) +
                  ",\"title\":" + JsonQuote(run->title) +
                  ",\"documentsEncountered\":" + std::to_string(documentsEncountered) +
                  ",\"omissions\":[\"form-value\",\"canvas\"";
              if (run->crossOriginFrame) pageResult += ",\"cross-origin-frame\"";
              pageResult += "],\"pageRevision\":" + std::to_string(pageReadRevision_) +
                  ",\"viewport\":{\"widthCss\":" + run->widthCss +
                  ",\"heightCss\":" + run->heightCss +
                  ",\"dpr\":" + run->dpr +
                  ",\"utf8Bytes\":" + std::to_string(run->text.size()) + "}}";
              if (pageResult.size() > 128 * 1024) {
                FinishPageRead(env, pending, nullptr);
                return S_OK;
              }
              FinishPageRead(env, pending, pageResult.c_str());
              return S_OK;
            }).Get());
    if (FAILED(evaluateResult)) FinishPageRead(env, pending, nullptr);
  }

  void FinishPageRead(Napi::Env env, PendingPtr pending, const char* result) {
    if (pageReadPending_ != pending) return;
    const bool current = result && !closed_ && !processFailed_ &&
        !navigationPending_ && pageReadRevision_ == pageRevision_ &&
        pageReadNavigationGeneration_ == navigationGeneration_;
    pageReadPending_.reset();
    FinishPageReadRef();
    InJs(env, [&] {
      if (!current) {
        Reject(pending, "The page could not be read safely.");
      } else {
        Resolve(pending, Napi::String::New(env, result));
      }
    });
  }

  void FinishPageReadRef() {
    if (pageReadRefHeld_) {
      pageReadRefHeld_ = false;
      Unref();
    }
    MaybeUninitializeCom();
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
    capturePending_ = std::make_shared<Pending>(env);
    Ref();
    captureRefHeld_ = true;
    const Napi::Promise promise = capturePending_->deferred.Promise();
    const HRESULT result = webView_->CallDevToolsProtocolMethod(
        L"Page.captureScreenshot",
        L"{\"format\":\"png\",\"fromSurface\":true,\"captureBeyondViewport\":false}",
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [this, env](HRESULT captureResult, LPCWSTR response) -> HRESULT {
              auto pending = capturePending_;
              if (!pending) {
                FinishCaptureRef();
                return S_OK;
              }
              if (closed_ || processFailed_ || FAILED(captureResult) || !response) {
                QueueCaptureCompletion(env, pending, {}, "The local browser capture failed.",
                                       FAILED(captureResult) ? std::optional<HRESULT>(captureResult) : std::nullopt);
                return S_OK;
              }
              std::string json = ToUtf8(response);
              auto encoded = ReadJsonStringField(json, "data", 0, json.size());
              auto decoded = encoded
                  ? DecodeBase64(*encoded, kMaxCaptureBytes)
                  : std::nullopt;
              const auto clearCaptureCopies = [&] {
                if (decoded && !decoded->empty()) {
                  SecureZeroMemory(decoded->data(), decoded->size());
                }
                if (encoded && !encoded->empty()) {
                  SecureZeroMemory(encoded->data(), encoded->size());
                }
                if (!json.empty()) SecureZeroMemory(json.data(), json.size());
              };
              uint32_t width = 0;
              uint32_t height = 0;
              if (!decoded || decoded->empty() || decoded->size() > kMaxCaptureBytes ||
                  !IsPng(reinterpret_cast<const uint8_t*>(decoded->data()),
                         decoded->size(), &width, &height)) {
                clearCaptureCopies();
                QueueCaptureCompletion(env, pending, {}, "The browser returned an invalid PNG.", std::nullopt);
                return S_OK;
              }
              std::vector<uint8_t> resultBytes(decoded->begin(), decoded->end());
              clearCaptureCopies();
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
    BOOL canGoBack = FALSE;
    BOOL canGoForward = FALSE;
    if (webView_ && !closed_) {
      webView_->get_CanGoBack(&canGoBack);
      webView_->get_CanGoForward(&canGoForward);
    }
    state.Set("ready", Napi::Boolean::New(env, webView_ && controller_ && !closed_));
    state.Set("loaded", Napi::Boolean::New(env, loaded_));
    state.Set("processFailed", Napi::Boolean::New(env, processFailed_));
    state.Set("inputGateReady", Napi::Boolean::New(env, inputGateReady_));
    state.Set("manualInputEnabled", Napi::Boolean::New(env, manualInputEnabled_));
    state.Set("navigationGeneration", Napi::Number::New(
        env, static_cast<double>(navigationGeneration_)));
    state.Set("navigationPending", Napi::Boolean::New(env, navigationPending_));
    state.Set("navigationError", Napi::Number::New(env, navigationError_));
    state.Set("canGoBack", Napi::Boolean::New(env, canGoBack));
    state.Set("canGoForward", Napi::Boolean::New(env, canGoForward));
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
      Reject(pageReadPending_, "The page could not be read safely.");
    });
    initPending_.reset();
    loadPending_.reset();
    capturePending_.reset();
    fixtureIdentityPending_.reset();
    pageReadPending_.reset();
    FinishPageReadRef();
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
    if (nativeCloseSucceeded_ && !environmentCreationStarted_) {
      return Napi::Boolean::New(env, true);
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
      if (hasContentLoadingToken_ && !Removed(webView_->remove_ContentLoading(contentLoadingToken_))) succeeded = false;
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
        !fixtureIdentityRefHeld_ && !pageReadRefHeld_ && !popupRefHeld_) {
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
  PendingPtr pageReadPending_;
  EventRegistrationToken navigationToken_{};
  EventRegistrationToken frameNavigationToken_{};
  EventRegistrationToken contentLoadingToken_{};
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
  bool pageReadRefHeld_ = false;
  bool closed_ = false;
  bool closeAttempted_ = false;
  bool nativeCloseSucceeded_ = false;
  bool environmentCreationStarted_ = false;
  bool loaded_ = false;
  bool processFailed_ = false;
  bool fixtureDebuggingEnabled_ = false;
  bool authorReferenceEnabled_ = false;
  UINT16 agentControlPort_ = 0;
  uint64_t navigationGeneration_ = 0;
  uint64_t pageRevision_ = 0;
  uint64_t pageReadRevision_ = 0;
  uint64_t pageReadNavigationGeneration_ = 0;
  bool pageTrackerInitialized_ = false;
  bool pageReadIncludesText_ = false;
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
  bool hasContentLoadingToken_ = false;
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
