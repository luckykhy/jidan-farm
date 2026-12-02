# 鸡蛋农场 · 工具箱（jidan-farm）

> 📖 **整个项目从 0 开始的设计实现过程见 [docs/DESIGN.md](docs/DESIGN.md)**（含架构图、每一步的决策、踩坑与修复记录）

围绕鸡蛋社区 `/farm`（农场物语）的四个工具，合并为一个项目：

| 模块 | 位置 | 干什么 |
|---|---|---|
| 🖥️ 桌面版 | `desktop/` | 桌面快捷方式启动的控制台窗口：按钮跑机器人/冲级/签到，看实时日志 |
| 🤖 自动游玩机器人 | 根目录（`src/`） | 用真实浏览器点真实按钮挂着自动玩。只调用游戏自己的 UI，不伪造请求、不改存档 |
| 🛠️ 存档修改面板 | `editor/` | 注入式图形面板：改软币/经验/体力/积分/背包/地块，改完自动同步云存档。仅本地调试用 |
| 🐣 社区经验助手 | `src/community.js` | 每日签到 + 自动发帖攒经验，冲等级（小鸡仔 → 母鸡 → 老母鸡） |

```bash
npm install        # 装依赖（只有机器人需要 playwright-core）
npm test           # 规则引擎单测
npm run editor:build   # 改过 editor/panel.js 后重新生成 index.html / 扩展 / 油猴脚本
npm run ext:reload:edge    # 重建后自动重载 Edge 扩展（UIA 点「重新加载」，无需手点）
npm run ext:reload:chrome  # 同上，Chrome
npm run ext:reload:quark   # 同上，夸克
```

重载脚本会自动开扩展管理页、找农场修改器卡片点「重新加载」；浏览器没开会新开窗口，不会动你开着的页面标签。重载后**已打开的农场标签页要刷新一次**才会用新面板。

---

# 第一部分 · 自动游玩机器人

## 你需要什么

- Node ≥ 22（你已是 v22.18.0）
- 本机装了 Microsoft Edge（默认就用它，`playwright-core` 不下载浏览器）
- 一个农场账号（用户名 + 密码即可，登录态能存 30 天）

## 接上线上农场（已接通，可直接跑）

线上 `/farm` 是把独立应用 `/farm-app` 内嵌在 iframe 里。机器人走 `driver: "live"`（config.json 已配好）：

```bash
node src/index.js run --live --once --dry   # 空跑：真实登录读档，只打印打算做的动作
node src/index.js run --live                # 一直挂着玩
node src/index.js run --live --cycles 20    # 跑 20 轮收工
```

config.json 里 `"driver": "live"` 已写好，直接 `run` 就是 live 模式。登录态在 `auth/state.json`（30 天有效）：

- 过期了重生成：`node scripts/seed-state.js`（用 config 里的账号密码换新 cookie，只花 1 次登录额度）
- 或 `node src/index.js login`（开可见浏览器，要邮箱验证码时手动过一次）
- `/login` 限流 **10 次/10 分钟**，别反复重试

## 机器人怎么决策（按游戏真实机制）

`src/rules.js` 是纯函数，18 条单测（`npm test`）。每块地一轮只做一件事，优先级：

```
成熟收获 > 水分危急抢救 > 除虫 > 除草 > 浇水 > 空地播种 > 开垦 > 卖盈余种子 > 买种子 > 签到/任务
```

结合「农场物语」的数值设计（读自 `capture/farm-app/js/cfg.js`）：

- **湿度 ≥ 50 有 +10% 生长加成**（`MOISTURE.BONUS_AT`），所以 `moistureLow` 默认调到 50；浇水是 **+40** 而不是回满
- **每茬浇水最多 10 次**（`WATER.MAX_PER_CYCLE`），到顶不再浇
- **体力账**：收获/签到/卖货免费，浇水除草除虫各 1，播种 2，铲地 3。体力只剩 `energyReserve`（默认 10）时只做免费动作，等回体力
- **播种选种**：手上有的里挑「金币/小时」最高的（`sell × qty ÷ 生长分钟`）
- **收全部**：成熟 ≥ 3 块时走 dock 的「收全部」，一次点完
- **卖种子**：`种子总数 > 地块总数 + 每种留底` 才卖，不会把自己饿死
- **买种子**：空地多于种子、金币够、**等级够**（作物有 unlockLevel）才买
- **冷却**：刚浇过的地 90 秒内不再浇，避免读数延迟导致连点

阈值都在 `config.json` 的 `rules` 里调。

## 动作怎么执行

