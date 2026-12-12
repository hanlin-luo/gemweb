# gemweb

**Browser-Native CLI、stdio MCP Server 与 Agent Skill — 直接驱动 Gemini Web（Nano Banana 3/2 原生 2K 生图/改图、Lyria 3.5 配乐、对话、多账号 Profile 与配额查询）。**

> A lean, fast, Browser-Native CLI + stdio MCP server + Agent Skill for Gemini Web — native `=s0` 2K image generation & editing (Nano Banana 3 / 2), Lyria 3.5 music generation, chat, isolated multi-account profiles, and instant quota checks.

---

## 为什么选择 Browser-Native / Why Browser-Native?

相比逆向工程 HTTP/WebChannel 重放或自带 300MB 浏览器的自动化方案，`gemweb` 直接通过 `playwright-core` 的 `connectOverCDP` 连接本机已安装的 Chrome / Edge / Brave / Chromium（不带 `--enable-automation` 标志），并通过后台常驻守护进程（默认空闲 180s 自动退出）复用会话：

- **零额外浏览器下载 / Zero browser bloat**：复用本机已有 Chromium 系浏览器，无需下载 300MB+ 独立内核。
- **无需逆向 BotGuard / No fragile protocol replay**：绕开频繁失效的 cookie/token 抓包与反爬签名逆向，直接复用真实登录态。
- **原生 2K 无损出图 / Native `=s0` 2K download**：在页面同源登录态内改写 `googleusercontent.com` 资源为 `=s0` 并 `fetch` 拉取原图，支持 PNG / JPEG / WebP 转换。
- **下载隔离 / Isolated downloads**：音乐与媒体通过独立临时目录落地，绝不污染用户 `~/Downloads`。
- **双语抗漂移 / `?hl=en` & selector resilience**：统一加载 `https://gemini.google.com/app?hl=en` 搭配多语种选择器兜底，降低 UI 更新导致的脚本失效。

---

## 快速开始（3 步）/ 3-Step Quick Start

前置要求 / Prerequisites: **Node.js >= 20**、本机已安装 Google Chrome / Brave / Microsoft Edge / Chromium（可选 `ffmpeg` / `ffprobe` 用于音乐响度检测与 WAV 转码）。

### 1. 构建与安装 / Build & Link

```bash
npm install && npm run build

# 方式 A：全局链接 `gemweb` 命令 / Option A: global link
npm link

# 方式 B：直接运行 / Option B: run directly without linking
node dist/bin.js --version
# 或 / or: npx gemweb --version
```

### 2. 登录 Google 账号 / Sign In

```bash
# 默认账号（default）/ Default profile
gemweb login

# 多账号隔离（例如 work）/ Additional isolated profile
gemweb login -p work
```

每个 Profile 拥有完全独立的浏览器数据目录 `~/.gemweb/profiles/<name>/chrome`（可通过 `GEMWEB_HOME` 自定义根目录）。登录时会打开可见浏览器窗口，完成 Google 登录并进入 Gemini 首页后自动保存会话并退出。

### 3. 生图、配乐、查配额、对话 / Generate, Check Quotas & Chat

```bash
# 1) 生成原生 2K 图片（默认 nb3 + high thinking + =s0 全尺寸 PNG）
gemweb image "isometric studio desk with warm morning sunlight, editorial photography" -a 16:9 -o desk.png

# 2) 生成 Lyria 3.5 纯音乐 BGM（默认 neon + high + standard + instrumental）
gemweb music "warm lo-fi Rhodes and upright bass, 88 BPM, cozy study ambience" -g Lo-fi -o bgm.mp3

# 3) 查看所有账号实时配额与重置时间
gemweb limits --all

# 4) 发送对话（可附带文件或续聊 cid）
gemweb chat "Summarize the key trade-offs of CDP vs HTTP replay in 3 bullets"
```

---

## 全局参数与环境变量 / Global Flags & Environment

所有命令均支持以下全局参数：

