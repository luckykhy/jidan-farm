' 鸡蛋工具箱启动器：后台运行 Node 服务并打开应用窗口
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
root = fso.GetParentFolderName(here)
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = root
sh.Run "node desktop\server.cjs --app", 0, False