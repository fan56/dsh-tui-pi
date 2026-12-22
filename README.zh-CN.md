<div align="center">
  <img src="icon.svg" width="72" height="72" alt="dsh-tui-pi 图标">
  <h1 align="center">@aiwayds/dsh-tui-pi</h1>
  <p><strong>面向 DeepSeek Harness（dsh）的功能齐全的 pi 风格终端 UI。</strong><br>实时观看每个 subagent 的 transcript，任意轮分叉历史，preset、模型、主题的切换全都不用离开键盘。</p>
  <p>
    <a href="https://www.npmjs.com/package/@aiwayds/dsh-tui-pi"><img src="https://img.shields.io/npm/v/@aiwayds/dsh-tui-pi" alt="npm version"></a>
    <a href="https://github.com/fan56/dsh-tui-pi/actions/workflows/ci.yml"><img src="https://github.com/fan56/dsh-tui-pi/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
    <a href="https://github.com/fan56/dsh-tui-pi/blob/main/package.json"><img src="https://img.shields.io/badge/license-Apache--2.0-2f6f4f" alt="License: Apache-2.0"></a>
    <a href="https://github.com/fan56/dsh-tui-pi/stargazers"><img src="https://img.shields.io/github/stars/fan56/dsh-tui-pi" alt="GitHub stars"></a>
  </p>
  <p><a href="README.md">English</a> | 简体中文</p>
</div>

<div align="center">
  <h3>觉得有用？<a href="https://github.com/fan56/dsh-tui-pi/stargazers">去 GitHub 点个 Star</a>，<br>再到<a href="https://xhslink.cn/o/Qf1iWPJZiM">小红书</a>关注作者。</h3>
</div>

## 功能亮点

- **Subagent 实时操控。** 每个运行中的子代理一行状态：边跑边看它的 transcript 和解码速度（tok/s），就地 steer，按两次 `x` 单独停掉它——`Esc` `Esc` 停止整个运行。
- **回头看得见的历史。** `/history` 以双栏视图回看已完成的轮次；任意 prompt 一键取回编辑器，或从某一轮分叉出新会话。
- **确认式 preset 切换。** `/preset` 先确认再切换，并在新 preset 上开启新会话——当前会话仍然可以恢复。
- **两层搜索，一次按键之隔。** `Ctrl+Shift+F` 搜本会话 transcript；`/search` 跨全部已存会话做全文搜索，每个命中带最佳匹配摘要。
- **20 套主题热切换。** 内置 10 亮 + 10 暗共 20 套配色，自动发现 `~/.dsh/themes/` 下的用户主题，`auto` 跟随终端。
- **提问就在原地答。** 模型可以暂停并向你提结构化问题，直接在 TUI 里作答；内置的 ask-router 会把问题扇出到飞书，第一个答案获胜。
- **transcript 保持干净。** 推理与工具活动停靠进侧面板，LaTeX 回复渲染成 Unicode 数学，DCP 零 LLM 调用把上下文保持在窗口内。
- **自带一套工具箱。** 十个 companion 插件随包而来——orchestrator、MCP adapter、LLM stats & proxy、model sync、web search 等——在 TUI 里用 `/plugins` 开关。
- **说你的语言。** 界面支持 English、简体中文、日本語、한국어，任意 surface 用 `/language` 切换。

## 演示

<video src="https://github.com/user-attachments/assets/67a7c6ca-ff42-4005-b543-437ba61771bb" controls muted loop playsinline></video>

