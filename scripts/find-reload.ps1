# UIA 探测：找 Edge 窗口里的「重新加载」按钮（扩展管理页）
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)

$btnCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, '重新加载')

foreach ($w in $windows) {
  $name = $w.Current.Name
  $pid2 = $w.Current.ProcessId
  $proc = Get-Process -Id $pid2 -ErrorAction SilentlyContinue
  if ($proc -and $proc.ProcessName -notmatch 'msedge') { continue }
  Write-Output ("WINDOW: " + $name + " (pid " + $pid2 + ")")
  $btns = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
  Write-Output ("  重新加载按钮数: " + $btns.Count)
  foreach ($b in $btns) {
    # 往上找所属卡片，看它属于哪个扩展
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $anc = $walker.GetParent($b)
    $chain = @()
    for ($i = 0; $i -lt 6 -and $anc -ne [System.Windows.Automation.AutomationElement]::RootElement -and $null -ne $anc; $i++) {
      $chain += ($anc.Current.Name + "|" + $anc.Current.ControlType.ProgrammaticName)
      $anc = $walker.GetParent($anc)
    }
    Write-Output ("    btn@" + $b.Current.BoundingRectangle.X + "," + $b.Current.BoundingRectangle.Y + " ancestors: " + ($chain -join " << "))
  }
}