| Flag | 说明 / Description |
| --- | --- |
| `-p, --profile <name>` | 指定使用的 Profile 名称（优先级高于 `GEMWEB_PROFILE` 和默认配置） |
| `--json` | 输出机器可读 JSON（错误信息同步以 JSON 格式写往 `stderr`） |
| `--headed` | 以可见窗口模式启动 Chrome（便于排查 UI 或验证状态） |
| `--no-daemon` | 禁用后台常驻浏览器守护进程，本次调用结束后立即关闭浏览器 |
| `--browser <path-or-name>` | 指定 Chrome/Edge/Brave/Chromium 可执行文件路径或名称（如 `chrome`、`brave`、`edge`） |
| `--verbose` | 输出详细诊断日志到 `stderr` |
| `-v, --version` | 输出版本号 |

环境变量 / Environment variables:

- `GEMWEB_HOME`：数据根目录，默认 `~/.gemweb`
- `GEMWEB_PROFILE`：默认 Profile 名称（低于 `-p`）
- `GEMWEB_BROWSER`：首选浏览器路径或名称（低于 `--browser`，高于 `config.json`）

---

## 完整 CLI 参考 / Complete CLI Reference

### 认证与多账号管理 / Auth & Profiles

```bash
gemweb login [--timeout <sec>]                  # 打开可见 Chrome 登录（默认超时 300s）
gemweb profiles list                            # 列出所有 Profile 与会话状态
gemweb profiles create <name>                   # 创建空 Profile
gemweb profiles use <name>                      # 切换默认激活 Profile
gemweb profiles delete <name>                   # 删除 Profile 及本地浏览器数据（需先停止该 Profile daemon）
gemweb status [--all] [--offline]               # 检查登录态（--offline 不启动浏览器，仅读本地元数据）
gemweb limits [--all]                           # 查询各功能剩余配额与重置倒计时
```

`gemweb limits` 覆盖的 Gemini Web 配额项（Feature ID）：
`[3]` Deep Think、`[4]` Dynamic View、`[5]` Video (Gemini Omni)、`[7]` Images、`[8]` Deep Research、`[9]` Pro Prompts、`[11]` Audio Overviews、`[14]` Slides、`[15]` Thinking Prompts、`[16]` Agent Requests、`[17]` Music (Lyria 3.5)、`[19]` Nano Banana Pro / 3、`[21]` Nano Banana 2。

---

### `gemweb image <prompt>` — 生图与改图 / Image Generation & Editing

默认配置 / Defaults：`model=nb3`、`thinking=high`、`format=png`（若 `--out` 带 `.jpg`/`.jpeg`/`.webp` 后缀则自动推断）、自动下载 `=s0` 原生 2K 全分辨率图、超时 `240s`。

| Flag | 默认值 / Default | 说明 / Description |
| --- | --- | --- |
| `-m, --model <model>` | `nb3` | `nb3`, `neon`, `pro`, `flash`, `nb2`, `fast`, `hydrogen`, `auto`（支持别名如 `nano-banana-3`, `nano-banana-2`, `gemini-4-neon`） |
| `-t, --thinking <level>` | 按模型 (`high`/`low`) | `low`, `medium`, `high`（`nb3`/`neon`/`pro` 默认 `high`；`flash`/`nb2`/`fast`/`hydrogen`/`auto` 默认 `low`） |
| `-a, --aspect <ratio>` | 无（由模型决定） | `1:1`, `3:4`, `4:3`, `9:16`, `16:9`（别名：`square`, `portrait`/`vertical`, `landscape`/`horizontal`/`wide`） |
| `-f, --format <format>` | `png`（或按 `--out` 推断） | `png`, `jpeg`（可写 `jpg`）, `webp` |
| `-r, --ref <path...>` | — | 一张或多张本地参考图路径（用于改图、风格迁移或图生图） |
| `-o, --out <path>` | — | 显式输出文件路径；若返回多图自动编号为 `<stem>_1.<ext>`, `<stem>_2.<ext>` |
| `--out-dir <dir>` | `.` | 未传 `--out` 时的输出目录（生成 `gemweb-<timestamp>.<ext>`） |
| `--overwrite` | `false` | 允许覆盖已存在的目标文件 |
| `--timeout <sec>` | `240` | 生成超时秒数 |
| `--dry-run` | `false` | 仅校验参数并打印计划路径，不启动浏览器 |

示例 / Examples:

