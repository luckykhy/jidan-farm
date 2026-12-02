# 通用扩展重载：导航到 <browser>://extensions 并点农场修改器卡片的「重新加载」
param(
  [string]$ProcName = 'chrome',
  [string]$ExtUrl = 'chrome://extensions',
  [string]$TitleMark = 'Google Chrome'
)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

$root = [System.Windows.Automation.AutomationElement]::RootElement
$winCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')

function Get-TargetWindows {
  $out = @()
  $ws = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $winCond)
  foreach ($w in $ws) {
    $p = Get-Process -Id $w.Current.ProcessId -ErrorAction SilentlyContinue
    if ($p -and $p.ProcessName -match $ProcName) { $out += $w }
  }
  return $out
}

function Get-Omnibox($w) {
  $editCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
  $edits = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)
  foreach ($e in $edits) { if ($e.Current.Name -match '地址|搜索|address|search') { return $e } }
  if ($edits.Count -gt 0) { return $edits[0] }
  return $null
}

# 1) 找目标窗口：优先扩展页 → 新标签页 → 任意普通窗口
$windows = Get-TargetWindows
Write-Output ("窗口数: " + $windows.Count)
foreach ($w in $windows) { Write-Output ("  [" + $w.Current.Name + "]") }
$target = $null
foreach ($w in $windows) { if ($w.Current.Name -match '扩展') { $target = $w; break } }
if (-not $target) { foreach ($w in $windows) { if ($w.Current.Name -match '新建标签页|新标签页') { $target = $w; break } } }
if (-not $target) { foreach ($w in $windows) { if ($w.Current.Name -match $TitleMark) { $target = $w; break } } }
if (-not $target) { Write-Output '没有可用窗口'; exit 1 }
Write-Output ("目标窗口: [" + $target.Current.Name + "]")

# 2) 若不在扩展页：地址栏导航过去
if ($target.Current.Name -notmatch '扩展') {
  $bar = Get-Omnibox $target
  if (-not $bar) { Write-Output '没找到地址栏'; exit 1 }
  $vp = $bar.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  $vp.SetValue($ExtUrl)
  Start-Sleep -Milliseconds 400
  $null = $bar.SetFocus()
  Start-Sleep -Milliseconds 400
  [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
  Write-Output ("已导航: " + $ExtUrl)
  Start-Sleep -Seconds 3
}

# 3) 找扩展页窗口里的「重新加载」按钮（归属农场修改器卡片）
$windows = Get-TargetWindows
$extWin = $null
foreach ($w in $windows) { if ($w.Current.Name -match '扩展') { $extWin = $w; break } }
if (-not $extWin) { Write-Output '扩展页窗口没出现'; exit 1 }
Write-Output ("扩展页窗口: [" + $extWin.Current.Name + "]")

$btnCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, '重新加载')
$btns = $extWin.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
Write-Output ("重新加载按钮数: " + $btns.Count)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$done = $false
foreach ($b in $btns) {
  $anc = $walker.GetParent($b)
  $chain = ''
  for ($i = 0; $i -lt 8 -and $null -ne $anc -and $anc -ne $root; $i++) {
    $chain += ' ' + $anc.Current.Name
    $anc = $walker.GetParent($anc)
  }
  if ($chain -match '农场修改器') {
    $inv = $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $inv.Invoke()
    Write-Output '>>> 已点击农场修改器的重新加载'
    $done = $true
    break
  }
}
if (-not $done) {
  if ($btns.Count -eq 1) {
    $inv = $btns[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $inv.Invoke()
    Write-Output '>>> 仅一个重载按钮，已点击'
  } else {
    Write-Output '未找到可点的重载按钮'
    exit 1
  }
}
