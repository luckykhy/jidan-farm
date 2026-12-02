$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop '鸡蛋工具箱.lnk'
$ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut($lnk)
$s.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
$s.Arguments = '"' + (Join-Path $root 'desktop\app.vbs') + '"'
$s.WorkingDirectory = $root
$s.IconLocation = (Join-Path $root 'desktop\egg.ico') + ',0'
$s.Description = '鸡蛋社区工具箱：农场机器人 · 每日冲级 · 签到 · 存档修改器'
$s.WindowStyle = 7
$s.Save()
Write-Output ('OK ' + $lnk)