```bash
# 生成 16:9 高清图
gemweb image "minimalist matte black coffee dripper on travertine stone, studio lighting" \
  -a 16:9 -o hero.png --overwrite

# 参考图改图（换背景并导出 WebP）
gemweb image "keep the bottle unchanged, place it on wet slate rock in misty pine forest" \
  -r ./bottle.png -f webp -o bottle-forest.webp

# 使用 Nano Banana 2 快速出图，JSON 输出供脚本消费
gemweb image "flat vector icon of a brass compass" -m nb2 -t low -a 1:1 -o compass.png --json
```

---

### `gemweb music [prompt]` — 配乐与歌曲 / Lyria 3.5 Music Generation

默认配置 / Defaults：`model=neon`、`thinking=high`、`length=standard`、`vocals=instrumental`、超时 `600s`（`low`/`medium` thinking 时 `300s`）。必须提供 `<prompt>` 或 `-T, --template` 之一，且必须通过 `-o, --out` 指定 `.mp3` 或 `.mp4` 路径。若本机安装了 `ffprobe`/`ffmpeg`，将自动校验音频时长、计算 EBU R128 响度（LUFS / LRA / True Peak）并支持 `--wav` 转码。

| Flag | 默认值 / Default | 说明 / Description |
| --- | --- | --- |
| `-o, --out <path>` | **必填 / Required** | 输出文件路径，必须以 `.mp3` 或 `.mp4` 结尾 |
| `--wav <path>` | — | 可选导出 48kHz / 16-bit 立体声 WAV（需本机安装 `ffmpeg`） |
| `-L, --length <length>` | `standard` | 曲目时长：`short` 或 `standard` |
| `-V, --vocals <vocals>` | `instrumental` | 人声模式：`instrumental`（纯音乐）、`vocals`（带人声）、`custom`（按提示词） |
| `-g, --genre <genre>` | — | 风格：`custom`, `Pop`, `Hip-hop & rap`, `Rock`, `K-pop`, `Latin`, `Electronic`, `R&B`, `Country`, `Afrobeats`, `Reggae`, `Jazz & blues`, `Classical`, `Folk`, `Lo-fi`, `Acoustic`, `Cinematic`, `Ambient`（支持 `lofi`, `jazz`, `rnb`, `hip-hop` 等别名） |
| `-T, --template <name>` | — | Lyria 内置模板（如 `Background music`, `Intro music`, `Soundscape`, `Montage`, `Brand jingle`, `Ringtone`, `Streaming` 等共 24 种） |
| `-m, --model <model>` | `neon` | `neon`, `pro`, `argon`, `flash`, `hydrogen`, `thinking`, `lite`, `auto` |
| `-t, --thinking <level>` | `high` | `low`, `medium`, `high` |
| `--overwrite` | `false` | 允许覆盖已存在的目标文件（含 `--wav`） |
| `--timeout <sec>` | `600` (`high`) / `300` | 生成超时秒数 |
| `--dry-run` | `false` | 仅校验参数并展示计划输出，不启动浏览器 |

示例 / Examples:

```bash
# 生成标准长度纯音乐并同步输出 48kHz WAV 工程母带
gemweb music "gentle felt piano and warm analog synth pad, 92 BPM, documentary storytelling bed" \
  -g Ambient -L standard -V instrumental -o bed.mp3 --wav bed_48k.wav

# 使用模板生成短片头曲（导出 MP4）
gemweb music -T "Intro music" "crisp plucked acoustic guitar and soft percussion, upbeat tech podcast" \
  -L short -V instrumental -o intro.mp4
```

---

### `gemweb chat <prompt>` — 对话 / Gemini Web Chat

默认配置 / Defaults：`model=neon`、`thinking` 跟随模型默认值（`neon`/`pro`/`argon`/`thinking` 为 `high`，其余为 `low`）、超时 `180s`。

| Flag | 默认值 / Default | 说明 / Description |
| --- | --- | --- |
| `-m, --model <model>` | `neon` | `neon`, `pro`, `argon`, `flash`, `fast`, `hydrogen`, `thinking`, `lite`, `auto` |
| `-t, --thinking <level>` | 按模型 | `low`, `medium`, `high` |
| `-f, --file <path...>` | — | 附带一个或多个本地文件 |
| `-c, --cid <cid>` | — | 传入历史会话 ID 以继续多轮对话 |
| `--timeout <sec>` | `180` | 响应超时秒数 |
| `--dry-run` | `false` | 仅校验参数，不启动浏览器 |

