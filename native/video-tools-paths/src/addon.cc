#define WIN32_LEAN_AND_MEAN
#include <node_api.h>
#include <windows.h>
#include <shlobj.h>
#include <winioctl.h>
#include <bcrypt.h>

#include <array>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace {

constexpr uint64_t kMaxToolBytes = 256ull * 1024ull * 1024ull;
constexpr size_t kMaxBuildNames = 100;
constexpr size_t kMaxBuildSentinel = kMaxBuildNames + 1;
constexpr DWORD kDirectoryShare = FILE_SHARE_READ;
constexpr DWORD kFileShare = FILE_SHARE_READ;
constexpr ULONG kSymlinkFlagRelative = 1;  // The user-mode SDK omits SYMLINK_FLAG_RELATIVE.

struct Failure {
  std::string code;
  std::string message;
};

[[noreturn]] void Fail(const char* code, const char* message) {
  throw Failure{code, message};
}

std::string WinCode(DWORD code) {
  if (code == ERROR_FILE_NOT_FOUND || code == ERROR_PATH_NOT_FOUND) return "absent";
  if (code == ERROR_ACCESS_DENIED) return "access-denied";
  if (code == ERROR_SHARING_VIOLATION || code == ERROR_LOCK_VIOLATION) return "sharing-violation";
  if (code == ERROR_NOT_ENOUGH_MEMORY || code == ERROR_OUTOFMEMORY) return "resource-limit";
  return "incomplete";
}

std::wstring Lower(const std::wstring& value) {
  std::wstring result = value;
  for (auto& ch : result) {
    if (ch >= L'A' && ch <= L'Z') ch = static_cast<wchar_t>(ch - L'A' + L'a');
  }
  return result;
}

bool SamePath(const std::wstring& left, const std::wstring& right) {
  return CompareStringOrdinal(left.c_str(), static_cast<int>(left.size()),
      right.c_str(), static_cast<int>(right.size()), TRUE) == CSTR_EQUAL;
}

bool IsDrivePath(const std::wstring& value) {
  if (value.size() < 3 || !((value[0] >= L'A' && value[0] <= L'Z') ||
      (value[0] >= L'a' && value[0] <= L'z')) || value[1] != L':' || value[2] != L'\\') return false;
  if (value.find(L'/') != std::wstring::npos || value.find(L'\0') != std::wstring::npos) return false;
  if (value.rfind(L"\\\\", 0) == 0 || value.rfind(L"\\\\?\\", 0) == 0 ||
      value.rfind(L"\\\\.\\", 0) == 0 || value.rfind(L"\\??\\", 0) == 0) return false;
  size_t start = 3;
  while (start < value.size()) {
    const size_t end = value.find(L'\\', start);
    const std::wstring part = value.substr(start, end == std::wstring::npos ? end : end - start);
    if (part == L"." || part == L".." || part.find(L':') != std::wstring::npos ||
        part.find_first_of(L"*?<>|\"") != std::wstring::npos) return false;
    if (end == std::wstring::npos) break;
    start = end + 1;
    if (start == value.size()) break;
    if (value[start] == L'\\') return false;
  }
  return true;
}

std::wstring TrimDirectorySlash(std::wstring value) {
  if (value.size() > 3 && value.back() == L'\\') value.pop_back();
  return value;
}

std::wstring Join(const std::wstring& left, const std::wstring& right) {
  if (left.empty()) return right;
  if (left.back() == L'\\') return left + right;
  return left + L"\\" + right;
}

std::wstring StripFinalPrefix(const std::wstring& value) {
  if (value.rfind(L"\\\\?\\", 0) == 0 && value.size() >= 7 &&
      ((value[4] >= L'A' && value[4] <= L'Z') || (value[4] >= L'a' && value[4] <= L'z')) &&
      value[5] == L':' && value[6] == L'\\') return value.substr(4);
  return value;
}

struct Handle {
  HANDLE value = INVALID_HANDLE_VALUE;
  Handle() = default;
  explicit Handle(HANDLE handle) : value(handle) {}
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
  Handle(Handle&& other) noexcept : value(other.value) { other.value = INVALID_HANDLE_VALUE; }
  Handle& operator=(Handle&& other) noexcept {
    if (this != &other) {
      if (value != INVALID_HANDLE_VALUE) CloseHandle(value);
      value = other.value;
      other.value = INVALID_HANDLE_VALUE;
    }
    return *this;
  }
  ~Handle() { if (value != INVALID_HANDLE_VALUE) CloseHandle(value); }
  explicit operator bool() const { return value != INVALID_HANDLE_VALUE; }
};

struct Identity {
  std::wstring volume;
  std::wstring file;
  uint64_t bytes = 0;
  bool directory = false;
};

struct HeldDirectory {
  Handle handle;
  std::wstring path;
  Identity identity;
};

struct PairGuard {
  std::mutex operation;
  std::vector<HeldDirectory> directories;
  Handle alias;
  std::wstring aliasPath;
  std::wstring aliasTarget;
  Identity aliasIdentity;
  std::array<Handle, 2> files;
  std::array<std::wstring, 2> paths;
  std::array<Identity, 2> identities;
};

