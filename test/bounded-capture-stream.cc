#include "../native/webview2-host/src/bounded-capture-stream.h"
#include <cassert>

int main() {
  Microsoft::WRL::ComPtr<IStream> stream;
  assert(SUCCEEDED(BoundedCaptureStream::Create(8, &stream)));
  char data[10] = {};
  ULONG written = 99;
  assert(SUCCEEDED(stream->Write(data, 8, &written)) && written == 8);
  assert(!static_cast<BoundedCaptureStream*>(stream.Get())->Exceeded());
  assert(stream->Write(data, 1, &written) == STG_E_MEDIUMFULL && written == 0);
  assert(static_cast<BoundedCaptureStream*>(stream.Get())->Exceeded());
  STATSTG stat{};
  assert(SUCCEEDED(stream->Stat(&stat, STATFLAG_NONAME)) && stat.cbSize.QuadPart == 8);
  LARGE_INTEGER offset{};
  offset.QuadPart = 7;
  assert(SUCCEEDED(stream->Seek(offset, STREAM_SEEK_SET, nullptr)));
  assert(stream->Write(data, 2, &written) == STG_E_MEDIUMFULL && written == 0);
  offset.QuadPart = 9;
  assert(SUCCEEDED(stream->Seek(offset, STREAM_SEEK_SET, nullptr)));
  assert(stream->Write(data, 1, &written) == STG_E_MEDIUMFULL && written == 0);
  ULARGE_INTEGER size{};
  size.QuadPart = 9;
  assert(stream->SetSize(size) == STG_E_MEDIUMFULL);
  assert(SUCCEEDED(stream->Stat(&stat, STATFLAG_NONAME)) && stat.cbSize.QuadPart == 8);
  Microsoft::WRL::ComPtr<IStream> clone;
  assert(stream->Clone(&clone) == STG_E_INVALIDFUNCTION && !clone);
  return 0;
}
