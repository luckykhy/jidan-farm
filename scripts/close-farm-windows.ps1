# 关掉所有农场标签页所在的窗口（Edge + 夸克），它们的老面板在持续把 208 推上云
param([switch]$WhatIf)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$winCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$ws = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $winCond)

$closed = 0
foreach ($w in $ws) {
  $p = Get-Process -Id $w.Current.ProcessId -ErrorAction SilentlyContinue
  if (-not $p) { continue }
  if ($p.ProcessName -notmatch 'msedge|quark') { continue }
  $nm = $w.Current.Name
  if ($nm -notmatch '农场物语') { continue }   # 只关农场页窗口
  Write-Output ("关闭窗口: [" + $nm + "] (" + $p.ProcessName + ")")
  if (-not $WhatIf) {
    $winPat = $null
    try { $winPat = $w.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern) } catch {}
    if ($winPat) { $winPat.Close(); $closed++ }
    else { Write-Output '  无 WindowPattern，跳过' }
  }
}
Write-Output ("closed=" + $closed)