std::mutex gGuardsMutex;
std::map<std::string, std::shared_ptr<PairGuard>> gGuards;
std::atomic<uint64_t> gNextGuard{1};

Identity ReadIdentity(HANDLE handle, bool requireDirectory, bool allowReparse) {
  FILE_ATTRIBUTE_TAG_INFO tag{};
  FILE_STANDARD_INFO standard{};
  FILE_ID_INFO fileId{};
  if (!GetFileInformationByHandleEx(handle, FileAttributeTagInfo, &tag, sizeof(tag)) ||
      !GetFileInformationByHandleEx(handle, FileStandardInfo, &standard, sizeof(standard)) ||
      !GetFileInformationByHandleEx(handle, FileIdInfo, &fileId, sizeof(fileId))) {
    const DWORD error = GetLastError();
    Fail(WinCode(error).c_str(), "Windows could not read file identity.");
  }
  if (!allowReparse && (tag.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) {
    Fail("unsafe", "A decoder path contains a reparse point.");
  }
  if (standard.Directory != requireDirectory || GetFileType(handle) != FILE_TYPE_DISK) {
    Fail("unsafe", "A decoder path has the wrong file type.");
  }
  Identity identity;
  identity.bytes = standard.EndOfFile.QuadPart < 0 ? 0 : static_cast<uint64_t>(standard.EndOfFile.QuadPart);
  identity.directory = standard.Directory != FALSE;
  wchar_t text[17]{};
  swprintf_s(text, L"%016llx", static_cast<unsigned long long>(fileId.VolumeSerialNumber));
  identity.volume = text;
  identity.file.reserve(32);
  for (BYTE byte : fileId.FileId.Identifier) {
    wchar_t hex[3]{};
    swprintf_s(hex, L"%02x", static_cast<unsigned int>(byte));
    identity.file.append(hex);
  }
  return identity;
}

std::wstring FinalPath(HANDLE handle) {
  DWORD needed = GetFinalPathNameByHandleW(handle, nullptr, 0, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
  if (!needed || needed > 32767) Fail("incomplete", "Windows could not resolve a bounded final path.");
  std::wstring result(needed, L'\0');
  DWORD written = GetFinalPathNameByHandleW(handle, result.data(), needed, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
  if (!written || written >= needed) Fail("incomplete", "Windows could not resolve a bounded final path.");
  result.resize(written);
  result = StripFinalPrefix(result);
  if (!IsDrivePath(result)) Fail("unsafe", "The resolved path is not an ordinary local drive path.");
  return result;
}

bool OpenDirectoryTree(const std::wstring& requested, PairGuard* guard, bool optionalMissing) {
  if (!IsDrivePath(requested)) Fail("unsafe", "Only an ordinary absolute local-drive path is supported.");
  const std::wstring normalized = TrimDirectorySlash(requested);
  std::vector<std::wstring> components;
  size_t start = 3;
  while (start < normalized.size()) {
    const size_t end = normalized.find(L'\\', start);
    components.push_back(normalized.substr(start, end == std::wstring::npos ? end : end - start));
    if (end == std::wstring::npos) break;
    start = end + 1;
  }
  std::wstring current = normalized.substr(0, 3);
  for (size_t index = 0; index <= components.size(); ++index) {
    if (index > 0) current = Join(current, components[index - 1]);
    HANDLE raw = CreateFileW(current.c_str(), FILE_READ_ATTRIBUTES, kDirectoryShare, nullptr,
        OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, nullptr);
    if (raw == INVALID_HANDLE_VALUE) {
      const DWORD error = GetLastError();
      if (optionalMissing && (error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND)) return false;
      Fail(WinCode(error).c_str(), "Windows could not open a decoder parent directory.");
    }
    Handle handle(raw);
    const Identity identity = ReadIdentity(raw, true, false);
    if (!SamePath(FinalPath(raw), current)) Fail("unsafe", "A decoder parent path was redirected.");
    if (guard) guard->directories.push_back(HeldDirectory{std::move(handle), current, identity});
  }
  return true;
}

std::wstring KnownLocalAppData() {
  PWSTR raw = nullptr;
  const HRESULT result = SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_DONT_VERIFY, nullptr, &raw);
  if (FAILED(result) || !raw) {
    if (raw) CoTaskMemFree(raw);
    Fail("incomplete", "Windows could not return the current user's Local AppData folder.");
  }
  std::wstring root(raw);
  CoTaskMemFree(raw);
  if (!IsDrivePath(root)) Fail("unsafe", "Local AppData is not an ordinary local-drive path.");
  return TrimDirectorySlash(root);
}

std::wstring HexBytes(const std::vector<unsigned char>& bytes) {
  static const wchar_t digits[] = L"0123456789abcdef";
  std::wstring result;
  result.reserve(bytes.size() * 2);
  for (unsigned char byte : bytes) {
    result.push_back(digits[byte >> 4]);
    result.push_back(digits[byte & 15]);
  }
  return result;
}

void OpenRegularFile(PairGuard& guard, size_t index, const std::wstring& filePath) {
  if (!IsDrivePath(filePath) || filePath.back() == L'\\') Fail("unsafe", "The decoder path is not a regular file path.");
  if (!OpenDirectoryTree(filePath.substr(0, filePath.find_last_of(L'\\') + 1), &guard, false)) {
    Fail("incomplete", "Windows could not validate the decoder folder.");
  }
  HANDLE raw = CreateFileW(filePath.c_str(), GENERIC_READ | FILE_READ_ATTRIBUTES, kFileShare, nullptr,
      OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  if (raw == INVALID_HANDLE_VALUE) {
    const DWORD error = GetLastError();
    Fail(WinCode(error).c_str(), "Windows could not open a decoder file.");
  }
  Handle handle(raw);
  const Identity identity = ReadIdentity(raw, false, false);
  if (!identity.bytes || identity.bytes > kMaxToolBytes) Fail("unsafe", "A decoder file is empty or exceeds 256 MiB.");
  if (!SamePath(FinalPath(raw), filePath)) Fail("unsafe", "A decoder file path was redirected.");
  guard.paths[index] = filePath;
  guard.identities[index] = identity;
  guard.files[index] = std::move(handle);
}

bool IsBuildName(const std::wstring& value) {
  if (value.rfind(L"ffmpeg-", 0) != 0 || value.size() <= 7) return false;
  for (size_t index = 7; index < value.size(); ++index) {
    const wchar_t ch = value[index];
    if (!((ch >= L'A' && ch <= L'Z') || (ch >= L'a' && ch <= L'z') ||
        (ch >= L'0' && ch <= L'9') || ch == L'.' || ch == L'_' || ch == L'-')) return false;
  }
  return true;
}

std::wstring NormalizeRelativeTarget(const std::wstring& linksDirectory, const std::wstring& target) {
  if (target.empty() || target[0] == L'\\' || target.find(L':') != std::wstring::npos ||
      target.find(L'/') != std::wstring::npos) Fail("unsafe", "The WinGet link target is not a supported relative path.");
  std::vector<std::wstring> parts;
  const std::wstring driveRoot = linksDirectory.substr(0, 3);
  std::wstring base = linksDirectory.substr(3);
  size_t start = 0;
  while (start < base.size()) {
    const size_t end = base.find(L'\\', start);
    parts.push_back(base.substr(start, end == std::wstring::npos ? end : end - start));
    if (end == std::wstring::npos) break;
    start = end + 1;
  }
  start = 0;
  while (start <= target.size()) {
    const size_t end = target.find(L'\\', start);
    const std::wstring part = target.substr(start, end == std::wstring::npos ? end : end - start);
    if (part.empty() || part == L".") {
    } else if (part == L"..") {
      if (parts.empty()) Fail("unsafe", "The WinGet link target escapes its local drive.");
      parts.pop_back();
    } else {
      if (part.find_first_of(L":*?<>|\"") != std::wstring::npos) Fail("unsafe", "The WinGet link target contains an invalid component.");
      parts.push_back(part);
    }
    if (end == std::wstring::npos) break;
    start = end + 1;
  }
  std::wstring result = driveRoot;
  for (const auto& part : parts) result = Join(result, part);
  if (!IsDrivePath(result)) Fail("unsafe", "The WinGet link target is not a local-drive path.");
  return result;
}

std::wstring ReadAliasTarget(HANDLE alias, const std::wstring& linksDirectory) {
  std::array<unsigned char, MAXIMUM_REPARSE_DATA_BUFFER_SIZE> data{};
  DWORD returned = 0;
  if (!DeviceIoControl(alias, FSCTL_GET_REPARSE_POINT, nullptr, 0, data.data(),
      static_cast<DWORD>(data.size()), &returned, nullptr)) {
    const DWORD error = GetLastError();
    Fail(WinCode(error).c_str(), "Windows could not read the WinGet link target.");
  }
  if (returned < 20) Fail("unsafe", "The WinGet link metadata is truncated.");
  ULONG tag = 0;
  USHORT dataLength = 0, substituteOffset = 0, substituteLength = 0;
  ULONG flags = 0;
  std::memcpy(&tag, data.data(), sizeof(tag));
  std::memcpy(&dataLength, data.data() + 4, sizeof(dataLength));
  std::memcpy(&substituteOffset, data.data() + 8, sizeof(substituteOffset));
  std::memcpy(&substituteLength, data.data() + 10, sizeof(substituteLength));
  std::memcpy(&flags, data.data() + 16, sizeof(flags));
  const size_t payloadEnd = 8ull + dataLength;
  const size_t targetStart = 20ull + substituteOffset;
  const size_t targetEnd = targetStart + substituteLength;
  if (tag != IO_REPARSE_TAG_SYMLINK || payloadEnd > returned || targetStart < 20 ||
      targetEnd > payloadEnd || substituteLength == 0 || substituteLength % sizeof(wchar_t) != 0 ||
      (flags & ~kSymlinkFlagRelative) != 0) {
    Fail("unsafe", "The WinGet link is not one supported symbolic link.");
  }
  std::wstring target(reinterpret_cast<const wchar_t*>(data.data() + targetStart),
      substituteLength / sizeof(wchar_t));
  if (target.find(L'\0') != std::wstring::npos) Fail("unsafe", "The WinGet link target contains a null character.");
  if (flags & kSymlinkFlagRelative) return NormalizeRelativeTarget(linksDirectory, target);
  if (target.rfind(L"\\??\\", 0) == 0) target.erase(0, 4);
  if (!IsDrivePath(target)) Fail("unsafe", "The WinGet link target uses an unsupported namespace.");
  return target;
}

bool IsExpectedPackageTarget(const std::wstring& root, const std::wstring& target) {
  const std::wstring packageParent = Join(Join(Join(Join(root, L"Microsoft"), L"WinGet"),
      L"Packages"), L"Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe");
  const std::wstring prefix = Join(packageParent, L"");
  if (target.size() <= prefix.size() || !SamePath(target.substr(0, prefix.size()), prefix)) return false;
  const size_t buildEnd = target.find(L'\\', prefix.size());
  if (buildEnd == std::wstring::npos) return false;
  const std::wstring build = target.substr(prefix.size(), buildEnd - prefix.size());
  if (!IsBuildName(build)) return false;
  const std::wstring expected = Join(Join(Join(Join(packageParent, build), L"bin"), L"ffmpeg.exe"), L"");
  return SamePath(TrimDirectorySlash(target), TrimDirectorySlash(expected));
}

void OpenRegularPair(PairGuard& guard, const std::wstring& ffmpegPath) {
  if (!IsDrivePath(ffmpegPath) || !SamePath(ffmpegPath.substr(ffmpegPath.find_last_of(L'\\') + 1), L"ffmpeg.exe")) {
    Fail("unsafe", "The selected file must be an ordinary local ffmpeg.exe path.");
  }
  OpenRegularFile(guard, 0, ffmpegPath);
  const std::wstring probePath = Join(ffmpegPath.substr(0, ffmpegPath.find_last_of(L'\\')), L"ffprobe.exe");
  OpenRegularFile(guard, 1, probePath);
}

std::shared_ptr<PairGuard> OpenAliasPair() {
  const std::wstring root = KnownLocalAppData();
  auto guard = std::make_shared<PairGuard>();
  const std::wstring linksDirectory = Join(Join(Join(root, L"Microsoft"), L"WinGet"), L"Links");
  OpenDirectoryTree(linksDirectory, guard.get(), true);
  const std::wstring aliasPath = Join(linksDirectory, L"ffmpeg.exe");
  HANDLE raw = CreateFileW(aliasPath.c_str(), FILE_READ_ATTRIBUTES, kFileShare, nullptr,
      OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  if (raw == INVALID_HANDLE_VALUE) {
    const DWORD error = GetLastError();
    Fail(WinCode(error).c_str(), "Windows could not open the fixed WinGet alias.");
  }
  guard->alias = Handle(raw);
  FILE_ATTRIBUTE_TAG_INFO tag{};
  FILE_STANDARD_INFO standard{};
  if (!GetFileInformationByHandleEx(raw, FileAttributeTagInfo, &tag, sizeof(tag)) ||
      !GetFileInformationByHandleEx(raw, FileStandardInfo, &standard, sizeof(standard))) {
    Fail(WinCode(GetLastError()).c_str(), "Windows could not read the WinGet alias metadata.");
  }
  if (!(tag.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) || standard.Directory ||
      tag.ReparseTag != IO_REPARSE_TAG_SYMLINK) {
    Fail("unsafe", "The fixed WinGet entry is not one file symbolic link.");
  }
  if (!SamePath(FinalPath(raw), aliasPath)) Fail("unsafe", "The WinGet alias path was redirected.");
  guard->aliasPath = aliasPath;
  guard->aliasIdentity = ReadIdentity(raw, false, true);
  guard->aliasTarget = ReadAliasTarget(raw, linksDirectory);
  if (!IsExpectedPackageTarget(root, guard->aliasTarget)) {
    Fail("unsafe", "The WinGet alias target is outside the supported Gyan build layout.");
  }
  OpenRegularPair(*guard, guard->aliasTarget);
  return guard;
}

std::shared_ptr<PairGuard> OpenRegularRequest(const std::wstring& ffmpegPath) {
  auto guard = std::make_shared<PairGuard>();
  OpenRegularPair(*guard, ffmpegPath);
  return guard;
}

void CheckGuard(PairGuard& guard) {
  for (const auto& directory : guard.directories) {
    const Identity current = ReadIdentity(directory.handle.value, true, false);
    if (!SamePath(FinalPath(directory.handle.value), directory.path) ||
        current.volume != directory.identity.volume || current.file != directory.identity.file) {
      Fail("unsafe", "A decoder parent directory changed.");
    }
  }
  for (size_t index = 0; index < 2; ++index) {
    const Identity current = ReadIdentity(guard.files[index].value, false, false);
    if (!SamePath(FinalPath(guard.files[index].value), guard.paths[index]) ||
        current.volume != guard.identities[index].volume || current.file != guard.identities[index].file ||
        current.bytes != guard.identities[index].bytes) {
      Fail("unsafe", "A decoder file identity changed.");
    }
  }
  if (guard.alias) {
    const Identity current = ReadIdentity(guard.alias.value, false, true);
    FILE_ATTRIBUTE_TAG_INFO tag{};
    if (!GetFileInformationByHandleEx(guard.alias.value, FileAttributeTagInfo, &tag, sizeof(tag)) ||
        !(tag.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) || tag.ReparseTag != IO_REPARSE_TAG_SYMLINK ||
        !SamePath(FinalPath(guard.alias.value), guard.aliasPath) ||
        current.volume != guard.aliasIdentity.volume || current.file != guard.aliasIdentity.file ||
        !SamePath(ReadAliasTarget(guard.alias.value, guard.aliasPath.substr(0, guard.aliasPath.find_last_of(L'\\'))),
          guard.aliasTarget)) {
      Fail("unsafe", "The WinGet alias changed during verification.");
    }
  }
}

std::wstring HashFile(HANDLE file) {
  BCRYPT_ALG_HANDLE algorithm = nullptr;
  BCRYPT_HASH_HANDLE hash = nullptr;
  std::vector<unsigned char> object;
  std::vector<unsigned char> digest(32);
  if (BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) < 0) {
    Fail("incomplete", "Windows SHA-256 support is unavailable.");
  }
  DWORD objectBytes = 0, written = 0;
  NTSTATUS status = BCryptGetProperty(algorithm, BCRYPT_OBJECT_LENGTH,
      reinterpret_cast<PUCHAR>(&objectBytes), sizeof(objectBytes), &written, 0);
  if (status < 0 || objectBytes == 0 || objectBytes > 4096) {
    BCryptCloseAlgorithmProvider(algorithm, 0);
    Fail("incomplete", "Windows SHA-256 metadata is unavailable.");
  }
  object.resize(objectBytes);
  status = BCryptCreateHash(algorithm, &hash, object.data(), objectBytes, nullptr, 0, 0);
  if (status < 0) {
    BCryptCloseAlgorithmProvider(algorithm, 0);
    Fail("incomplete", "Windows could not start SHA-256 hashing.");
  }
  LARGE_INTEGER zero{};
  if (!SetFilePointerEx(file, zero, nullptr, FILE_BEGIN)) {
    BCryptDestroyHash(hash); BCryptCloseAlgorithmProvider(algorithm, 0);
    Fail(WinCode(GetLastError()).c_str(), "Windows could not read a decoder file.");
  }
  std::array<unsigned char, 1024 * 1024> buffer{};
  uint64_t total = 0;
  for (;;) {
    DWORD read = 0;
    if (!ReadFile(file, buffer.data(), static_cast<DWORD>(buffer.size()), &read, nullptr)) {
      const DWORD error = GetLastError();
      BCryptDestroyHash(hash); BCryptCloseAlgorithmProvider(algorithm, 0);
      Fail(WinCode(error).c_str(), "Windows could not read a decoder file.");
    }
    if (!read) break;
    total += read;
    if (total > kMaxToolBytes || BCryptHashData(hash, buffer.data(), read, 0) < 0) {
      BCryptDestroyHash(hash); BCryptCloseAlgorithmProvider(algorithm, 0);
      Fail("unsafe", "A decoder exceeded its SHA-256 size limit.");
    }
  }
  if (BCryptFinishHash(hash, digest.data(), static_cast<ULONG>(digest.size()), 0) < 0) {
    BCryptDestroyHash(hash); BCryptCloseAlgorithmProvider(algorithm, 0);
    Fail("incomplete", "Windows could not finish SHA-256 hashing.");
  }
  BCryptDestroyHash(hash);
  BCryptCloseAlgorithmProvider(algorithm, 0);
  return HexBytes(digest);
}

std::string ToUtf8(const std::wstring& value) {
  if (value.empty()) return {};
  const int count = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(),
      static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
  if (count <= 0 || count > 32767) Fail("incomplete", "A Windows path is not valid UTF-16.");
  std::string result(static_cast<size_t>(count), '\0');
  if (!WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(),
      static_cast<int>(value.size()), result.data(), count, nullptr, nullptr)) {
    Fail("incomplete", "A Windows path is not valid UTF-16.");
  }
  return result;
}

std::wstring FromUtf8(const std::string& value) {
  if (value.empty()) return {};
  const int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(),
      static_cast<int>(value.size()), nullptr, 0);
  if (count <= 0 || count > 32767) Fail("unsafe", "The requested path is not valid UTF-8.");
  std::wstring result(static_cast<size_t>(count), L'\0');
  if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(),
      static_cast<int>(value.size()), result.data(), count)) {
    Fail("unsafe", "The requested path is not valid UTF-8.");
  }
  return result;
}

