# UIA: fill Edge new-tab window address bar with URL, then Enter (single pass)
param([string]$Url = "edge://extensions")
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)

$editCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)

foreach ($w in $windows) {
  $pid2 = $w.Current.ProcessId
  $proc = Get-Process -Id $pid2 -ErrorAction SilentlyContinue
  if (-not $proc -or $proc.ProcessName -notmatch 'msedge') { continue }
  if ($w.Current.Name -notmatch 'Microsoft') { continue }  # skip --app toolbox windows
  Write-Output ("CANDIDATE [" + $w.Current.Name + "]")
  $edits = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)
  Write-Output ("  edits: " + $edits.Count)
  if ($edits.Count -eq 0) { continue }
  $bar = $edits[0]
  $val = ""
  try { $val = $bar.Current.Value.Value } catch {}
  Write-Output ("  omnibox value: [" + $val + "]")
  # 窗口标题是「新建标签页」就直接导航；其他窗口（已有页面）跳过
  if ($w.Current.Name -notmatch '新建标签页') { continue }

  Write-Output ("TARGET: filling " + $Url)
  $vp = $null
  try { $vp = $bar.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern) } catch {}
  if (-not $vp) { Write-Output "  no ValuePattern"; continue }
  $vp.SetValue($Url)
  Start-Sleep -Milliseconds 500
  $null = $bar.SetFocus()
  Start-Sleep -Milliseconds 500
  [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
  Write-Output ("NAVIGATED: " + $Url)
  break
}
