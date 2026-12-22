---
name: dsh-tui-pi-config
description: "dsh TUI 配置指南。涉及 TUI 主题/面板/footer、语言、子代理并发与轮数、模型收藏与隐藏、会话保留/resume、ask_user 超时、空闲放锁、preset 记忆，或配置 dsh-tui 段时读本指南：entry `dsh-tui` 20 键（language/theme/panelHeight/maxAgents/maxRounds/maxRoundsGrace/disableSubagent/registeredOnly/jevAttention/footerHints/cacheHitMode/iconSet/rememberPreset/favoriteModels/hiddenModels/retention/resume/askUser/idleReleaseSec/muteModelListing）、DSH_TUI_* 环境变量、快速上手、keybindings.json、/hotkeys。触发词：tui、主题、theme、面板、footer、language、收藏模型、隐藏模型、保留策略、resume、preset、idleReleaseSec。"
---

# dsh-tui-pi 使用指南（TUI 主题 / 子代理治理 / 会话管理）

> pi 风格终端 UI 全套体验增强：主题与活动面板、footer 快捷键提示、`/model` 收藏与隐藏、
> `/history` 回看与 fork、`/preset` 预设切换、会话保留清理、子代理并发治理。
> 本插件同时是 `ask_user_question` 的 TUI 应答面——下面的向导交互在本 TUI 里原生成立。

## 配置入口（profile patch 的 `dsh-tui` entry `config:` 段）

配置存放在 profile 的 `cordis.patch.yml` 里本插件 entry（id 固定为 `dsh-tui`，不是
`dsh-tui-pi`）的 `config:` 段——**`/settings` 浏览器就地读写的就是这里**，一般不用手改。
dsh 0.1.5 的 `~/.dsh/settings.yaml` 已移除：其顶层 `dsh-tui:` 段会在首次 0.1.7 启动时
自动导入 profile（原文件保留为 `settings.yaml.imported`）。
语言 / 主题 / 面板高度 / footer 提示 / 图标集均为 volatile 字段——保存提交即热生效，无需重启。

| 键 | 类型 | 默认 | 作用 |
|----|------|------|------|
| `language` | 任意字符串 | `en` | 界面语言：内置 `locales/` 或 `~/.dsh/locales/` 下语言文件的 id（内置 `en`、`zh-CN`、`ja`、`ko`）；`/language` 经原生 ask-user 面板弹出选择（TUI 或飞书端都能答，先答先得），`/settings` 的 language 行是就地选择器，未知 id 回退 `en` |
| `theme` | 任意字符串 | `auto` | 配色方案；`auto` 跟随终端明暗，也可填任意已注册主题名（内置 20 个 + `~/.dsh/themes/` 用户主题；`/theme` 写回同一段） |
| `panelHeight` | `'1'\|'5'\|'7'\|'10'\|'all'` | `'1'` | think/tool 固定面板高度；`all` = 完整内容（推理 200 行尾随、工具结果 2000 行封顶） |
| `maxAgents` | 非负整数 | `4` | 并发子代理上限，`0` = 不限 |
| `maxRounds` | 非负整数 | `75` | 每个子代理 assistant 消息数上限，到达后注入收尾请求；`0` = 不限 |
| `maxRoundsGrace` | 非负整数 | `7` | 收尾请求后的宽限轮数，超出即强制终止（one-shot cancel / continuable 保留会话可续聊）；`0` = 仅警告不终止 |
| `disableSubagent` | 布尔 | `true` | 禁原生 `subagent` 工具，委派改走 `~/.dsh/agents/*.md` 注册代理（`use_agent`）；`subagent_fork`/`workflow`/`ralph` 不受影响 |
| `registeredOnly` | 布尔 | `false` | 仅 `use_agent` 可派生（子代理必须由 `~/.dsh/agents/*.md` 注册代理承载）；`subagent`/`subagent_fork`/`workflow`/`ralph` 全部拒绝 |
| `jevAttention` | `'auto'\|'off'` | `auto` | 子代理关注度排名的 jev 层：`auto` 在已配置 key 时用 jev 判断升级常开的启发式排名；`off` 强制纯启发式、不向外发送任何内容（排名本身始终生效） |
| `footerHints` | 7 个布尔 | 全 `true` | footer 快捷键提示分段开关：`send`/`stop`/`quit`/`quitEmpty`/`subagents`/`search`/`history` |
| `cacheHitMode` | `'lastMessage'\|'session'` | `lastMessage` | footer CH 段口径：最新一条消息的命中率（pi-tui 语义）或全会话累计 |
| `iconSet` | `'auto'\|'nerdfont'\|'plain'` | `auto` | 风险字形集；`auto` 按启动时字体探测选 nerdfont/plain |
| `rememberPreset` | 布尔 | `true` | 记住每个工作区（目录）最后一次 `/preset` 的选择，下次在同目录启动直接用它（替代服务端默认）；`false` 恢复始终用服务端默认。记忆存 `$DSH_HOME/workspace-presets.json` |
| `favoriteModels` | string[] | `[]` | 收藏模型（`provider/id` 键），钉在 `/model` 选择器顶部 |
| `hiddenModels` | string[] | `[]` | 隐藏模型（`provider/id` 键），移入 `/model` 的 Hidden 区 |
| `retention.enabled` | 布尔 | `false` | 启动清理器总开关：**默认关闭**；`true` 开启（其余键用默认或显式值），`false` 关闭且优先于数值键；未写时，只要显式配置了任一合法数值键（`config:` 或 env）即视为开启；非法值按关闭处理；下次启动生效 |
| `retention.maxCount` | 数字 | `300` | 启动清理器：最多保留这么多会话日志，`<= 0` 强制关闭清理器；下次启动生效 |
| `retention.maxAgeDays` | 数字 | `90` | 清理超过这么久未活动的日志（真删除整个会话目录，不可恢复，范围是整个 `~/.dsh/sessions`）；下次启动生效 |
| `retention.minIdleHours` | 数字 | `72` | 按条数规则清理时的空闲保护小时数；下次启动生效 |
| `resume.maxAgeDays` | 数字 | `90` | `/resume` 选择器只显示这么新内的会话（显示口径，不删数据）；每次打开选择器生效 |
| `resume.minBytes` | 数字 | `1024` | `/resume` 选择器的最小压缩日志体积（显示口径）；每次打开选择器生效 |
| `askUser.idleMinutes` | 数字 | `5` | ask_user_question 面板：聚焦题目无按键超过这么多分钟即自动应答（推荐项，计划不自动批准）；`<= 0` 关闭该规则；每次打开面板生效 |
| `askUser.absoluteMinutes` | 数字 | `10` | ask_user_question 面板：单题硬上限，有操作也强制自动应答；`<= 0` 关闭该规则；每次打开面板生效 |
| `idleReleaseSec` | 数字 | `600` | 空闲放锁：无输入且无运行中回合持续这么多秒后释放本 TUI 的会话写锁（手机 /resume 等其他端即可接管）；下次发消息/命令自动重取同一会话并补齐期间其他端写入的轮次；`0` 永不放锁；负数/非法值回落默认 |
| `muteModelListing` | 布尔 | `true` | 吞掉 core 周期性写到 raw stderr 的 `model listing from … loaded N model(s)` 成功行（画屏噪音）；整行完全匹配才吞，失败行与一切其他 stderr 输出原样放行；优先级：显式值 > `DSH_TUI_MUTE_MODEL_LISTING` > 默认 |