bool ReadString(napi_env env, napi_value value, std::wstring* result) {
  size_t length = 0;
  if (napi_get_value_string_utf16(env, value, nullptr, 0, &length) != napi_ok || length > 32767) return false;
  std::vector<char16_t> buffer(length + 1);
  if (napi_get_value_string_utf16(env, value, buffer.data(), buffer.size(), &length) != napi_ok) return false;
  result->assign(reinterpret_cast<const wchar_t*>(buffer.data()), length);
  return true;
}

napi_value JsString(napi_env env, const std::wstring& value) {
  napi_value result;
  napi_create_string_utf16(env, reinterpret_cast<const char16_t*>(value.data()), value.size(), &result);
  return result;
}

napi_value JsString(napi_env env, const char* value) {
  napi_value result;
  napi_create_string_utf8(env, value, NAPI_AUTO_LENGTH, &result);
  return result;
}

void Set(napi_env env, napi_value object, const char* key, napi_value value) {
  napi_set_named_property(env, object, key, value);
}

void SetString(napi_env env, napi_value object, const char* key, const std::wstring& value) {
  Set(env, object, key, JsString(env, value));
}

void SetBool(napi_env env, napi_value object, const char* key, bool value) {
  napi_value item;
  napi_get_boolean(env, value, &item);
  Set(env, object, key, item);
}