- 默认 `clickMode: "click"`：**真点击** `#dock` 工具按钮 + `.plot[data-i]` 地块，和人手玩同一条派发链（`render.farm` 的 `intentFor` → `FARM.actions.xxx`）
- 点击 4 秒没成功自动回退 `FARM.actions.xxx(...)`——同样是游戏自己的写入口，实测一轮 25 次浇水有 3 次走了回退，全部成功
- 买种/卖货/签到/任务这类要先开面板的，直接走 API
- 决策只**读** `FARM.state`，绝不写 state、不碰存档 JSON（改档是 `editor/` 的事，两者分立）

## 数据统一：机器人与修改器合并为一个会话（不再互相覆盖）

冲突根源：机器人和你自己浏览器是**两个游戏实例**，各自内存里跑 `FARM.state`、都往同一云存档上传
（按 `meta.lastTickAt` 新旧裁决）——机器人的 vanilla 每 12s 周期上传会拿旧状态整体覆盖，你改的数据就被改回去。

解决（三件套，机器人启动时自动安装）：

1. **关闭周期上传**（`disablePeriodicUpload`）：机器人不再每 12s 整体覆盖云档，只在动作批次后主动 flush
2. **增量合并 flush**（`installCloudMerge`）：机器人每次推送前把「内存 − 基线」的增量加到**云端现值**上
   （coin/exp/points 三个计数器），上传的是「云现值 + 机器人增量」——你的改动不会被回退
3. **云端对账**（`pullCloudIfChanged`）：每个扫描周期检查云档指纹，你在别的窗口改的数值 ≤1 个周期内
   被机器人采纳为新基底，之后的推送自动携带

修改器面板侧（`editor/panel.js`）有同一套机制（`__editorMergePatched`），任何窗口推送都走增量合并。

**合并模式**（桌面「农场机器人 + 修改器」按钮 / 环境变量）：

```bash
set JIDAN_WITH_PANEL=1 && set JIDAN_HEADLESS=0 && node src/index.js run --live
```

可见窗口里机器人挂机玩 + 修改器面板注入同一页面，两者操作**同一份 FARM.state**：
面板里改软币/体力/催熟，机器人下一个决策周期直接按新数据继续；面板改完立即推云，机器人不会覆盖。

⚠️ 仍然注意：**不要同时开两个农场会话手动玩**（比如机器人窗口 + 自己浏览器各开一个 /farm）——
两边都有合并机制时数据能对齐，但体验最稳是只用一个窗口。

## 实测记录（2026-10-03，线上真实账号）

- dry-run 读出：Lv2 / 软币 813 / 体力 200 / 36 地块 / 6 草 4 虫 / 14 草莓种 → 计划除虫 4 + 除草 2 + 播种 23 + 买种 1
- 真跑一轮：**浇水 25**（22 次真点击 + 3 次 API 回退）、播种 1、卖种子 5（回收 +25 金币）
- 复扫确认：待浇 0、草 0、虫 0，体力 192→123 符合浇水消耗

## 为什么它不会被显示 bug 骗到

机器人读的是**数值**（moisture、weed、pest 布尔位、FARM.state），不读文案标签。「侧边栏成熟/可收标签写反」「夜里刷出暴晒烈日当空」这类文案 bug 不影响它判断——它按数字行动。

## 让它长期挂机

游戏状态在客户端推进（`tick()`），所以**页面必须开着**才会继续生长。想长期挂机：

- 本地：`node src/index.js run` 直接挂着，笔记本别关机；Edge `headless: true`（默认）不占屏幕
- 开机自启：任务计划程序加一条 `node <路径>\src\index.js run`，工作目录设成本项目根目录
- 日志在 `logs/bot.log`，每轮一行扫描摘要 + 每个动作一行；退出时自动让游戏写盘并上传云档（走它自己的 `sys.sync.flush`）

## 已知边界

- **播种弹层按作物中文名匹配**（`:text-is("草莓")`），游戏改了作物名要同步
- 播种消耗种子，种子不够的地块游戏会拒（「种子不够了」），机器人记日志跳过，不重复点
- 线上改版后：游戏源码可重抓（`node scripts/grab-farm-app.js`），选择器层不用动——它读的是 FARM 状态而不是 DOM 细节
- 农场游戏代码不在 Gitee 仓库里（master 和 `fzkkk` 分支都没有），本项目靠抓取 `/farm-app` 静态文件对接，不依赖服务端源码

## 机器人目录

```
src/index.js      CLI：login / inspect / run（--live）
src/browser.js    Edge 驱动、storageState 登录态、自动登录
src/live.js       线上驱动：附 iframe、读 FARM.state、真点击/API 双路径
src/rules.js      纯函数规则引擎（18 条单测）
src/state.js      spec 驱动的 DOM 读取器（备用路径，配 selectors.json 用）
src/act.js        spec 路径的点击执行 + 人类化节奏
src/heuristics.js 选择器自动绑定器（inspect 时生成草稿）
src/inspect.js    页面采集 + 存档接口抓包
scripts/          seed-state.js（登录态）/ grab-farm-app.js（抓游戏源码）/ scan.js（源码检索）
fixture/          本地假农场，验证整条链路（node fixture/serve.js）
```

