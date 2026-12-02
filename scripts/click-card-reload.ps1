# 点扩展卡片上的「重新加载」按钮（Chrome/夸克：祖先名匹配不到农场修改器时的兜底逻辑）
param(
  [string]$ProcName = 'chrome',
  [string]$CardMark = '农场修改器',
  [string]$PageMark = '扩展'
)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$winCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$ws = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $winCond)

$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$extWin = $null
foreach ($w in $ws) {
  $p = Get-Process -Id $w.Current.ProcessId -ErrorAction SilentlyContinue
  if (-not $p -or $p.ProcessName -notmatch $ProcName) { continue }
  Write-Output ("WIN [" + $w.Current.Name + "]")
  if ($w.Current.Name -match $PageMark) { $extWin = $w }
}
if (-not $extWin) { Write-Output 'NO-EXT-WINDOW'; exit 1 }

$btnCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, '重新加载')
$btns = $extWin.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
Write-Output ("buttons: " + $btns.Count)

$candidate = $null
foreach ($b in $btns) {
  $anc = $walker.GetParent($b)
  $chain = ''
  for ($i = 0; $i -lt 12 -and $null -ne $anc -and $anc -ne $root; $i++) {
    $chain += ' | ' + $anc.Current.Name
    $anc = $walker.GetParent($anc)
  }
  Write-Output ("CHAIN:" + $chain)
  if ($chain -match $CardMark) { $candidate = $b; Write-Output '  -> 匹配卡片标记，选它'; break }
  if (-not $candidate -and $chain.Trim().Length -gt 0) { $candidate = $b }  # 兜底：有内容祖先的（卡片内），跳过无名工具栏按钮
}
if (-not $candidate) { Write-Output 'NO-CANDIDATE'; exit 1 }
$inv = $candidate.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
$inv.Invoke()
Write-Output '>>> CLICKED'