void SetUint(napi_env env, napi_value object, const char* key, uint32_t value) {
  napi_value item;
  napi_create_uint32(env, value, &item);
  Set(env, object, key, item);
}

struct AsyncJob {
  napi_env env = nullptr;
  napi_async_work work = nullptr;
  napi_deferred deferred = nullptr;
  std::function<void()> execute;
  std::function<napi_value(napi_env)> result;
  std::string error;
  std::string code;
};

void ExecuteJob(napi_env, void* data) {
  auto* job = static_cast<AsyncJob*>(data);
  try { job->execute(); }
  catch (const Failure& error) { job->error = error.message; job->code = error.code; }
  catch (...) { job->error = "The Windows video-tool path check failed."; job->code = "incomplete"; }
}

void CompleteJob(napi_env env, napi_status status, void* data) {
  std::unique_ptr<AsyncJob> job(static_cast<AsyncJob*>(data));
  if (status != napi_ok && job->error.empty()) {
    job->error = "The Windows video-tool path check was cancelled.";
    job->code = "incomplete";
  }
  if (!job->error.empty()) {
    napi_value message = JsString(env, job->error.c_str());
    napi_value error;
    napi_create_error(env, nullptr, message, &error);
    if (!job->code.empty()) Set(env, error, "code", JsString(env, job->code.c_str()));
    napi_reject_deferred(env, job->deferred, error);
  } else {
    napi_resolve_deferred(env, job->deferred, job->result(env));
  }
  napi_delete_async_work(env, job->work);
}