## 自测

```bash
npm test                        # 规则引擎 18 条（含线上机制：体力/浇水上限/收全部/等级门槛）
node fixture/serve.js           # 起本地假农场
node src/index.js run --cycles 6 --config fixture/config.fixture.json --selectors capture/selectors.draft.json
```

---

# 第三部分 · 社区经验助手（community/）

每日签到 + 自动发帖攒经验。走真实 UI（登录态复用 `auth/state.json`），不改服务器数据。

## 经验规则（实测 + 站内源码确认）

| 来源 | 经验 | 说明 |
|---|---|---|
| 每日签到 | **+5** | 每天一次；连续满 7 天额外 +5 |
| 发话题 | **+2** | 水帖（溏心蛋）不计 |
| 鸡舍干货 | **再 +2** | 发到「鸡舍」分类，每天前 3 帖有效（合计 +4/帖） |

等级线：**母鸡 50 → 老母鸡 150 → 战斗鸡 500**。

⚠️ **服务器限流**：
- 发帖 **3 帖/10 分钟**（超了会 302 跳回 `/new?err=操作太频繁`，levelup 会自动等 10 分钟重试）
- `/login` **10 次/10 分钟**（登录态 30 天有效，平时不会触发）
- 站内 modbot 会查「与历史内容**完全相同**」的重复帖（无时间窗，命中进审核队列）——
  助手内置 7 篇内容池按「天 + 帖序」轮换并带日期落款，保证不重复；自己改内容池时也遵守这一点

## 每日一条命令

```bash
npm run levelup        # = 签到 + 鸡舍发 3 帖，理想 +17 经验/天
```

从 22/50 出发：**当天 22 → 40+，第二天就满 50 变母鸡**；到 150 老母鸡约再要 6 天。

其他命令：

```bash
npm run status                          # 查积分/经验/连续签到/今日是否已签
npm run checkin                         # 只签到
node src/index.js levelup --posts 2     # 少发几帖
node src/index.js levelup --category jichang   # 发到鸡场（+2/帖）
node src/index.js post --title "标题" --content "正文" --category jishe --tags 农场   # 手动发一帖
node src/index.js levelup --no-wait     # 撞限流不等待，直接结束（下次再跑续上）
```

## 状态与断点

- `logs/community.json` 记录「今天已发几帖」，重复跑 `levelup` 不会超发；隔天自动清零
- 话题内容池在 `src/community.js` 的 `TOPIC_POOL`，想换内容直接改那里
- 日志在 `logs/bot.log`（与机器人共用）

## 实测记录（2026-10-04，线上真实账号）

- `post` 发鸡场帖 +2（22 → 24）
- `post` 发鸡舍帖 +4（24 → 28）
- `levelup` 签到已签自动跳过，3 帖 32 → 40
- `status`：连续签到 3 天 · 经验 40

---

# 第四部分 · 桌面版（desktop/）

一个有图标的桌面应用：双击桌面「鸡蛋工具箱」→ 后台起本机服务（仅 127.0.0.1:8791）→
Edge `--app` 模式弹出独立应用窗口（无地址栏，任务栏有自己的图标）。窗口里的按钮就是真实 CLI。

## 安装（一次性，已执行）

```bash
npm run desktop:install
```

做了三件事：从站点 favicon 生成 `desktop/egg.ico`（站点不可达时用内置画出来的蛋形图标）、
写自定位启动器 `desktop/app.vbs`（不写死项目路径，整个文件夹挪走也能用）、
在桌面创建「鸡蛋工具箱.lnk」（图标是蛋，指向 wscript 后台运行 Node，不弹黑窗）。

## 用法

双击桌面「鸡蛋工具箱」打开窗口：

- **每日冲级**：签到 + 鸡舍发 3 帖（≈ +17 经验/天）；撞限流自动等 10 分钟
- **签到** / **状态刷新**：读积分经验连续签到，进度条显示离「母鸡 / 老母鸡」多远
- **农场机器人 + 修改器**：可见窗口里机器人挂机 + 修改器面板注入同一页面（数据统一，见第一部分）
- **停止当前任务**：结束正在跑的机器人 / 冲级
- 底部控制台实时滚动任务日志；顶部进度条显示升级进度

行为细节：

