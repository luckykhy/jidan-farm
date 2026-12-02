# 枚举浏览器相关进程的可见顶层窗口（找文件对话框）
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WEnum2 {
  public delegate bool EnumCb(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumCb cb, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
}
'@
$script:found = New-Object System.Collections.ArrayList
$cb = {
  param($h, $l)
  if ([WEnum2]::IsWindowVisible($h)) {
    $procId = 0
    [WEnum2]::GetWindowThreadProcessId($h, [ref]$procId) | Out-Null
    $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($p -and $p.ProcessName -match 'chrome|msedge|quark|ApplicationFrameHost') {
      $sb = New-Object System.Text.StringBuilder 256
      [WEnum2]::GetWindowText($h, $sb, 256) | Out-Null
      $cn = New-Object System.Text.StringBuilder 256
      [WEnum2]::GetClassName($h, $cn, 256) | Out-Null
      $cls = $cn.ToString()
      if ($sb.ToString().Length -gt 0 -or $cls -eq '#32770') {
        $script:found.Add(("pid={0} proc={1} class={2} title={3}" -f $procId, $p.ProcessName, $cls, $sb.ToString())) | Out-Null
      }
    }
  }
  return $true
}
[WEnum2]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
$script:found | ForEach-Object { $_ }
if ($script:found.Count -eq 0) { Write-Output "(no matching windows)" }