napi_value Queue(napi_env env, const char* name, std::unique_ptr<AsyncJob> job) {
  napi_value promise, label = JsString(env, name);
  napi_create_promise(env, &job->deferred, &promise);
  job->env = env;
  napi_status status = napi_create_async_work(env, nullptr, label, ExecuteJob, CompleteJob, job.get(), &job->work);
  if (status != napi_ok) {
    napi_value error = JsString(env, "The Windows video-tool path check could not start.");
    napi_reject_deferred(env, job->deferred, error);
    return promise;
  }
  status = napi_queue_async_work(env, job->work);
  if (status != napi_ok) {
    napi_delete_async_work(env, job->work);
    napi_value error = JsString(env, "The Windows video-tool path check could not start.");
    napi_reject_deferred(env, job->deferred, error);
    return promise;
  }
  job.release();
  return promise;
}

std::shared_ptr<PairGuard> FindGuard(const std::string& id) {
  std::lock_guard<std::mutex> lock(gGuardsMutex);
  const auto found = gGuards.find(id);
  if (found == gGuards.end()) Fail("stale", "The native decoder guard is closed.");
  return found->second;
}

std::string ReadIdArg(napi_env env, napi_value value) {
  std::wstring wide;
  if (!ReadString(env, value, &wide) || wide.empty() || wide.size() > 32) Fail("unsafe", "The native decoder guard ID is invalid.");
  return ToUtf8(wide);
}