### DSH_TUI_* 环境变量

| 变量 | 作用 |
|------|------|
| `DSH_TUI_RETENTION_MAX_COUNT` / `_MAX_AGE_DAYS` / `_MIN_IDLE_HOURS` | retention 三键的 env 兜底；显式设置任一合法值即开启清理器（无 `enabled` 的 env 对应项） |
| `DSH_TUI_RESUME_MAX_AGE_DAYS` / `_MIN_BYTES` | resume 两键的 env 兜底 |
| `DSH_TUI_ASK_USER_IDLE_MINUTES` / `_ABSOLUTE_MINUTES` | askUser 两键的 env 兜底 |
| `DSH_TUI_IDLE_RELEASE_SEC` | idleReleaseSec 的 env 兜底 |
| `DSH_TUI_MUTE_MODEL_LISTING` | `muteModelListing` 的 env 逃生阀（默认开）；`0`/`false`/`off` 关闭，其他值开；显式配置值优先 |
| `DSH_TUI_THEME` | `light`/`dark` 或任意已注册主题名硬钉显示配色（优先于偏好设置） |
| `DSH_TUI_TRANSPARENT` | `1` 恢复透明终端背景 |
| `DSH_TUI_MOUSE` | `buttons`（默认）\|`all`\|`off`，鼠标跟踪模式 |
| `DSH_TUI_COPY_ON_SELECT` | `0` 让拖选仅视觉选中、不自动复制（默认开） |
| `DSH_TUI_BTW_CONTEXT_MESSAGES` | `/btw` 侧问快照的最近消息条数 |
| `DSH_TUI_SKIP_HOST_CHECK` | `1` 跳过宿主版本下限检查（测试用） |
| `DSH_TUI_COMPANION_LATEST` | 首次/升级 onboard 时是否把 bundled companions 钉到 registry 的 `dist-tags.latest`（默认开）；`0`/`false`/`off` 关闭，关闭后按 `package.json` 声明范围安装。在 bin 层读取，早于 TUI Config；查询失败/跨 major 自动回退声明范围，不阻塞启动 |

retention/resume/askUser 组的优先级：**显式配置值 > env > 默认**（只看 entry `config:` 段里
实际写下的键，未写的键回落 env，再回落默认）。

## 交互式快速上手（ask_user_question）

新用户说"帮我配置 TUI / 配置 dsh-tui"时，不要甩文档让对方自己读——用 `ask_user_question`
只问三题，然后代写配置：