[观看演示视频](https://github.com/user-attachments/assets/67a7c6ca-ff42-4005-b543-437ba61771bb)

*一次真实 session 的实况录制（MP4，1.5× 速度）——todos、运行中的 subagents、think/tool 面板和 powerline footer 的实际效果。*

## 安装

```bash
npm i -g @aiwayds/dsh-tui-pi
```

然后启动（两个名字是同一个可执行文件）：

```bash
dsh-tui-pi    # 短格式：dst
```

- **需要 Node 24.22.3+（24.x）或 26.13.1+（26.x）。**
- **首次启动自动装机**——缺 dsh 宿主和 pnpm 时经 npm 安装，并创建带本插件与自带 companion 的 `tui` profile，每步打一行进度。宿主下载较大，首启可能耗时数分钟；首次没装完的部分，下次启动自动补齐。
- **宿主下限 `0.2.2-rc.1`**——本插件只跟随 dsh RC/stable 线（不支持 alpha 线）。更旧的宿主会自动升级；低于下限时启动守卫打一行 warning 并干净退出（`DSH_TUI_SKIP_HOST_CHECK=1` 可跳过检查）。
- **卸载**——`dsh plugin --profile <name> remove @aiwayds/dsh-tui-pi`；宿主自动清理 profile，用户数据刻意留在磁盘上。再用 `npm -g rm @aiwayds/dsh-tui-pi` 移除全局启动器。

## 上手第一步

运行 `dsh-tui-pi`，然后试试：

| 输入这个 | 会发生什么 |
|---|---|
| `/language` | 切换界面语言——English、简体中文、日本語、한국어 |
| `/theme` | 从 20 套内置配色里挑一套，或 `auto` 跟随终端 |
| `/model` | 打开 model / think 选择器（同 `Ctrl+L`） |
| `/history` | 回看已完成轮次；取回 prompt 或从某轮分叉 |
| `/settings` | 就地浏览修改所有设置 |

先记住这几个键：<kbd>Esc</kbd> <kbd>Esc</kbd> 停止一切 · <kbd>Ctrl+G</kbd> 打开 subagent 面板 · <kbd>Ctrl+Shift+F</kbd> 搜本会话 transcript。所有按键都可在 `~/.dsh/keybindings.json`（实时生效）或用 `/hotkeys` 交互式重映射。

## 会话自动清理

自 3.5.0 起，会话自动清理**默认关闭**。开启后，它会删除 `~/.dsh/sessions` 下超过 `maxAgeDays` 天未动、或排在最新 `maxCount` 个会话之外的整个会话目录。删除是物理删除、不可恢复，范围是整个 `~/.dsh/sessions` 目录——所有 profile 的会话都会受影响，不只是你当前启动的这个 profile。

在 profile 的 `cordis.patch.yml`（`~/.dsh/profiles/<name>/cordis.patch.yml`）里改 `dsh-tui` entry，或在 TUI 里用 `/settings` 修改。

开启：

```yaml
- id: dsh-tui
  config:
    retention:
      enabled: true
```

调参（不写 `enabled` 时，显式设置任一数值键同样会开启清理）：

```yaml
- id: dsh-tui
  config:
    retention:
      enabled: true
      maxCount: 300
      maxAgeDays: 90
      minIdleHours: 72
```

关闭（`enabled: false` 优先于其他键；`maxCount: 0` 也能强制关闭）：

```yaml
- id: dsh-tui
  config:
    retention:
      enabled: false
```

| 键 | 默认值 | 作用 |
|---|---|---|
| `retention.enabled` | `false` | 总开关；`true` 开启清理，`false` 关闭 |
| `retention.maxCount` | `300` | 最多保留这么多个会话（`<= 0` 关闭清理） |
| `retention.maxAgeDays` | `90` | 删除超过这么多天未活动的会话 |
| `retention.minIdleHours` | `72` | 条数规则只清理空闲至少这么多小时的会话 |

三个数值键有对应的环境变量：`DSH_TUI_RETENTION_MAX_COUNT`、`DSH_TUI_RETENTION_MAX_AGE_DAYS`、`DSH_TUI_RETENTION_MIN_IDLE_HOURS`（显式配置优先于 env）。显式设置任一合法值同样会开启清理；`enabled` 没有环境变量。

## Companion plugins 伴生插件

<details>
<summary>十个插件随包自带——点开查看</summary>

激活以 profile 的 `bundles` 列表为准——把要用的逐个列进去即可。

- [@aiwayds/dsh-ask-router](https://www.npmjs.com/package/@aiwayds/dsh-ask-router) —— 把每个 `ask_user_question` 扇出到所有应答面（TUI 面板、飞书卡片），第一个答案获胜。
- [@aiwayds/dsh-dcp](https://github.com/fan56/dsh-dcp) —— 确定性零 LLM 压缩后端。
- [@aiwayds/dsh-llm-proxy](https://github.com/fan56/dsh-llm-proxy) —— SYSTEM 代理 + 按 host 的 LLM 出站分流。
- [@aiwayds/dsh-llm-stats](https://github.com/fan56/dsh-llm-stats) —— `/llm-stats` 用量台账。
- [@aiwayds/dsh-mcp-adapter](https://github.com/fan56/dsh-mcp-adapter) —— 把 MCP 工具 schema 折出每个请求，并提供 `/mcp` 命令。
- [@aiwayds/dsh-model-sync](https://github.com/fan56/dsh-model-sync) —— pi.dev 模型目录同步进 provider 路由。
- [@aiwayds/dsh-orchestrator](https://www.npmjs.com/package/@aiwayds/dsh-orchestrator) —— Planner → Executor → Review 多模型协同编排（`/orchestrator`）；可选决策层默认关闭。
- [@aiwayds/dsh-profile-switch](https://github.com/fan56/dsh-profile-switch) —— 用 `/profile-switch` 和 `/profile-cfg` 切换、配置命名模型档案。
- [@aiwayds/dsh-subagent-registry](https://github.com/fan56/dsh-subagent-registry) —— 把 `~/.dsh/agents/*.md` 注册成 `use_agent` 子代理。
- [@aiwayds/dsh-web-search-anysearch](https://github.com/fan56/dsh-web-search-anysearch) —— AnySearch web 搜索 provider。

另外值得安装：[@aiwayds/dsh-topics-memory](https://github.com/fan56/dsh-topics-memory)（推荐）与 [@aiwayds/dsh-feishu](https://github.com/fan56/dsh-feishu)（可选——用手机驱动同一个 session）。

</details>

## 更多细节

- [docs/features/](docs/features/) —— 每个功能一篇独立文档，附演示视频。
- [skills/dsh-tui-pi-config/SKILL.md](skills/dsh-tui-pi-config/SKILL.md) —— 完整配置键表与全部 `DSH_TUI_*` 环境变量（也可以直接让 agent「帮我配置 TUI」）。
- [ARCHITECTURE.md](ARCHITECTURE.md) —— 进程模型、分层、数据流。
- [CHANGELOG.md](CHANGELOG.md) —— 发布历史。

---

<div align="center">
  <p><strong>如果这个 TUI 让你的 dsh 日子更好过</strong></p>
  <p><a href="https://github.com/fan56/dsh-tui-pi/stargazers">去 GitHub 点个 Star</a> · <a href="https://xhslink.cn/o/Qf1iWPJZiM">到小红书关注作者</a></p>
  <p><sub>Apache-2.0 License · <a href="https://github.com/fan56/dsh-tui-pi">fan56/dsh-tui-pi</a></sub></p>
</div>