- 重复双击快捷方式只会再开一个窗口，不会起第二个服务
- **关掉窗口后后台服务自动退出**（窗口每 3s 发心跳，15s 没心跳就收摊，顺手杀掉还在跑的任务）
- 任务跑完会自动刷新一次状态；同一时间只跑一个任务
- 「修改器指南」在窗口右上角，指向 `editor/` 工具页

## 文件

| 文件 | 说明 |
|---|---|
| `desktop/server.cjs` | 控制台服务：静态页 + API（spawn 真实 CLI 子进程，日志流式回传） |
| `desktop/public/index.html` | 窗口页面（进度条 + 按钮 + 日志控制台） |
| `desktop/install.cjs` | 一次性安装：图标 + 启动器 + 桌面快捷方式 |
| `desktop/app.vbs` | 启动器（安装时生成，自定位） |
| `desktop/egg.ico` | 应用图标（安装时生成） |

## 排障记录（2026-10-04）

- 任务「跑完但一直显示运行中」：channel 版 Edge 的 `browser.close()` 实测拖 30-60s
  （Edge「启动增强」常驻后台），且 `browser.process()` 拿不到进程。
  修复：launch 后走 CDP `SystemInfo.getProcessInfo` 拿浏览器根 pid（毫秒级），
  优雅关 1.5s 没关掉就 `taskkill /pid <pid> /T /F`，一次性命令 11s 内收工
- Windows 上子进程 `close` 事件可能被孙进程拖住的 stdio 管道延迟：
  任务结束记账用 `exit` 与 `close` 谁先到谁生效

---

# 第二部分 · 存档修改面板（editor/）

一个注入式图形面板：在游戏页面运行后，可以直接修改**软币、经验、体力、积分、背包、地块**等所有存档数据，
改完自动写盘并同步到服务器云存档。**仅用于自己游戏的本地调试。**

## 文件

| 文件 | 说明 |
|---|---|
| `editor/index.html` | 工具主页：使用说明 + 控制台代码复制 + 书签拖拽（面板源码已内嵌，双击即可打开） |
| `editor/panel.js` | 面板完整源码（唯一真源，其余文件由它派生） |
| `editor/auto-extension/` | Chrome/Edge/Quark 扩展：加载后打开农场页自动弹出面板 |
| `editor/farm-editor.user.js` | Tampermonkey 油猴脚本版自动弹出 |
| `editor/index.template.html` | 工具页模板（源码占位符版本） |
| `editor/build.cjs` | 构建脚本：`npm run editor:build` 从 panel.js 重新生成 index.html、扩展 content.js、油猴脚本 |
| `editor/serve.cjs` | 本地预览服务器（`npm run editor:serve` → http://127.0.0.1:8765） |

## 用法（四选一）

0. **自动弹出（推荐日常使用）**：
   - **浏览器扩展**：打开 `chrome://extensions`（Edge 为 `edge://extensions`，Quark 为 `quark://extensions`）
     → 开启「开发者模式」→「加载已解压的扩展程序」→ 选择 `editor/auto-extension/` 文件夹。
     以后打开 `/farm` 面板自动弹出。
   - **油猴脚本**：装 Tampermonkey → 新建脚本 → 粘贴 `editor/farm-editor.user.js` 内容保存。
1. **控制台**：打开 `https://101.42.5.199:3012/farm` → F12 → Console → 粘贴 panel.js 全部内容回车。
   （Chrome/Edge 首次粘贴需先手动输入 `allow pasting`）
2. **书签**：双击打开 `editor/index.html`，把页面上的「🛠️ 农场修改器」按钮拖到书签栏，在农场页点击即可呼出。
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
- **排行榜的「积分」是游戏内累计积分**（`points.earnedTotal` / `stats.totalPointsEarned`，服务端按存档快照排序），
  不是余额——所以面板 v1.2 起改「积分」会同步抬高这两个累计字段（只升不降），改完榜单就跟上；
  作物兑换走的游戏 `earn()` 本来就三个字段一起加，所以天然正常。
- **改积分要用面板的「应用」按钮或 `__FARM_EDITOR__.set()`**（自带拉基底→设值→推送→校验→重放），
  不要在脚本里再手动补一次 `flush`——并发两次 flush 会竞态（后者拿旧云档把改动盖回去，实测踩过）。
- 「全部催熟」的正确姿势是把 `plot.state` 置为 `'ripe'` 并 `progress = 1`；
  不要把 `readyAt` 拨到过去——那会被 tick 判定为枯萎清空地块（实测踩过）。

## 两个模块怎么配合

机器人负责「正常玩」（真实点击、数值推进、上得了排行），面板负责「调试验算」（快速验证等级/解锁/经济曲线）。
调完经济参数后用 `editor` 重置资源，再让 `bot` 挂机跑一轮，看规则引擎在新数值下是否还合理。
