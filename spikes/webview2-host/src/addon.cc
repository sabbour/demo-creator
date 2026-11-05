// Spike: host a Microsoft Edge WebView2 controller inside an Electron BrowserWindow.
// All calls must happen on the Electron main (UI) thread. WebView2 callbacks are
// delivered through that thread's Win32 message loop, which Electron pumps.
#include <napi.h>
#include <windows.h>
#include <wrl.h>
#include <shlwapi.h>
#include <cstdio>
#include <memory>
#include <string>
#include "WebView2.h"
#include "WebView2EnvironmentOptions.h"

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Make;

namespace {

std::wstring ToW(const std::string& s) {
  if (s.empty()) return L"";
  int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0);
  std::wstring w(n, 0);
  MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), w.data(), n);
  return w;
}

std::string ToU8(LPCWSTR w) {
  if (!w) return "";
  int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr);
  if (n <= 1) return "";
  std::string s(n - 1, 0);
  WideCharToMultiByte(CP_UTF8, 0, w, -1, s.data(), n, nullptr, nullptr);
  return s;
}

std::string Hr(HRESULT hr) {
  char b[16];
  sprintf_s(b, "0x%08X", (unsigned)hr);
  return b;
}

using DeferredPtr = std::shared_ptr<Napi::Promise::Deferred>;

// Settles a promise from a native callback and drains the microtask queue.
template <class F>
void InJs(Napi::Env env, F&& f) {
  Napi::HandleScope hs(env);
  Napi::AsyncContext ac(env, "webview2-host");
  Napi::CallbackScope cs(env, ac);
  f();
}

void Reject(Napi::Env env, const DeferredPtr& d, const std::string& msg) {
  InJs(env, [&] { d->Reject(Napi::Error::New(env, msg).Value()); });
}

const wchar_t kHostClass[] = L"DemoCreatorWebView2Host";

void EnsureHostClass() {
  static bool registered = false;
  if (registered) return;
  WNDCLASSEXW wc{sizeof(wc)};
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = kHostClass;
  wc.hbrBackground = (HBRUSH)GetStockObject(WHITE_BRUSH);
  RegisterClassExW(&wc);
  registered = true;
}

}  // namespace

class Host : public Napi::ObjectWrap<Host> {
 public:
  static Napi::Object Init(Napi::Env env, Napi::Object exports) {
    Napi::Function f = DefineClass(env, "WebView2Host",
        {InstanceMethod("init", &Host::InitWebView),
         InstanceMethod("navigate", &Host::Navigate),
         InstanceMethod("setBounds", &Host::SetBounds),
         InstanceMethod("setVisible", &Host::SetVisible),
         InstanceMethod("notifyParentMoved", &Host::NotifyParentMoved),
         InstanceMethod("focus", &Host::Focus),
         InstanceMethod("releaseFocus", &Host::ReleaseFocus),
         InstanceMethod("executeScript", &Host::ExecuteScript),
         InstanceMethod("callCdp", &Host::CallCdp),
         InstanceMethod("capturePreview", &Host::CapturePreview),
         InstanceMethod("state", &Host::State),
         InstanceMethod("close", &Host::Close)});
    exports.Set("WebView2Host", f);
    exports.Set("runtimeVersion", Napi::Function::New(env, RuntimeVersion));
    return exports;
  }

  // new WebView2Host(hwndBuffer, { userDataFolder, additionalBrowserArguments, allowSso, bounds:{x,y,width,height} })
  explicit Host(const Napi::CallbackInfo& info) : Napi::ObjectWrap<Host>(info) {
    Napi::Env env = info.Env();
    if (info.Length() < 2 || !info[0].IsBuffer() || !info[1].IsObject()) {
      Napi::TypeError::New(env, "expected (hwndBuffer, options)").ThrowAsJavaScriptException();
      return;
    }
    auto buf = info[0].As<Napi::Buffer<uint8_t>>();
    if (buf.Length() < sizeof(HWND)) {
      Napi::TypeError::New(env, "invalid HWND buffer").ThrowAsJavaScriptException();
      return;
    }
    parent_ = *reinterpret_cast<HWND*>(buf.Data());
    auto o = info[1].As<Napi::Object>();
    userData_ = ToW(o.Get("userDataFolder").ToString().Utf8Value());
    if (o.Has("additionalBrowserArguments") && o.Get("additionalBrowserArguments").IsString())
      args_ = ToW(o.Get("additionalBrowserArguments").As<Napi::String>().Utf8Value());
    allowSso_ = o.Has("allowSso") && o.Get("allowSso").ToBoolean().Value();
    if (o.Has("bounds") && o.Get("bounds").IsObject()) {
      auto b = o.Get("bounds").As<Napi::Object>();
      x_ = b.Get("x").ToNumber().Int32Value();
      y_ = b.Get("y").ToNumber().Int32Value();
      w_ = b.Get("width").ToNumber().Int32Value();
      h_ = b.Get("height").ToNumber().Int32Value();
    }
  }