napi_value LocalAppDataPath(napi_env env, napi_callback_info) {
  auto job = std::make_unique<AsyncJob>();
  auto root = std::make_shared<std::wstring>();
  job->execute = [root] {
    *root = KnownLocalAppData();
    PairGuard guard;
    OpenDirectoryTree(*root, &guard, false);
  };
  job->result = [root](napi_env current) { return JsString(current, *root); };
  return Queue(env, "video-tools-local-app-data", std::move(job));
}

napi_value ListWinGetBuilds(napi_env env, napi_callback_info) {
  auto job = std::make_unique<AsyncJob>();
  auto names = std::make_shared<std::vector<std::wstring>>();
  auto complete = std::make_shared<bool>(true);
  auto issue = std::make_shared<std::string>();
  job->execute = [names, complete, issue] {
    const std::wstring root = KnownLocalAppData();
    const std::wstring packageRoot = Join(Join(Join(Join(root, L"Microsoft"), L"WinGet"),
        L"Packages"), L"Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe");
    PairGuard guard;
    try {
      if (!OpenDirectoryTree(packageRoot, &guard, true)) return;
    } catch (const Failure& error) {
      if (error.code == "absent") return;
      *complete = false; *issue = error.code; return;
    }
    const std::wstring pattern = Join(packageRoot, L"*");
    WIN32_FIND_DATAW entry{};
    HANDLE search = FindFirstFileExW(pattern.c_str(), FindExInfoBasic, &entry,
        FindExSearchNameMatch, nullptr, FIND_FIRST_EX_LARGE_FETCH);
    if (search == INVALID_HANDLE_VALUE) {
      const DWORD error = GetLastError();
      if (error == ERROR_FILE_NOT_FOUND) return;
      *complete = false; *issue = WinCode(error); return;
    }
    auto closeSearch = [&] { FindClose(search); };
    bool overflow = false;
    do {
      if (wcscmp(entry.cFileName, L".") == 0 || wcscmp(entry.cFileName, L"..") == 0) continue;
      if (names->size() == kMaxBuildSentinel) { overflow = true; break; }
      names->emplace_back(entry.cFileName);
    } while (FindNextFileW(search, &entry));
    if (!overflow) {
      const DWORD error = GetLastError();
      if (error != ERROR_NO_MORE_FILES) { *complete = false; *issue = WinCode(error); }
    }
    closeSearch();
    if (overflow || names->size() > kMaxBuildNames) {
      names->clear(); *complete = false; *issue = "capacity-exceeded";
    }
  };
  job->result = [names, complete, issue](napi_env current) {
    napi_value output, array;
    napi_create_object(current, &output);
    napi_create_array_with_length(current, names->size(), &array);
    for (size_t index = 0; index < names->size(); ++index) {
      napi_set_element(current, array, static_cast<uint32_t>(index), JsString(current, (*names)[index]));
    }
    Set(current, output, "names", array);
    SetBool(current, output, "complete", *complete);
    if (!issue->empty()) Set(current, output, "issue", JsString(current, issue->c_str()));
    return output;
  };
  return Queue(env, "video-tools-winget-builds", std::move(job));
}

