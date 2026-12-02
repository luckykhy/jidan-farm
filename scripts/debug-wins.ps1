# debug filter
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$winCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$ws = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $winCond)
Write-Output ("wins: " + $ws.Count)
foreach ($w in $ws) {
  $pidNum = $w.Current.ProcessId
  $p = Get-Process -Id $pidNum -ErrorAction SilentlyContinue
  $pn = if ($p) { $p.ProcessName } else { "<gone>" }
  Write-Output ("win pid=" + $pidNum + " proc=" + $pn + " name=[" + $w.Current.Name + "]")
}
