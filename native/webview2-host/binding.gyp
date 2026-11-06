{
  "targets": [
    {
      "target_name": "webview2_host",
      "sources": ["src/addon.cc"],
      "include_dirs": [
        "<(module_root_dir)/../../spikes/webview2-host/node_modules/node-addon-api",
        "<(module_root_dir)/../../spikes/webview2-host/third_party/Microsoft.Web.WebView2/build/native/include"
      ],
      "defines": [
        "NAPI_VERSION=8",
        "NAPI_DISABLE_CPP_EXCEPTIONS",
        "UNICODE",
        "_UNICODE",
        "NOMINMAX",
        "WIN32_LEAN_AND_MEAN"
      ],
      "libraries": [
        "<(module_root_dir)/../../spikes/webview2-host/third_party/Microsoft.Web.WebView2/build/native/x64/WebView2LoaderStatic.lib",
        "user32.lib",
        "ole32.lib",
        "advapi32.lib",
        "version.lib",
        "shlwapi.lib",
        "iphlpapi.lib",
        "ws2_32.lib"
      ],
      "msvs_settings": {
        "VCCLCompilerTool": {
          "AdditionalOptions": ["/std:c++17", "/EHsc"]
        }
      }
    }
  ]
}