void AddIdentity(napi_env env, napi_value object, const char* prefix, const Identity& identity) {
  SetString(env, object, (std::string(prefix) + "Volume").c_str(), identity.volume);
  SetString(env, object, (std::string(prefix) + "File").c_str(), identity.file);
}

napi_value PairMetadata(napi_env env, const std::string& id, const PairGuard& guard) {
  napi_value output, paths, files;
  napi_create_object(env, &output);
  napi_create_array_with_length(env, 2, &paths);
  napi_create_array_with_length(env, 2, &files);
  for (size_t index = 0; index < 2; ++index) {
    napi_set_element(env, paths, static_cast<uint32_t>(index), JsString(env, guard.paths[index]));
    napi_value file;
    napi_create_object(env, &file);
    SetString(env, file, "name", index == 0 ? L"ffmpeg.exe" : L"ffprobe.exe");
    SetString(env, file, "volumeId", guard.identities[index].volume);
    SetString(env, file, "fileId", guard.identities[index].file);
    napi_value bytes;
    napi_create_double(env, static_cast<double>(guard.identities[index].bytes), &bytes);
    Set(env, file, "byteLength", bytes);
    napi_set_element(env, files, static_cast<uint32_t>(index), file);
  }
  Set(env, output, "id", JsString(env, id.c_str()));
  Set(env, output, "actualPaths", paths);
  Set(env, output, "files", files);
  Set(env, output, "discoveredPath", JsString(env, guard.alias ? guard.aliasPath : guard.paths[0]));
  if (guard.alias) SetString(env, output, "aliasPath", guard.aliasPath);
  else {
    napi_value nullValue;
    napi_get_null(env, &nullValue);
    Set(env, output, "aliasPath", nullValue);
  }
  return output;
}

