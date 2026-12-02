# 🛠️ 农场物语 · 存档修改器

给自己的「农场物语」（鸡蛋社区 `/farm`）做的注入式图形修改面板。
运行后会在页面右上角弹出一个可拖动的面板，直接修改软币、经验、体力、积分、背包、地块等全部存档数据，改完自动写盘并同步服务器云存档。

## 文件

| 文件 | 说明 |
|---|---|
| `index.html` | 工具主页：使用说明 + 控制台代码复制 + 书签拖拽（面板源码已内嵌，双击即可打开） |
| `panel.js` | 面板完整源码（唯一真源，其余文件由它派生） |
| `auto-extension/` | Chrome/Edge 扩展：加载后打开农场页自动弹出面板 |
| `farm-editor.user.js` | Tampermonkey 油猴脚本版自动弹出 |
| `index.template.html` | 工具页模板（源码占位符版本） |
| `build.cjs` | 构建脚本：`node editor/build.cjs` 从 panel.js 重新生成 index.html、扩展 content.js、油猴脚本 |

## 用法（五选一）

0. **和机器人一起跑（推荐，桌面版）**：双击桌面「鸡蛋工具箱」→ 点「农场机器人 + 修改器」，
   会打开一个**可见的游戏窗口**并把面板注入进去——机器人和面板共用同一份 `FARM.state`，
   数值改动不会再被机器人覆盖（云同步走增量合并）。见 `desktop/server.cjs`。
0. **自动弹出（推荐日常使用）**：
   - **浏览器扩展**：打开 `chrome://extensions`（Edge 为 `edge://extensions`）→ 开启「开发者模式」→
     「加载已解压的扩展程序」→ 选择 `auto-extension/` 文件夹。以后打开 `/farm` 面板自动弹出。
   - **油猴脚本**：装 Tampermonkey → 新建脚本 → 粘贴 `farm-editor.user.js` 内容保存。
1. **控制台**：打开 `https://101.42.5.199:3012/farm` → F12 → Console → 粘贴 panel.js 全部内容回车。
   （Chrome/Edge 首次粘贴需先手动输入 `allow pasting`）
2. **书签**：双击打开 `index.html`，把页面上的「🛠️ 农场修改器」按钮拖到书签栏，在农场页点击即可呼出。
3. **常驻**：把 `panel.js` 放到服务器 `farm-app/js/` 目录，在 `farm-app/index.html` 的 `</body>` 前加
   `<script src="js/panel.js"></script>`（仅建议开发环境使用）。

## 面板功能

- **数值修改**：软币 / 经验 / 等级 / 体力（当前、上限）/ 积分 / 已解锁地块数，改完点「应用」
- **快捷操作**：软币 +10 万、体力拉满、解锁全部地块、全部浇透、清草除虫、全部催熟
- **背包编辑**：改数量、增删物品（下拉列表覆盖全部种子/作物/道具/肥料）
- **存档管理**：导出 JSON（自动下载 + 复制）、导入 JSON、立即上传云端、清档重来（双重确认）

## 已验证的游戏接口

```
FARM.state                        存档内存态（游戏每 5s 自动写盘 + 上传）
FARM.sys.save.save()              立即写 localStorage
FARM.sys.save.exportText()        导出存档 JSON 文本
FARM.sys.save.importText(text)    导入存档（自带校验/迁移/存盘/刷新 UI）
FARM.sys.save.reset()             清档重来
FARM.sys.sync.markDirty()         标脏，游戏循环 12s 内自动 POST /farm/api/state
FARM.sys.sync.flush('exit')       立即上传（绕过节流）
FARM.data.crops / items / fert    道具目录（.all() .get(id)，含 name/icon）
```

## 关键原理与坑

- **必须改 `FARM.state`（内存态），不能直接改 localStorage**：游戏每 5 秒自动保存，
  页面关闭时还会把内存态回写并上传，直接改本地存储会被原样覆盖回去。
- 云端按 `meta.lastTickAt` 新旧裁决云档/本地档，所以外部改档要拨时间戳；面板改内存态没这个问题。
- 面板里的「积分」只是游戏内记录（`net.js` 是纯前端桩，不发真实请求），论坛账号真实积分以服务器为准。
- 「全部催熟」的正确姿势是把 `plot.state` 置为 `'ripe'` 并 `progress = 1`；
  不要把 `readyAt` 拨到过去——那会被 tick 判定为枯萎清空地块（实测踩过）。