```bash
gemweb chat "Extract all action items from this screenshot" -f ./whiteboard.png --json
gemweb chat "Turn item 2 into a checklist" -c "<cid-from-previous-turn>"
```

---

### MCP、Skill、诊断与守护进程 / MCP, Skill, Doctor & Browser Daemon

```bash
gemweb mcp                                      # 启动 stdio MCP Server
gemweb skill show                               # 打印内置 skill/SKILL.md
gemweb skill install [--target agents|claude|codex|cursor|path] [--dir <path>]
gemweb doctor [--deep]                          # 诊断 Node/Chrome/ffmpeg/Profile/daemon（--deep 含在线鉴权校验）
gemweb browser status [--all]                   # 查看后台 Chrome daemon 状态
gemweb browser stop [--all]                     # 停止后台 Chrome daemon
```

---

## MCP 集成 / MCP Integration (stdio)

`gemweb mcp` 提供标准 stdio MCP 服务，可直接接入 Claude Code、Cursor、Codex 或 Antigravity。

### 配置示例 / Client Configuration

若已全局安装 / `npm link`：

```json
{
  "mcpServers": {
    "gemweb": {
      "command": "gemweb",
      "args": ["mcp"]
    }
  }
}
```

或直接指向本地构建产物（无需全局安装）：

```json
{
  "mcpServers": {
    "gemweb": {
      "command": "node",
      "args": ["/abs/path/to/gemweb/dist/bin.js", "mcp"]
    }
  }
}
```

- **Claude Code**：`claude mcp add gemweb -- gemweb mcp`（或在 `~/.claude.json` / `.mcp.json` 中写入上述 `mcpServers` 配置）。
- **Cursor**：在 `~/.cursor/mcp.json` 或项目 `.cursor/mcp.json` 中加入上述配置。
- **Codex**：在 `~/.codex/config.toml` 中添加 `[mcp_servers.gemweb]`（`command = "gemweb"`, `args = ["mcp"]`）。
- **Antigravity**：在 MCP server 配置中注册 `command: "gemweb"`, `args: ["mcp"]`。

### 暴露的 5 个 MCP 工具 / Exposed MCP Tools

| Tool | 用途 / Purpose | 主要参数 / Key Parameters |
| --- | --- | --- |
| `gemweb_image` | 生成或编辑原生 2K 图片并落盘 | `prompt` (必填), `out`, `outDir` (默认系统临时目录), `model`, `thinking`, `aspect`, `format`, `ref[]`, `overwrite`, `profile`, `timeoutSec` |
| `gemweb_music` | 生成 Lyria 3.5 音轨并落盘（可选 WAV） | `out` (必填 `.mp3`/`.mp4`), `prompt`, `template`, `wav`, `length`, `vocals`, `genre`, `model`, `thinking`, `overwrite`, `profile`, `timeoutSec` |
| `gemweb_chat` | 发送单轮/多轮对话（支持附件与 `cid`） | `prompt` (必填), `model`, `thinking`, `files[]`, `cid`, `profile`, `timeoutSec` |
| `gemweb_limits` | 查询单账号或全部账号配额与重置时间 | `profile`, `all` |
| `gemweb_profiles` | 列出账号、查状态或切换默认 Profile | `action` (`"list"` \| `"status"` \| `"use"`), `profile`, `offline` |

---

## Agent Skill 安装 / Installing the Agent Skill

将内置的 [`skill/SKILL.md`](skill/SKILL.md) 一键安装到常用 Agent 框架：

```bash
# 默认安装到 ~/.agents/skills/gemweb/SKILL.md
gemweb skill install

# 指定目标框架 / Target specific harness
gemweb skill install --target claude   # -> ~/.claude/skills/gemweb/SKILL.md
gemweb skill install --target codex    # -> ~/.codex/skills/gemweb/SKILL.md
gemweb skill install --target cursor   # -> ~/.cursor/skills/gemweb/SKILL.md

# 安装到自定义目录或指定 .md 文件路径
gemweb skill install --target path --dir /path/to/skills
```

