{
  "targets": [
    {
      "target_name": "video-tools-paths",
      "sources": ["src/addon.cc"],
      "defines": [
        "NAPI_VERSION=8",
        "UNICODE",
        "_UNICODE",
        "NOMINMAX",
        "WIN32_LEAN_AND_MEAN"
      ],
      "libraries": [
        "shell32.lib",
        "ole32.lib",
        "bcrypt.lib"
      ],
      "msvs_settings": {
        "VCCLCompilerTool": {
          "AdditionalOptions": ["/std:c++17", "/EHsc"]
        }
      }
    }
  ]
}
