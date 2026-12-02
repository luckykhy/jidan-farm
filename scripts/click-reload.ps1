# 在标题含 Microsoft Edge 的窗口里找「重新加载」按钮并点掉（农场修改器卡片）
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$winCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$ws = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $winCond)

$btnCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, '重新加载')
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker

$clicked = 0
foreach ($w in $ws) {
  $p = Get-Process -Id $w.Current.ProcessId -ErrorAction SilentlyContinue
  if (-not $p -or $p.ProcessName -notmatch 'msedge') { continue }
  if ($w.Current.Name -notmatch 'Microsoft') { continue }   # 只看普通窗口（含扩展页标签）
  Write-Output ("窗口: [" + $w.Current.Name + "]")
  $btns = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
  Write-Output ("  重新加载按钮数: " + $btns.Count)
  foreach ($b in $btns) {
    $anc = $walker.GetParent($b)
    $chain = ''
    for ($i = 0; $i -lt 8 -and $null -ne $anc -and $anc -ne $root; $i++) {
      $chain += ' | ' + $anc.Current.Name
      $anc = $walker.GetParent($anc)
    }
    Write-Output ("    候选: " + $chain)
    if ($chain -match '农场修改器') {
      $inv = $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
      $inv.Invoke()
      $clicked++
      Write-Output '    >>> 已点击'
      break
    }
  }
}
Write-Output ("clicked=" + $clicked)
if ($clicked -eq 0) { exit 1 }
