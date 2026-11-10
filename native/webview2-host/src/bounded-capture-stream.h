#pragma once

#include <windows.h>
#include <objidl.h>
#include <ole2.h>
#include <atomic>
#include <new>
#include <wrl/client.h>

class BoundedCaptureStream final : public IStream {
 public:
  static HRESULT Create(ULONGLONG limit, IStream** output) {
    if (!output) return E_POINTER;
    *output = nullptr;
    Microsoft::WRL::ComPtr<IStream> stream;
    HRESULT hr = CreateStreamOnHGlobal(nullptr, TRUE, &stream);
    if (FAILED(hr)) return hr;
    auto* bounded = new (std::nothrow) BoundedCaptureStream(stream, limit);
    if (!bounded) return E_OUTOFMEMORY;
    *output = bounded;
    return S_OK;
  }

  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, void** object) override {
    if (!object) return E_POINTER;
    *object = nullptr;
    if (iid != IID_IUnknown && iid != IID_ISequentialStream && iid != IID_IStream) return E_NOINTERFACE;
    *object = static_cast<IStream*>(this);
    AddRef();
    return S_OK;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return ++refs_; }
  ULONG STDMETHODCALLTYPE Release() override {
    const ULONG refs = --refs_;
    if (!refs) delete this;
    return refs;
  }
  HRESULT STDMETHODCALLTYPE Read(void* data, ULONG count, ULONG* read) override {
    return stream_->Read(data, count, read);
  }
  HRESULT STDMETHODCALLTYPE Write(const void* data, ULONG count, ULONG* written) override {
    if (written) *written = 0;
    LARGE_INTEGER zero{};
    ULARGE_INTEGER position{};
    HRESULT hr = stream_->Seek(zero, STREAM_SEEK_CUR, &position);
    if (FAILED(hr)) return hr;
    if (position.QuadPart > limit_ || count > limit_ - position.QuadPart) {
      exceeded_ = true;
      return STG_E_MEDIUMFULL;
    }
    return stream_->Write(data, count, written);
  }
  HRESULT STDMETHODCALLTYPE Seek(LARGE_INTEGER move, DWORD origin, ULARGE_INTEGER* position) override {
    return stream_->Seek(move, origin, position);
  }
  HRESULT STDMETHODCALLTYPE SetSize(ULARGE_INTEGER size) override {
    if (size.QuadPart > limit_) {
      exceeded_ = true;
      return STG_E_MEDIUMFULL;
    }
    STATSTG stat{};
    HRESULT hr = stream_->Stat(&stat, STATFLAG_NONAME);
    if (FAILED(hr)) return hr;
    if (size.QuadPart < stat.cbSize.QuadPart) {
      HGLOBAL memory = nullptr;
      hr = GetMemory(&memory);
      if (FAILED(hr)) return hr;
      auto* data = static_cast<unsigned char*>(GlobalLock(memory));
      if (!data) return STG_E_ACCESSDENIED;
      SecureZeroMemory(data + static_cast<size_t>(size.QuadPart),
                       static_cast<size_t>(stat.cbSize.QuadPart - size.QuadPart));
      GlobalUnlock(memory);
    }
    return stream_->SetSize(size);
  }
  HRESULT STDMETHODCALLTYPE CopyTo(IStream* target, ULARGE_INTEGER count,
                                    ULARGE_INTEGER* read, ULARGE_INTEGER* written) override {
    return stream_->CopyTo(target, count, read, written);
  }
  HRESULT STDMETHODCALLTYPE Commit(DWORD flags) override { return stream_->Commit(flags); }
  HRESULT STDMETHODCALLTYPE Revert() override { return stream_->Revert(); }
  HRESULT STDMETHODCALLTYPE LockRegion(ULARGE_INTEGER offset, ULARGE_INTEGER count, DWORD type) override {
    return stream_->LockRegion(offset, count, type);
  }
  HRESULT STDMETHODCALLTYPE UnlockRegion(ULARGE_INTEGER offset, ULARGE_INTEGER count, DWORD type) override {
    return stream_->UnlockRegion(offset, count, type);
  }
  HRESULT STDMETHODCALLTYPE Stat(STATSTG* stat, DWORD flags) override { return stream_->Stat(stat, flags); }
  HRESULT STDMETHODCALLTYPE Clone(IStream** output) override {
    if (!output) return E_POINTER;
    *output = nullptr;
    return STG_E_INVALIDFUNCTION;
  }
  HRESULT GetMemory(HGLOBAL* memory) { return GetHGlobalFromStream(stream_.Get(), memory); }
  bool Exceeded() const { return exceeded_; }

 private:
  BoundedCaptureStream(Microsoft::WRL::ComPtr<IStream> stream, ULONGLONG limit)
      : stream_(std::move(stream)), limit_(limit) {}
  ~BoundedCaptureStream() {
    HGLOBAL memory = nullptr;
    if (SUCCEEDED(GetMemory(&memory)) && memory) {
      const SIZE_T size = GlobalSize(memory);
      void* bytes = GlobalLock(memory);
      if (bytes) {
        SecureZeroMemory(bytes, size);
        GlobalUnlock(memory);
      }
    }
  }
  std::atomic<ULONG> refs_{1};
  std::atomic<bool> exceeded_{false};
  Microsoft::WRL::ComPtr<IStream> stream_;
  const ULONGLONG limit_;
};