1. **主题**：`auto`（跟随终端，推荐）／`light`／`dark`／任意已注册主题名。
2. **面板高度**：`'1'`（单行摘要，推荐）／`'5'`／`'7'`／`'10'`／`'all'`（完整内容）。
3. **子代理并发**：`maxAgents` 4（默认）／8／0（不限）。

收集完把问过的键写进 profile patch 的 `dsh-tui` entry `config:` 段（或直接让用户走 `/settings`）——
**只写问过的键**，未问的键留在默认值。
用户要细调时再指向上面的全表：footerHints 分段、cacheHitMode、iconSet、
favoriteModels/hiddenModels、retention/resume/askUser。

### 界面语言（/language）

每种语言一个扁平 JSON：`locales/<id>.json`（内置 `en` 规范模板 + `zh-CN` 中文）。`/language` 通过原生 ask-user 面板提问（与模型提问同一套面板：当前语言排第一并标注，面板超时自动选第一项 = 保持原语言；TUI 与飞书等任一面都可作答，先答先得），`/settings` 浏览器的 `dsh-tui.language` 行是就地选择器；`/language <id>` 仍可直接切换。切换写回 `dsh-tui.language` 并即时生效（下一帧刷新；对话 backlog 重建前保持原语言；/settings 描述文案重启生效）。
新增语言或局部覆盖：把 `<id>.json` 放进 `~/.dsh/locales/`——同名 id 按键合并到内置文件之上（user 覆盖 wins），新 id 直接注册；
文件契约：必有非空 `name`（该语言的显示名），其余每键一个非空字符串，`{param}` 占位符须与 en 同名键一致（测试守卫）。韩（`ko`）/日（`ja`）已内置。

### 自定义主题目录

除了内置的 20 个主题（`themes/`），用户可在 `~/.dsh/themes/`（`$DSH_HOME` 被设置时用
`$DSH_HOME/themes`）放 `.json` 主题文件即自动注册——文件名随意，`name` 字段是主题 id；
与内置同名时用户主题覆盖内置。JSON 契约见 `docs/features/themes.md`（15 个必填字段 +
8 个可省略的推导字段，颜色为 `#rrggbb`）。非法文件会被跳过（warn），不会崩。

## 命令与文件面

| 命令/文件 | 作用 |
|------|------|
| `/theme` | 选配色（列出全部内置与用户主题），写入 `dsh-tui.theme` 并即时生效 |
| `/hotkeys` | 按键重映射浏览器，写 `~/.dsh/keybindings.json`（部分 JSON 映射，实时应用） |
| `/model` | 模型/think 选择器；`f` 收藏、`h` 隐藏即写 `favoriteModels`/`hiddenModels`（收藏行拒绝 `h`，先取消收藏） |
| `/preset` | 切换 agent preset（确认对话框：fork 携带历史 / 全新开始 / 取消；`/preset next` 循环）；默认按工作区记忆上次选择（`rememberPreset`） |
| `/history` | 只读回看会话逐轮历史；`f` 在选中轮 fork 新会话，`/history <id>` 冷读任意存档 |
| `/resume` | 恢复持久会话（受 `resume.*` 显示窗口过滤；`--resume <id>` 启动参数同源） |
| `/agents` | 管理 `~/.dsh/agents/*.md`；`l` 进 limits 面板热调 `maxAgents`/`maxRounds`/`maxRoundsGrace`/`disableSubagent`/`registeredOnly`（`r` 快捷切换 registered-only 栅栏） |
| `/profile-switch` / `/profile-cfg` | 模型配置档，存储于 `$DSH_HOME/model-profiles.json` |
| `~/.dsh/APPEND_SYSTEM.md` | 用户可编辑的主 agent system prompt 追加文件（不作用于子代理） |

## 排障

1. **图标乱码** → `iconSet: 'plain'`（或 `node scripts/install-font.mjs` 安装 Nerd Font 后用 `auto`/`nerdfont`）。
2. **/resume 看不到老会话** → `resume.maxAgeDays`/`minBytes` 只是选择器显示口径，会话没丢；
   放宽这两个键（显式配置值或 env）即可看到。
3. **会话目录（~/.dsh/sessions）膨胀** → 清理器自 3.5.0 起默认关闭，设 `retention.enabled: true`
   开启（或用 `retention.maxCount`/`maxAgeDays`/`minIdleHours` 调参）；注意清理器**真删除**
   整个会话目录、不可恢复，与 resume 的"只隐藏"是两回事。
4. **/model 选择器太长** → 把不用的挑进 `hiddenModels`；常用的钉顶 `favoriteModels`。
5. **footer 提示太多/太少** → `footerHints` 七段各自独立开关。
6. **双 Esc 后还在烧 token** → 双 Esc 现弹"停止一切"确认框（列明正在跑的主 turn 与子代理数），
   Enter 才真停，Esc 维持运行；后台子代理会被逐个取消。单个子代理的停止入口在
   Ctrl+G 查看器里按 `x ×2`。
7. **/preset 每次启动都回到默认** → 检查 `rememberPreset` 是否被设为 `false`；记忆按工作区
   目录各自独立，存于 `$DSH_HOME/workspace-presets.json`，关掉再开不会丢。
