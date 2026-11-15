{
  "targets": [
    {
      "target_name": "voice-process-supervisor",
      "type": "executable",
      "sources": ["src/main.cc"],
      "defines": [
        "UNICODE",
        "_UNICODE",
        "NOMINMAX",
        "WIN32_LEAN_AND_MEAN"
      ]
    }
  ]
}
