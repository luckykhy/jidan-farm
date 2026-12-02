# 选中 Edge 窗口里的「扩展」标签页（TabItem），激活扩展管理页内容
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$winCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$ws = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $winCond)

$tabCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
$found = 0
foreach ($w in $ws) {
  $p = Get-Process -Id $w.Current.ProcessId -ErrorAction SilentlyContinue
  if (-not $p -or $p.ProcessName -notmatch 'msedge') { continue }
  $tabs = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tabCond)
  foreach ($t in $tabs) {
    $nm = $t.Current.Name
    if ($nm -match '扩展') {
      Write-Output ("找到标签: [" + $nm + "]")
      $sel = $t.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
      $sel.Select()
      $found++
      Write-Output '>>> 已选中扩展标签页'
      break
    }
  }
  if ($found -gt 0) { break }
}
if ($found -eq 0) { Write-Output '未找到扩展标签页'; exit 1 }