napi_value OpenPair(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 1) {
    napi_throw_type_error(env, nullptr, "A decoder pair request is required.");
    return nullptr;
  }
  napi_value kindValue, pathValue;
  std::wstring kind, ffmpegPath;
  if (napi_get_named_property(env, args[0], "kind", &kindValue) != napi_ok ||
      !ReadString(env, kindValue, &kind)) {
    napi_throw_type_error(env, nullptr, "The decoder pair request is invalid.");
    return nullptr;
  }
  if (kind == L"regular") {
    bool hasPath = false;
    napi_has_named_property(env, args[0], "ffmpegPath", &hasPath);
    if (!hasPath || napi_get_named_property(env, args[0], "ffmpegPath", &pathValue) != napi_ok ||
        !ReadString(env, pathValue, &ffmpegPath) || !IsDrivePath(ffmpegPath)) {
      napi_throw_type_error(env, nullptr, "A regular local FFmpeg path is required.");
      return nullptr;
    }
    bool hasAlias = false;
    napi_has_named_property(env, args[0], "aliasPath", &hasAlias);
    bool hasRoot = false;
    napi_has_named_property(env, args[0], "root", &hasRoot);
    if (hasAlias || hasRoot) {
      napi_throw_type_error(env, nullptr, "A decoder path request cannot choose a WinGet root or alias.");
      return nullptr;
    }
  } else if (kind != L"winget-alias") {
    napi_throw_type_error(env, nullptr, "The decoder pair request type is not supported.");
    return nullptr;
  }
  auto job = std::make_unique<AsyncJob>();
  auto guard = std::make_shared<std::shared_ptr<PairGuard>>();
  auto id = std::make_shared<std::string>();
  job->execute = [guard, id, kind, ffmpegPath] {
    *guard = kind == L"winget-alias" ? OpenAliasPair() : OpenRegularRequest(ffmpegPath);
    *id = std::to_string(gNextGuard.fetch_add(1));
  };
  job->result = [guard, id](napi_env current) {
    {
      std::lock_guard<std::mutex> lock(gGuardsMutex);
      gGuards[*id] = *guard;
    }
    return PairMetadata(current, *id, **guard);
  };
  return Queue(env, "video-tools-open-pair", std::move(job));
}

napi_value ReadGuardId(napi_env env, napi_callback_info info, std::string* id) {
  size_t argc = 1;
  napi_value args[1];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 1) {
    napi_throw_type_error(env, nullptr, "A native decoder guard ID is required.");
    return nullptr;
  }
  try { *id = ReadIdArg(env, args[0]); }
  catch (const Failure& error) {
    napi_throw_type_error(env, nullptr, error.message.c_str());
    return nullptr;
  }
  return nullptr;
}

napi_value HashPair(napi_env env, napi_callback_info info) {
  std::string id;
  ReadGuardId(env, info, &id);
  if (id.empty()) return nullptr;
  auto job = std::make_unique<AsyncJob>();
  auto hashes = std::make_shared<std::array<std::wstring, 2>>();
  auto sizes = std::make_shared<std::array<uint64_t, 2>>();
  job->execute = [id, hashes, sizes] {
    auto guard = FindGuard(id);
    std::lock_guard<std::mutex> lock(guard->operation);
    CheckGuard(*guard);
    for (size_t index = 0; index < 2; ++index) {
      (*hashes)[index] = HashFile(guard->files[index].value);
      (*sizes)[index] = guard->identities[index].bytes;
    }
    CheckGuard(*guard);
  };
  job->result = [hashes, sizes](napi_env current) {
    napi_value output;
    napi_create_array_with_length(current, 2, &output);
    for (size_t index = 0; index < 2; ++index) {
      napi_value file;
      napi_create_object(current, &file);
      SetString(current, file, "sha256", (*hashes)[index]);
      napi_value bytes;
      napi_create_double(current, static_cast<double>((*sizes)[index]), &bytes);
      Set(current, file, "byteLength", bytes);
      napi_set_element(current, output, static_cast<uint32_t>(index), file);
    }
    return output;
  };
  return Queue(env, "video-tools-hash-pair", std::move(job));
}

napi_value CheckPair(napi_env env, napi_callback_info info) {
  std::string id;
  ReadGuardId(env, info, &id);
  if (id.empty()) return nullptr;
  auto job = std::make_unique<AsyncJob>();
  job->execute = [id] {
    auto guard = FindGuard(id);
    std::lock_guard<std::mutex> lock(guard->operation);
    CheckGuard(*guard);
  };
  job->result = [](napi_env current) { napi_value value; napi_get_undefined(current, &value); return value; };
  return Queue(env, "video-tools-check-pair", std::move(job));
}

napi_value ClosePair(napi_env env, napi_callback_info info) {
  std::string id;
  ReadGuardId(env, info, &id);
  if (id.empty()) return nullptr;
  auto job = std::make_unique<AsyncJob>();
  job->execute = [id] {
    std::lock_guard<std::mutex> lock(gGuardsMutex);
    if (gGuards.erase(id) == 0) Fail("stale", "The native decoder guard is already closed.");
  };
  job->result = [](napi_env current) { napi_value value; napi_get_undefined(current, &value); return value; };
  return Queue(env, "video-tools-close-pair", std::move(job));
}

napi_value Initialize(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
    { "localAppDataPath", nullptr, LocalAppDataPath, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "listWinGetBuilds", nullptr, ListWinGetBuilds, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "openPair", nullptr, OpenPair, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "hashPair", nullptr, HashPair, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "checkPair", nullptr, CheckPair, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "closePair", nullptr, ClosePair, nullptr, nullptr, nullptr, napi_default, nullptr }
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Initialize)
