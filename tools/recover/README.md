# 恢复工具（tools/recover）

项目源码曾因工作区里的 `jidan-farm` 是个 **junction 链接**、而链接目标（`D:\Portable\1-code\projects\jidan-farm`）
被清空/移走而"消失"。好在 ZCode 会话数据库把每一次 Write/Edit 的完整入参都存了下来，
所以源码可以按时间重放还原，而不是从零重写。

## 用到的数据库

```
D:\zcode-home\cli\db\db.sqlite    # 会话库：part 表里 type='tool' 的记录含工具入参（文件全文）
```

## 重放还原

```bash
node tools/recover/replay-restore.cjs
```

做三件事：

1. 取出所有 `Write`/`Edit` 工具调用，路径命中项目根的（含历史目录名 `farm-bot/`、`farm-editor/`）；
2. 归一化路径（`C:\Users\25789\.zcode\...` 与 `D:\zcode-home\...` 视为同一根；`farm-bot/*`→根、`farm-editor/*`→`editor/*`），
   按 `callID/入参哈希` 去重（会话 fork 会让同一次操作在父子会话各存一份），跳过 `status != completed` 的报错操作；
3. 按时间顺序重放：`Write` 落整份文件、`Edit` 精确替换，输出到 `D:\Portable\1-code\projects\jidan-farm`。

结果写在 `last-restore-report.txt`（每个文件的操作次数、最终大小、以及未匹配上的 Edit 明细）。

## 还原后需要人工补齐的

- `editor/build.js` / `editor/serve.js` 重放出来是 `.js`，因根 package.json 是 ESM，需改名为 `.cjs`
- 生成物重新构建：`node editor/build.cjs`（index.html / 扩展 content.js / 油猴脚本）
- 依赖：`node_modules/playwright-core`（本机 npm 不在 PATH，可从备份复制）
- 登录态 `auth/state.json`：`node scripts/verify-panel.mjs` 或 `node src/index.js login` 重新生成
- 桌面图标与快捷方式：`node desktop/install.cjs`
