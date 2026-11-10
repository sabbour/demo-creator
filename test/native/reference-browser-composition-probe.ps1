param([Int64]$Hwnd, [string]$Points, [switch]$LowerHost)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
public static class CompositionProbe {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct GUITHREADINFO {
    public int cbSize, flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret;
    public RECT caretRect;
  }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string name);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window, uint command);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr window, StringBuilder name, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out RECT rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
}
"@ -ReferencedAssemblies System.Drawing
[CompositionProbe]::SetProcessDPIAware() | Out-Null
$window = [IntPtr]$Hwnd
$hostWindow = [CompositionProbe]::FindWindowEx($window, [IntPtr]::Zero, 'DemoCreatorReferenceBrowserHost', $null)
if ($hostWindow -eq [IntPtr]::Zero) { throw 'Reference browser host not found.' }
if ($LowerHost -and -not [CompositionProbe]::SetWindowPos($hostWindow, [IntPtr]1, 0, 0, 0, 0, 0x13)) {
  throw 'Could not lower the reference browser host.'
}
$rect = New-Object CompositionProbe+RECT
if (-not [CompositionProbe]::GetWindowRect($window, [ref]$rect)) { throw 'GetWindowRect failed.' }
$bitmap = New-Object System.Drawing.Bitmap ($rect.right - $rect.left), ($rect.bottom - $rect.top)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$dc = $graphics.GetHdc()
try {
  if (-not [CompositionProbe]::PrintWindow($window, $dc, 2)) { throw 'PrintWindow failed.' }
} finally {
  $graphics.ReleaseHdc($dc)
  $graphics.Dispose()
}
try {
  $colors = @($Points.Split(';') | ForEach-Object {
    $xy = $_.Split(',')
    $color = $bitmap.GetPixel([int]$xy[0], [int]$xy[1])
    '#{0:X2}{1:X2}{2:X2}' -f $color.R, $color.G, $color.B
  })
} finally { $bitmap.Dispose() }
$pidValue = [uint32]0
$thread = [CompositionProbe]::GetWindowThreadProcessId($window, [ref]$pidValue)
$gui = New-Object CompositionProbe+GUITHREADINFO
$gui.cbSize = [Runtime.InteropServices.Marshal]::SizeOf($gui)
if (-not [CompositionProbe]::GetGUIThreadInfo($thread, [ref]$gui)) { throw 'GetGUIThreadInfo failed.' }
$children = @()
$child = [CompositionProbe]::GetWindow($window, 5)
while ($child -ne [IntPtr]::Zero) {
  $name = New-Object System.Text.StringBuilder 256
  [CompositionProbe]::GetClassName($child, $name, 256) | Out-Null
  $children += $name.ToString()
  $child = [CompositionProbe]::GetWindow($child, 2)
}
@{
  colors = $colors
  visible = [CompositionProbe]::IsWindowVisible($hostWindow)
  hostAboveD3D = [array]::IndexOf($children, 'DemoCreatorReferenceBrowserHost') -lt [array]::IndexOf($children, 'Intermediate D3D Window')
  foreground = [CompositionProbe]::GetForegroundWindow().ToInt64().ToString()
  focus = $gui.focus.ToInt64().ToString()
  children = $children
} | ConvertTo-Json -Compress