 private:
  static Napi::Value RuntimeVersion(const Napi::CallbackInfo& info) {
    LPWSTR v = nullptr;
    HRESULT hr = GetAvailableCoreWebView2BrowserVersionString(nullptr, &v);
    if (FAILED(hr) || !v) return info.Env().Null();
    std::string s = ToU8(v);
    CoTaskMemFree(v);
    return Napi::String::New(info.Env(), s);
  }

  Napi::Value InitWebView(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto d = std::make_shared<Napi::Promise::Deferred>(env);
    if (host_) {
      d->Reject(Napi::Error::New(env, "already initialised").Value());
      return d->Promise();
    }
    HRESULT co = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    coInit_ = SUCCEEDED(co);

    EnsureHostClass();
    host_ = CreateWindowExW(0, kHostClass, L"", WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
                            x_, y_, w_, h_, parent_, nullptr, GetModuleHandleW(nullptr), nullptr);
    if (!host_) {
      d->Reject(Napi::Error::New(env, "CreateWindowEx failed " + std::to_string(GetLastError())).Value());
      return d->Promise();
    }
    SetWindowPos(host_, HWND_TOP, x_, y_, w_, h_, SWP_NOACTIVATE);

    auto options = Make<CoreWebView2EnvironmentOptions>();
    if (!args_.empty()) options->put_AdditionalBrowserArguments(args_.c_str());
    if (allowSso_) options->put_AllowSingleSignOnUsingOSPrimaryAccount(TRUE);

    Ref();  // keep alive until close()
    HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(
        nullptr, userData_.c_str(), options.Get(),
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [this, d, env](HRESULT r, ICoreWebView2Environment* e) -> HRESULT {
              if (FAILED(r) || !e) {
                Reject(env, d, "CreateCoreWebView2Environment failed " + Hr(r));
                return S_OK;
              }
              env_ = e;
              HRESULT r2 = env_->CreateCoreWebView2Controller(
                  host_, Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                             [this, d, env](HRESULT r3, ICoreWebView2Controller* c) -> HRESULT {
                               if (FAILED(r3) || !c) {
                                 Reject(env, d, "CreateCoreWebView2Controller failed " + Hr(r3));
                                 return S_OK;
                               }
                               OnControllerReady(c);
                               InJs(env, [&] { d->Resolve(StateObject(env)); });
                               return S_OK;
                             })
                             .Get());
              if (FAILED(r2)) Reject(env, d, "CreateCoreWebView2Controller call failed " + Hr(r2));
              return S_OK;
            })
            .Get());
    if (FAILED(hr)) d->Reject(Napi::Error::New(env, "CreateCoreWebView2EnvironmentWithOptions failed " + Hr(hr)).Value());
    return d->Promise();
  }

  void OnControllerReady(ICoreWebView2Controller* c) {
    ctrl_ = c;
    ctrl_->get_CoreWebView2(&wv_);
    RECT rc{0, 0, w_, h_};
    ctrl_->put_Bounds(rc);
    ctrl_->put_IsVisible(TRUE);
    LPWSTR bv = nullptr;
    if (SUCCEEDED(env_->get_BrowserVersionString(&bv)) && bv) {
      browserVersion_ = ToU8(bv);
      CoTaskMemFree(bv);
    }
    wv_->get_BrowserProcessId(&browserPid_);

    wv_->add_NavigationCompleted(
        Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs* a) -> HRESULT {
              BOOL ok = FALSE;
              COREWEBVIEW2_WEB_ERROR_STATUS st = COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
              a->get_IsSuccess(&ok);
              a->get_WebErrorStatus(&st);
              navCount_++;
              lastNavOk_ = ok;
              lastNavStatus_ = (int)st;
              if (navDeferred_) {
                auto d = navDeferred_;
                navDeferred_.reset();
                Napi::Env env = d->Env();
                InJs(env, [&] {
                  auto o = Napi::Object::New(env);
                  o.Set("ok", Napi::Boolean::New(env, ok));
                  o.Set("webErrorStatus", Napi::Number::New(env, (int)st));
                  o.Set("source", Napi::String::New(env, Source()));
                  d->Resolve(o);
                });
              }
              return S_OK;
            })
            .Get(),
        &navToken_);

    wv_->add_ProcessFailed(
        Callback<ICoreWebView2ProcessFailedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* a) -> HRESULT {
              COREWEBVIEW2_PROCESS_FAILED_KIND k;
              a->get_ProcessFailedKind(&k);
              processFailures_++;
              lastProcessFailedKind_ = (int)k;
              return S_OK;
            })
            .Get(),
        &failToken_);

    ctrl_->add_MoveFocusRequested(
        Callback<ICoreWebView2MoveFocusRequestedEventHandler>(
            [this](ICoreWebView2Controller*, ICoreWebView2MoveFocusRequestedEventArgs* a) -> HRESULT {
              moveFocusRequested_++;
              a->put_Handled(TRUE);
              // Hand keyboard focus back to the Electron top-level window; Chromium
              // forwards it to the focused renderer.
              SetFocus(parent_);
              return S_OK;
            })
            .Get(),
        &moveFocusToken_);
    ctrl_->add_GotFocus(Callback<ICoreWebView2FocusChangedEventHandler>(
                            [this](ICoreWebView2Controller*, IUnknown*) -> HRESULT {
                              gotFocus_++;
                              return S_OK;
                            })
                            .Get(),
                        &gotFocusToken_);
    ctrl_->add_LostFocus(Callback<ICoreWebView2FocusChangedEventHandler>(
                             [this](ICoreWebView2Controller*, IUnknown*) -> HRESULT {
                               lostFocus_++;
                               return S_OK;
                             })
                             .Get(),
                         &lostFocusToken_);
  }

  std::string Source() {
    if (!wv_) return "";
    LPWSTR s = nullptr;
    if (FAILED(wv_->get_Source(&s)) || !s) return "";
    std::string r = ToU8(s);
    CoTaskMemFree(s);
    return r;
  }

  Napi::Object StateObject(Napi::Env env) {
    auto o = Napi::Object::New(env);
    o.Set("ready", Napi::Boolean::New(env, (bool)wv_));
    o.Set("source", Napi::String::New(env, Source()));
    o.Set("browserVersion", Napi::String::New(env, browserVersion_));
    o.Set("browserProcessId", Napi::Number::New(env, browserPid_));
    o.Set("navCount", Napi::Number::New(env, navCount_));
    o.Set("lastNavOk", Napi::Boolean::New(env, lastNavOk_));
    o.Set("lastNavStatus", Napi::Number::New(env, lastNavStatus_));
    o.Set("processFailures", Napi::Number::New(env, processFailures_));
    o.Set("lastProcessFailedKind", Napi::Number::New(env, lastProcessFailedKind_));
    o.Set("moveFocusRequested", Napi::Number::New(env, moveFocusRequested_));
    o.Set("gotFocus", Napi::Number::New(env, gotFocus_));
    o.Set("lostFocus", Napi::Number::New(env, lostFocus_));
    o.Set("hostHwndHasFocus", Napi::Boolean::New(env, host_ && IsChild(host_, GetFocus())));
    if (host_) {
      RECT r;
      GetWindowRect(host_, &r);
      o.Set("hostWidth", Napi::Number::New(env, r.right - r.left));
      o.Set("hostHeight", Napi::Number::New(env, r.bottom - r.top));
      o.Set("hostDpi", Napi::Number::New(env, (int)GetDpiForWindow(host_)));
    }
    if (ctrl_) {
      double scale = 0;
      ComPtr<ICoreWebView2Controller3> c3;
      if (SUCCEEDED(ctrl_.As(&c3))) c3->get_RasterizationScale(&scale);
      o.Set("rasterizationScale", Napi::Number::New(env, scale));
    }
    return o;
  }

  bool RequireReady(Napi::Env env, const DeferredPtr& d) {
    if (wv_) return true;
    d->Reject(Napi::Error::New(env, "webview not ready").Value());
    return false;
  }

  Napi::Value Navigate(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto d = std::make_shared<Napi::Promise::Deferred>(env);
    if (!RequireReady(env, d)) return d->Promise();
    std::wstring url = ToW(info[0].ToString().Utf8Value());
    if (navDeferred_) Reject(env, navDeferred_, "superseded by a new navigation");
    navDeferred_ = d;
    HRESULT hr = wv_->Navigate(url.c_str());
    if (FAILED(hr)) {
      navDeferred_.reset();
      d->Reject(Napi::Error::New(env, "Navigate failed " + Hr(hr)).Value());
    }
    return d->Promise();
  }

  Napi::Value SetBounds(const Napi::CallbackInfo& info) {
    x_ = info[0].ToNumber().Int32Value();
    y_ = info[1].ToNumber().Int32Value();
    w_ = info[2].ToNumber().Int32Value();
    h_ = info[3].ToNumber().Int32Value();
    if (host_) SetWindowPos(host_, HWND_TOP, x_, y_, w_, h_, SWP_NOACTIVATE);
    if (ctrl_) {
      RECT rc{0, 0, w_, h_};
      ctrl_->put_Bounds(rc);
    }
    return info.Env().Undefined();
  }

  Napi::Value SetVisible(const Napi::CallbackInfo& info) {
    bool v = info[0].ToBoolean().Value();
    if (host_) ShowWindow(host_, v ? SW_SHOWNA : SW_HIDE);
    if (ctrl_) ctrl_->put_IsVisible(v ? TRUE : FALSE);
    return info.Env().Undefined();
  }

  Napi::Value NotifyParentMoved(const Napi::CallbackInfo& info) {
    if (ctrl_) ctrl_->NotifyParentWindowPositionChanged();
    return info.Env().Undefined();
  }

  Napi::Value Focus(const Napi::CallbackInfo& info) {
    HRESULT hr = ctrl_ ? ctrl_->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) : E_FAIL;
    return Napi::Boolean::New(info.Env(), SUCCEEDED(hr));
  }

  // Electron's webContents.focus() does not move Win32 focus out of the WebView2
  // child window, so the host must return it to the top-level window explicitly.
  Napi::Value ReleaseFocus(const Napi::CallbackInfo& info) {
    return Napi::Boolean::New(info.Env(), SetFocus(parent_) != nullptr || GetFocus() == parent_);
  }

  Napi::Value ExecuteScript(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto d = std::make_shared<Napi::Promise::Deferred>(env);
    if (!RequireReady(env, d)) return d->Promise();
    std::wstring js = ToW(info[0].ToString().Utf8Value());
    HRESULT hr = wv_->ExecuteScript(
        js.c_str(), Callback<ICoreWebView2ExecuteScriptCompletedHandler>(
                        [d, env](HRESULT r, LPCWSTR json) -> HRESULT {
                          if (FAILED(r)) {
                            Reject(env, d, "ExecuteScript failed " + Hr(r));
                            return S_OK;
                          }
                          std::string s = ToU8(json);
                          InJs(env, [&] { d->Resolve(Napi::String::New(env, s)); });
                          return S_OK;
                        })
                        .Get());
    if (FAILED(hr)) d->Reject(Napi::Error::New(env, "ExecuteScript call failed " + Hr(hr)).Value());
    return d->Promise();
  }

  Napi::Value CallCdp(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto d = std::make_shared<Napi::Promise::Deferred>(env);
    if (!RequireReady(env, d)) return d->Promise();
    std::wstring method = ToW(info[0].ToString().Utf8Value());
    std::wstring params = ToW(info.Length() > 1 ? info[1].ToString().Utf8Value() : std::string("{}"));
    HRESULT hr = wv_->CallDevToolsProtocolMethod(
        method.c_str(), params.c_str(),
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [d, env](HRESULT r, LPCWSTR json) -> HRESULT {
              if (FAILED(r)) {
                Reject(env, d, "CallDevToolsProtocolMethod failed " + Hr(r));
                return S_OK;
              }
              std::string s = ToU8(json);
              InJs(env, [&] { d->Resolve(Napi::String::New(env, s)); });
              return S_OK;
            })
            .Get());
    if (FAILED(hr)) d->Reject(Napi::Error::New(env, "CallDevToolsProtocolMethod call failed " + Hr(hr)).Value());
    return d->Promise();
  }

  Napi::Value CapturePreview(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    auto d = std::make_shared<Napi::Promise::Deferred>(env);
    if (!RequireReady(env, d)) return d->Promise();
    ComPtr<IStream> stream;
    HRESULT hr = CreateStreamOnHGlobal(nullptr, TRUE, &stream);
    if (FAILED(hr)) {
      d->Reject(Napi::Error::New(env, "CreateStreamOnHGlobal failed " + Hr(hr)).Value());
      return d->Promise();
    }
    hr = wv_->CapturePreview(
        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, stream.Get(),
        Callback<ICoreWebView2CapturePreviewCompletedHandler>([d, env, stream](HRESULT r) -> HRESULT {
          if (FAILED(r)) {
            Reject(env, d, "CapturePreview failed " + Hr(r));
            return S_OK;
          }
          HGLOBAL g = nullptr;
          STATSTG st{};
          GetHGlobalFromStream(stream.Get(), &g);
          stream->Stat(&st, STATFLAG_NONAME);
          size_t n = (size_t)st.cbSize.QuadPart;
          void* p = GlobalLock(g);
          InJs(env, [&] { d->Resolve(Napi::Buffer<uint8_t>::Copy(env, (uint8_t*)p, n)); });
          GlobalUnlock(g);
          return S_OK;
        }).Get());
    if (FAILED(hr)) d->Reject(Napi::Error::New(env, "CapturePreview call failed " + Hr(hr)).Value());
    return d->Promise();
  }

  Napi::Value State(const Napi::CallbackInfo& info) { return StateObject(info.Env()); }

  Napi::Value Close(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();
    if (navDeferred_) {
      navDeferred_->Reject(Napi::Error::New(env, "closed").Value());
      navDeferred_.reset();
    }
    if (wv_) {
      wv_->remove_NavigationCompleted(navToken_);
      wv_->remove_ProcessFailed(failToken_);
    }
    if (ctrl_) {
      ctrl_->remove_MoveFocusRequested(moveFocusToken_);
      ctrl_->remove_GotFocus(gotFocusToken_);
      ctrl_->remove_LostFocus(lostFocusToken_);
      ctrl_->Close();
    }
    wv_.Reset();
    ctrl_.Reset();
    env_.Reset();
    bool wasOpen = host_ != nullptr;
    if (host_) {
      DestroyWindow(host_);
      host_ = nullptr;
    }
    if (wasOpen) Unref();
    return Napi::Boolean::New(env, wasOpen);
  }

  HWND parent_ = nullptr;
  HWND host_ = nullptr;
  std::wstring userData_, args_;
  bool allowSso_ = false;
  bool coInit_ = false;
  int x_ = 0, y_ = 0, w_ = 800, h_ = 600;
  ComPtr<ICoreWebView2Environment> env_;
  ComPtr<ICoreWebView2Controller> ctrl_;
  ComPtr<ICoreWebView2> wv_;
  DeferredPtr navDeferred_;
  EventRegistrationToken navToken_{}, failToken_{}, moveFocusToken_{}, gotFocusToken_{}, lostFocusToken_{};
  std::string browserVersion_;
  UINT32 browserPid_ = 0;
  int navCount_ = 0, lastNavStatus_ = 0, processFailures_ = 0, lastProcessFailedKind_ = -1;
  int moveFocusRequested_ = 0, gotFocus_ = 0, lostFocus_ = 0;
  bool lastNavOk_ = false;
};

Napi::Object InitAll(Napi::Env env, Napi::Object exports) { return Host::Init(env, exports); }

NODE_API_MODULE(webview2_host, InitAll)