---

## 退出码说明 / Exit Codes

与 [`src/errors.ts`](src/errors.ts) 完全一致，便于脚本与 Agent 精确处理失败分支：

| Exit Code | Error Code | 含义 / Meaning | 建议处理 / Recovery |
| --- | --- | --- | --- |
| `0` | — | 成功 / Success | — |
| `1` | `UNKNOWN_ERROR` / `GEMWEB_ERROR` | 未分类错误 / General error | 加 `--verbose` 查看诊断日志 |
| `2` | `AUTH_REQUIRED` | 未登录或会话失效 / Sign-in required | 运行 `gemweb login`（或 `-p <profile>`） |
| `3` | `QUOTA_EXCEEDED` | 当前账号该功能配额已耗尽 / Quota exhausted | 运行 `gemweb limits --all`，用 `-p <profile>` 切换有余量的账号 |
| `4` | `MODEL_REFUSAL` | 模型拒答或未返回媒体 / Model refusal | 重试一次、简化/改写提示词，或切换模型/账号 |
| `5` | `VALIDATION_ERROR` | 参数不合法、文件缺失或目标文件已存在 / Validation failed | 检查命令行参数、后缀名或添加 `--overwrite` |
| `6` | `BROWSER_ERROR` | 未检测到浏览器、锁超时、守护进程或下载/探针异常 / Browser or media error | 运行 `gemweb doctor` 或 `gemweb browser stop --all` |
| `7` | `TIMEOUT` | 生成或登录超时 / Timeout | 增大 `--timeout`，或改用 `--thinking low` / 更快的模型 |

---

## 常见问题与声明 / Troubleshooting & Disclaimer

### 常见问题 / Troubleshooting

1. **找不到浏览器 / Browser not detected**
   运行 `gemweb doctor` 检查自动探测结果。可显式指定 `--browser /path/to/chrome`、设置环境变量 `GEMWEB_BROWSER`，或在 `~/.gemweb/config.json` 写入 `"browser"` 字段。
2. **登录态有效但生成失败或功能不可用 / Signed in, but features unavailable**
   - 确认该 Google 账号已开启 **Gemini Apps Activity（Gemini 网页活动记录）**，且已完成首次引导弹窗。
   - **Lyria 3.5 音乐生成**需要年满 18 岁且所在区域支持该功能的 Google 账号。
   - 若遇到页面卡住或人机校验，先加上 `--headed --no-daemon` 可视化执行一次观察页面提示。
3. **配额用尽与多账号切换 / Quota exhaustion & multi-account rotation**
   先执行 `gemweb limits --all` 查看哪个账号的 `[19] Nano Banana Pro / 3`、`[21] Nano Banana 2` 或 `[17] Music (Lyria 3.5)` 仍有剩余额度，然后通过 `-p <name>` 单次指定或 `gemweb profiles use <name>` 切换默认账号。
4. **音乐探针或 `--wav` 不可用 / Missing `ffmpeg` / `ffprobe`**
   `gemweb music` 本身不强依赖 `ffmpeg`，但需要它来提供 `ffprobe` 时长校验、EBU R128 响度报告及 `--wav` 转码（macOS 可执行 `brew install ffmpeg`，Ubuntu/Debian 可执行 `apt install ffmpeg`）。
5. **删除 Profile 报错提示 daemon 正在运行**
   先执行 `gemweb browser stop -p <name>`，再执行 `gemweb profiles delete <name>`。

### 声明与合规提示 / SynthID & Terms Notice

- **SynthID 水印**：Gemini Web 生成的图片与 Lyria 3.5 音乐均由 Google 嵌入不可见的 **SynthID** 数字水印；对外分发、商用或二创前请核对当前适用条款与必要的 AI 生成标注义务。
- **服务条款**：`gemweb` 仅自动化操作你本机浏览器中由你自行登录的 Gemini Web 会话。请合理控制请求频率并遵守 [Google Terms of Service](https://policies.google.com/terms) 与 [Generative AI Prohibited Use Policy](https://policies.google.com/terms/generative-ai/use-policy)。本工具为独立开源项目，与 Google 无隶属或官方合作关系。
