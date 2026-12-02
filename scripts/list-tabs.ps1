# 枚举 Edge 窗口的所有 TabItem
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$winCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$ws = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $winCond)

$tabCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
foreach ($w in $ws) {
  $p = Get-Process -Id $w.Current.ProcessId -ErrorAction SilentlyContinue
  if (-not $p -or $p.ProcessName -notmatch 'msedge') { continue }
  Write-Output ("WINDOW [" + $w.Current.Name + "]")
  $tabs = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tabCond)
  Write-Output ("  TabItems: " + $tabs.Count)
  foreach ($t in $tabs) {
    Write-Output ("    tab: [" + $t.Current.Name + "]")
  }
}
