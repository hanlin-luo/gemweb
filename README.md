# gemweb

**用本机 Chrome 登录态驱动 Gemini Web：原生 2K 生图/改图（Nano Banana 3/2）、Lyria 3.5 配乐、对话、多账号配额查询，内置 stdio MCP Server 与 Agent Skill。**

> Browser-native CLI, stdio MCP server, and Agent Skill for Gemini Web (native `=s0` 2K images, Lyria 3.5 music, chat, isolated profiles & quotas).

GitHub: <https://github.com/hanlin-luo/gemweb>

---

## 给 AI Agent 的一键配置 Prompt / One-Paste Prompt for Agents

直接把下面整段发给 **Claude Code / Cursor / Codex / Antigravity**，Agent 会自动完成安装、MCP 接入、Skill 安装并提示你登录 Google 账号。

**中文 Prompt：**

```text
请帮我安装并配置 gemweb（https://github.com/hanlin-luo/gemweb），接通 Gemini 网页版的原生 2K 生图、Lyria 3.5 配乐、对话与配额查询。
1. 检查本机 Node.js（需要 >= 20）和 Chrome/Brave/Edge。
2. 运行 `npm install -g https://github.com/hanlin-luo/gemweb/archive/refs/heads/main.tar.gz`（备选：`git clone https://github.com/hanlin-luo/gemweb.git && cd gemweb && npm install --omit=dev && npm link`）。
3. 运行 `gemweb doctor` 确认浏览器探测正常，再运行 `gemweb setup add all` 自动接入客户端 MCP 与 SKILL.md（并用 `gemweb setup list` 核对）。
4. 告诉我运行 `gemweb login` 在弹出的浏览器窗口里完成 Google 登录。
5. 我确认已登录后，运行 `gemweb status` 和 `gemweb limits` 验证就绪。
仅用于个人按需低频辅助，不要创建定时轮询或并发批跑脚本。
```

**English Prompt:**

```text
Please install and configure gemweb (https://github.com/hanlin-luo/gemweb) for my local AI client.
1. Check Node.js (>= 20) and Chrome/Brave/Edge.
2. Run `npm install -g https://github.com/hanlin-luo/gemweb/archive/refs/heads/main.tar.gz` (fallback: `git clone https://github.com/hanlin-luo/gemweb.git && cd gemweb && npm install --omit=dev && npm link`).
3. Run `gemweb doctor`, then `gemweb setup add all` to register the MCP server and bundled SKILL.md (`gemweb setup list` to verify).
4. Ask me to run `gemweb login` and sign in to Google in the opened Chrome window.
5. Once I confirm sign-in, verify with `gemweb status` and `gemweb limits`.
Keep usage strictly personal and low-frequency on demand — no cron loops or batch scraping.
```

---

## 3 步手动上手 / 3-Step Manual Setup

前置条件：本机已安装 **Node.js >= 20** 与 Chrome / Brave / Edge（可选安装 `ffmpeg` / `ffprobe` 用于音乐响度检验与 `--wav` 导出）。

```bash
# 1. 直接从 GitHub 安装（备选：git clone https://github.com/hanlin-luo/gemweb.git && cd gemweb && npm install --omit=dev && npm link）
npm install -g https://github.com/hanlin-luo/gemweb/archive/refs/heads/main.tar.gz

# 2. 一键接入已安装的 AI 客户端 MCP 与 Skill
#    支持: claude, cursor, codex, antigravity, claude-desktop, windsurf（可用 setup list / setup remove 管理）
gemweb setup add all

# 3. 打开 Chrome 完成 Google 登录（多账号可用 -p work 隔离）
gemweb login
```

---

## 常用命令 / Common Commands

```bash
# 原生 2K 生图与参考图改图（默认 nb3 + high + =s0 无损导出）
gemweb image "isometric studio desk with warm morning sunlight" -a 16:9 -o desk.png
gemweb image "place this cup on wet slate rock at twilight" -r desk.png -o desk-edit.jpg

# Lyria 3.5 配乐（支持 --wav 一键导出 48kHz 立体声 WAV；下载隔离不进 ~/Downloads）
gemweb music "soft felt piano and wooden percussion, 80 BPM" -g Ambient -L short -V instrumental -o bgm.mp3 --wav bgm_48k.wav

# 对话与多轮续聊 / 查配额 / 账号与守护进程状态
gemweb chat "Summarize key points from this image" -f desk.png --json
gemweb limits --all
gemweb profiles list
gemweb doctor --deep
gemweb browser stop --all
```

更多子命令参数、MCP 工具说明与退出码请运行 `gemweb <command> --help` 或查看 [skill/SKILL.md](skill/SKILL.md)。

---

## 使用注意 / Responsible Use & Notice

- **适度、按需使用**：`gemweb` 复用本机浏览器中的个人消费级 Google 网页会话。**严禁高并发批跑、24/7 定时脚本轮询、密集轮切账号刷 `limits --all` 或包装为对外公共 API**，过度自动化容易触发风控、限流或封号。
- **账号与环境建议**：尽量避免用绑定重要资产的唯一主力 Google 账号跑频繁任务；确认账号已开启 Gemini Apps Activity。
- **遇到校验即停**：若出现人机校验（CAPTCHA）或异常拒答，立刻停止脚本，改用 `gemweb <cmd> ... --headed --no-daemon` 可视化人工确认。
- **水印与条款**：Gemini Web 生成的图片与 Lyria 3.5 音频均内嵌 Google **SynthID** 数字水印；对外发布或商用请遵守 Google 服务条款与 AI 生成政策。
