<div align="center">

[English](README.md) | **中文**

# CUA-RSI

### 会自我进化的 Computer Use Agent

**云上拜师一次，本机免费回放。每个桌面任务都会沉淀为版本化、自测通过的技能——你的 Agent 越用越便宜。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)](package.json)
[![MCP](https://img.shields.io/badge/MCP-stdio-6b5cff?logo=anthropic&logoColor=white)](https://modelcontextprotocol.io)
[![Backbone](https://img.shields.io/badge/RSI%20%E5%A4%A7%E8%84%91-RWKV--0.1B%20JEV-ff6b6b)](https://github.com/cgisky1980/rwkv-rsv)
[![Works with](https://img.shields.io/badge/%E6%94%AF%E6%8C%81-Claude%20%7C%20Cursor%20%7C%20Cline%20%7C%20%E4%BB%BB%E6%84%8F%20MCP%20Agent-black)](#快速开始)

</div>

---

**CUA-RSI = Computer Use Agent（电脑操作代理）+ Recursive Self-Improvement（递归自我进化）。**

当下最火的 **CUA** 浪潮——Anthropic **Claude Computer Use**、OpenAI **CUA / Operator**、Google **Gemini Computer Use**、字节 **UI-TARS**、**trycua/cua**、**Bytebot**——教会了 AI「看屏幕」：截图 → 思考 → 点击 → 截图 → 思考 → 点击，每一步、每一次都在为前沿视觉大模型付费。

**CUA-RSI** 补上了缺失的另一半：**递归自我进化**。强远端模型只探索一次，写出参数化窗口脚本、自测通过，然后保存为版本化技能。从此任意 Agent——甚至 **RWKV-0.1B JEV** 本地小大脑——都能**本地、确定性地回放**这个技能，**零远端 LLM 调用**。每次回放又反过来贡献统计与遥测，让技能持续进化而不是蒸发。

> **Cua 教会 AI 看屏幕，CUA-RSI 教会它肌肉记忆。**

---

## 为什么是 CUA-RSI

| | 截图循环式 CUA | CUA-RSI |
|---|---|---|
| 重复任务成本 | 每一步都调前沿视觉模型，永远如此 | **0 次 LLM 调用**——确定性技能回放 |
| 单步延迟 | 5–15 秒模型往返一次 | 一次 MCP 调用内**毫秒级**完成 |
| 上下文占用 | 5–60K+ tokens 的工具与截图 | **3 个工具 ≈ 3.3K tokens**（原始 `cua-driver` 63 工具 ≈ 39K） |
| 确定性 | 采样、视觉定位、重试 | 同脚本、同窗口、同结果 |
| 学习能力 | 没有，每次从零开始 | **递归自我进化**：版本化、自测、可回退的技能 |
| 观测方式 | 像素（烧视觉 token） | 优先 Windows **UIA 无障碍树**，视觉仅作兜底 |
| 本地大脑 | 没有 / 云端路由 | **RWKV-0.1B JEV 决策头**——route / action / args，一次前向，CPU 即跑 |

**三大超能力，一个极小的包：**

- 🧬 **递归自我进化**——每次成功修补都保存为新版本，并强制自测；自测不通过绝不落盘、保留上一版；旧命令自动保留；旧版本进入 `history/` 可回退；每条命令的命中/失败统计沉淀下来，喂给下一轮进化。
- 🎓 **远端教学**——强模型（Claude / GPT / DeepSeek / Gemini……）通过 `window_cli_save_script` 只教**一次**：参数化 CommonJS 脚本 + 真实参数 + 真实自测 + 真实回读校验。本地回放永远不会再叫老师。
- ⚡ **本地低成本**——`cua-rsi direct` 用独立 Node 进程回放已保存技能，**全链路无模型**；`AI00_CUA_LOCAL_ONLY=1` 只暴露一个工具，连 0.5B–1.7B 本地小模型也能操作桌面。

---

## RSI 大脑：RWKV-0.1B JEV

CUA-RSI 的决策层是 **JEV**——以 **0.1B RWKV（G1N Int8）为主干**，挂一组极小的线性头，共享**同一次前向**。它本地 CPU 毫秒级运行，让 Agent 不唤醒远端模型就能判断「该不该走桌面、动作有多大风险、参数齐不齐」。

| JEV 决策头 | 标签 | 决定什么 |
|---|---|---|
| `island-cua-route` | `other` / `cua` | 这条请求是否该走桌面 CUA 路径 |
| `island-cua-action` | `read` / `write` / `control` | 只读查看 vs 发送/输入 vs 窗口/系统控制 → 对应审批分级 |
| `island-cua-args` | `complete` / `missing` | 指令是否缺必要参数；缺参先在本地追问，不空跑 CUA |
| + semantic / continuation / completeness / workbench / lookup / fallback-route | — | 通用本地意图路由，与上面共用同一次前向 |

**v3 校准集实测**（1338 条跨应用中文桌面样例：聊天、浏览器、资源管理器、办公文档、播放器、邮件、日历、终端、IDE、系统控制）：

| 决策头 | 准确率 / 校准 |
|---|---|
| `action` | **95.9%**（141 / 147） |
| `args` | **95.4%**（144 / 151） |
| `route` @ 0.90 阈值 | **precision 0.935 · recall 0.850** |

决策头由真实遥测驱动进化：只有 `outcome=verified` 且带命令名的样本（只存指令与命令名，不存消息正文、不存截图）进入 `jev-evolve`，按 action / args / route 门禁评估候选，全部门禁通过才发布新版本（`jev-zh-01b-rN`）。这条闭环——**教学 → 自测 → 回放 → 采集 → 重训 → 灰度发布**——就是 CUA-RSI 的 Recursive Self-Improvement。

> **本仓库已开源**：`jev/manifest.json` + `jev/heads/*`（发布版 `jev-zh-01b-r41`：3 个 CUA 头 + 7 个通用头）以及零依赖运行时 `cua-rsi jev heads | prompt | decide`。RWKV-0.1B 主干通过 [rwkv-rsv](https://github.com/cgisky1980/rwkv-rsv) 运行（新增 `examples/jev_hidden.rs`）；训练/灰度发布闭环（`jev-evolve` + 已验收的 Ai00-X 遥测）留在 Ai00-X。

自己跑通本地决策链路——**无需手动准备权重**：

```bash
# 1. 列出内置决策头（模型版本、标签）——已在 jev/heads 内置，无需下载
cua-rsi jev heads

# 2. 可选：预下载/校验权重与提取器（幂等，带 sha256 校验）
cua-rsi jev setup

# 3. 给请求打分；首次运行缺少权重时会自动下载
cua-rsi jev decide --text "打开QQ看看RWKV技术研发群最新消息"
#   [jev] downloading jev_hidden-windows-x86_64.exe (v0.4.0) ...
#   [jev] downloading router-0.1B-int8.st from modelscope.cn ...
#   [jev] downloading vocab.json from modelscope.cn ...
# cua_route   → cua      (100.0%)  other=0.0% cua=100.0%
# cua_action  → read     (100.0%)  read=100.0% write=0.0% control=0.0%
# cua_args    → complete (92.1%)   complete=92.1% missing=7.9%
```

- **初始 JEV 决策头随仓库内置**（`jev/heads/*`、`jev/manifest.json`）——无需下载。
- **RWKV-0.1B 权重**（`router-0.1B-int8.st` ≈251 MB + `vocab.json`）自动下载到 `~/.cua/models/rwkv/`，源为 ModelScope → HuggingFace 回退，按 manifest 的 `model_sha256` / `vocab_sha256` 校验。
- **提取器**：预编译 `jev_hidden`（Windows x64，sha256 校验）自动下载到 `~/.cua/bin/`；其他平台可从 [rwkv-rsv](https://github.com/cgisky1980/rwkv-rsv) 编译一次（`cargo build --release --example jev_hidden`），再用 `--extractor <path>` 或 `CUA_RSI_JEV_EXTRACTOR` 指定。
- 也可以直接给预计算向量：`cua-rsi jev decide --hidden hidden.json [--json]`。

---

## CUA-RSI 对比热门 CUA

我们不是又一个截图 Agent。**CUA-RSI 是让 CUA 变便宜的肌肉记忆层。** 下面是它和当前最热项目的定位对比：

| 项目 | 强在哪 | CUA-RSI 如何配合 |
|---|---|---|
| **Claude Computer Use** / **OpenAI CUA (Operator)** / **Gemini 2.5 Computer Use** | 通用视觉模型，开箱即用操作陌生桌面 | 让它们只探索并教**一次**；CUA-RSI 本地回放，成本 **≈0**。把它们当**老师**，而不是运行时。 |
| **trycua/cua** | 开源 Computer Use 驱动与 Agent 框架（`cua-driver` 是其 Rust MCP 驱动） | CUA-RSI **直接构建在 `cua-driver` 之上**——它是我们的引擎。把 cua 的 63 工具目录（≈39K tokens）压缩为 **3 个合成工具（≈3.3K tokens）**，再叠加窗口技能层。**互补而非替代。** |
| **UI-TARS** / **OS 级 GUI 定位模型** | 视觉定位（按钮在哪），适合自绘界面 | 我们优先用 **UIA 无障碍树**——省视觉 token、元素 token 精确。遇到 UIA 为空的窗口（Qt/QML、微信 4.x 等），`window_vision` 才按需回退到截图坐标循环。 |
| **browser-use** / **Playwright MCP** | 通过 DOM 做可靠的网页自动化 | CUA-RSI 面向**原生桌面应用**（Windows UIA、后台投递、不依赖浏览器与 DOM）。两者可并用：网页用浏览器工具，桌面用 CUA-RSI。 |
| **Bytebot** / 自托管桌面 Agent | 容器化虚拟桌面，适合自治打工人 | CUA-RSI 跑在**你的真实桌面**（已登录的应用、真实窗口），按窗口隔离技能，而不是整机虚拟机循环。 |
| **CUA-RSI** | 远端教学、本地回放、自测通过的窗口技能 + **RWKV-0.1B 本地决策大脑** | 任意 CUA 驱动 / 教师模型之上的**技能层与省钱层**。 |

**一句话选型：**
- 从没碰过的应用、只做一次 → 用 Computer Use 模型（Claude、OpenAI CUA、Gemini、cua）。
- 会重复做、要便宜且确定 → 存成 **CUA-RSI 技能**。
- 最佳组合 → **前沿模型教学，CUA-RSI 回放。**

---

## 工作原理

```mermaid
flowchart LR
  subgraph Teacher["🧠 远端老师（只教一次）"]
    T[Claude / GPT / DeepSeek / Gemini]
  end
  subgraph Host["🤖 任意 MCP Agent"]
    A[Claude Desktop · Cursor · Cline · 本地模型]
  end
  T -->|window_cli_save_script<br/>脚本 + 自测| P
  A -->|window_cli| P
  subgraph HV["⚡ CUA-RSI（本地）"]
    P[MCP 代理<br/>3 工具 · ≈3.3K tokens]
    E[窗口 CLI 引擎<br/>技能 · vm 沙箱 · 版本管理]
    D[直连执行器<br/>零 LLM]
    J[RWKV-0.1B JEV 决策头<br/>route · action · args]
    P --> E
    D --> E
    J -.->|本地路由与审批分级| P
  end
  E -->|ctx.callTool| C[cua-driver<br/>UIA + 输入]
  C --> W[🪟 你的桌面应用]
  E -.->|版本化技能| S[(~/.cua/window-cli/apps)]
  E -.->|已验收遥测| EV[jev-evolve<br/>门禁 → 发布 rN]
  EV -.->|重训| J
```

1. **MCP 代理**——`cua-rsi mcp` 坐在 MCP 客户端与 `cua-driver` 之间，只暴露 3 个工具而不是 63 个：
   - `window_cli`——执行已登记的窗口命令（读 → 定位 → 动作 → 校验，一次调用完成）
   - `window_cli_save_script`——编写/进化窗口 CLI 脚本（原子写入、强制自测、版本化）
   - `window_vision`——UIA 为空的窗口的截图/坐标兜底，支持本地定位（`action:"ground"`，候选可带 `source:"uia"|"ocr"`）与按 app/window 作用域、带 TTL 失效淘汰的视觉样例记忆（jev 后端的 `remember`/`list`/`forget`/`prune`/`export`/`import`）
2. **技能引擎**——按应用清单 + CommonJS 脚本，在隔离的 `node:vm` 中运行（无 `require` / `process` / `fs`），只能通过 `ctx.callTool` 调用白名单内的 cua-driver 工具。
3. **直连执行器**——`cua-rsi direct` 从 stdin 读取一行 JSON，在独立 Node 进程中回放已保存命令，**零模型调用**。
4. **JEV 本地大脑**——0.1B RWKV 决策头在本地完成意图路由、动作风险分级与缺参判断，不触碰远端模型。

---

## 快速开始

**前置条件：**
- **Node.js ≥ 18**（零 npm 依赖）
- PATH 上有 **`cua-driver`**——从 [trycua/cua](https://github.com/trycua/cua) 安装，或用 `--driver <path>` / 环境变量 `CUA_DRIVER_PATH` 指定
- **Windows** 是主战场、实测最充分（UIA + 后台输入）；macOS / Linux 跟随 `cua-driver` 的支持情况

### 作为 MCP Server 运行（免安装）

```jsonc
// Claude Desktop · Cursor · Cline · 任意 MCP 客户端
{
  "mcpServers": {
    "cua-rsi": {
      "command": "npx",
      "args": ["-y", "github:cgisky1980/CUA-RSI", "mcp"]
    }
  }
}
```

或者克隆后直接指向入口：

```bash
node bin/cua-rsi.cjs mcp
# 可选：--driver /path/to/cua-driver.exe  -- <额外的 cua-driver 参数>
```

然后这样对你的 Agent 说话：

> “用 window_cli 读取记事本 / 计算器 / Slack 里的未读内容，并保存成下次可复用的命令。”

第一次运行是教学；之后的每一次都是廉价的本地回放。

### 零 LLM 调用回放已保存技能

```bash
echo '{"command":"recent-messages","args":{"chat":"RWKV"},"pid":1234,"window_id":567890}' \
  | cua-rsi direct
# → {"ok":true,"text":"Alice：..."}
```

### 查看它学到的技能

```bash
cua-rsi skills                       # 列出已登记的窗口技能
cua-rsi skills inspect notepad       # 查看某技能的 commands、args、risk、版本与使用统计
cua-rsi skills list --json
```

---

## 独立 Agent 模式：`teach` 与 `run`（可选 provider）

零配置仍是默认：作为 MCP Server 时 CUA-RSI 借用 MCP 宿主的模型。如果想**不依赖 MCP 宿主**、让 CUA-RSI 自己跑完整闭环，可在 `~/.cua/config.json`（或环境变量）配置两个可选的 **OpenAI-compatible** provider：

```jsonc
// ~/.cua/config.json  （可用 CUA_RSI_CONFIG 覆盖路径）
{
  "teacher": { "baseUrl": "https://api.deepseek.com/v1", "apiKey": "sk-...", "model": "deepseek-chat" },
  "local":   { "baseUrl": "http://127.0.0.1:11434/v1", "model": "qwen2.5:7b" }
}
```

```bash
# 等价环境变量（环境变量优先于配置文件）
export CUA_RSI_TEACHER_BASE_URL=https://api.deepseek.com/v1
export CUA_RSI_TEACHER_API_KEY=sk-...
export CUA_RSI_TEACHER_MODEL=deepseek-chat
export CUA_RSI_LOCAL_BASE_URL=http://127.0.0.1:11434/v1   # Ollama / LM Studio / vLLM ...
export CUA_RSI_LOCAL_MODEL=qwen2.5:7b

cua-rsi config show                    # 查看生效配置（API key 脱敏）
cua-rsi teach "打开记事本并读一下内容" --app notepad --json
cua-rsi run "看看记事本里写了什么" --app notepad --json
cua-rsi run "看看记事本里写了什么" --pid 1234 --window-id 567890
cua-rsi run "..." --app notepad --command read-document --args '{}'   # 零模型回放
```

- **`teach`**：远端教师探索一次目标窗口，可调用 `window_cli` / `window_cli_save_script`；保存的技能照常自测、版本化。
- **`run`**：本地优先——`--command` 直接零模型回放已注册技能；否则本地模型只能调用已注册的 `window_cli` 命令，无解时按约定回复 `ESCALATE: <原因>`（或调用失败），自动升级到教师；`--no-escalate` 可关闭升级。
- **写安全**：写风险命令默认拒绝，必须显式 `--allow-write` 才放行（`teach` / `run` 一致）。
- **目标窗口**：传 `--pid` + `--window-id`，或 `--app <进程名>` 唯一匹配；不唯一会列出候选。
- **不绑定厂商**：只要求 OpenAI-compatible `/chat/completions`，`baseUrl` 可以给 `.../v1` 或完整端点。
- JEV 本地路由与权重保持独立，`teach`/`run` 不依赖它也能工作。

---

## 会进化的技能

一个技能 = 一个窗口专属 CLI：`~/.cua/window-cli/apps/<app>/` 下的 `manifest.json`（命令、参数、风险）和 `script.cjs`（CommonJS handler）。

```js
module.exports = {
  unreadCount: async (args, ctx) => {
    const tree = ctx.parseTree(await ctx.readTree({ query: 'Unread' }))
    const rows = tree.all.filter(n => /Unread|未读/.test(n.name || ''))
    return rows.slice(0, 10).map(row => row.name).join('\n') || 'No unread items'
  },
}
```

通过 `window_cli_save_script` 保存，带上 `commands` 元数据与 `run` 自测：

```jsonc
{
  "pid": 1234,
  "window_id": 567890,
  "commands": [
    { "name": "unread-count", "handler": "unreadCount", "risk": "read", "description": "读取未读内容" }
  ],
  "script": "module.exports = { unreadCount: async (args, ctx) => { ... } }",
  "run": { "command": "unread-count", "args": {} }
}
```

引擎保证：

- 🧪 **自测不通过不落盘**——只有自测通过才会写盘；失败什么都不写，保留上一版可用技能。
- 🧬 **原子版本化**——每次成功保存版本号 +1，上一版脚本备份到 `history/vN.cjs`。
- 🛡️ **旧命令不丢**——新脚本没有重定义的命令自动保留，并指向历史版本里的 handler。
- 🔒 **本地风险推断**——风险（`read` / `navigate` / `write`）由脚本内容本地推断，绝不采信模型自报；写类命令（`type_text`、`set_value`、`press_key`、`hotkey`、`drag`、`run_steps`）标记为需要宿主审批。
- 📊 **使用统计**——每个应用的命中、失败、最后执行命令记录在 `stats.json`，可直接喂给你的进化循环（Ai00-X 里这就是 RSI 的反馈信号）。
- 🧱 **沙箱隔离**——脚本运行在隔离 `node:vm` 中，没有 `require` / `process` / `fs`，只能通过 `ctx.callTool` 调用白名单内的 `cua-driver` 工具。

---

## CLI 参考

```text
cua-rsi mcp [--driver <path>] [-- <cua-driver args...>]        # stdio MCP 服务
cua-rsi direct [--driver <path>]                               # 回放技能，零 LLM
cua-rsi skills [list] [--json]                                 # 列出已学到的窗口技能
cua-rsi skills inspect <app> [--json]                          # 查看单技能命令与统计
cua-rsi jev heads [--json]                                     # 内置 JEV 0.1B 决策头
cua-rsi jev prompt --text <text>                               # 输出 JEV 精确提示词
cua-rsi jev decide --text <text> --extractor <bin> [--json]    # 本地给 CUA 决策头打分
cua-rsi jev decide --hidden <file> [--head route|action|args]  # 用预计算 hidden 向量打分
cua-rsi teach "<任务>" [--app <进程>] [--pid N] [--window-id N] [--allow-write] [--json]
cua-rsi run "<任务>" [--app <进程>] [--pid N] [--window-id N] [--command <名>] [--args '<json>'] [--allow-write] [--no-escalate] [--json]
cua-rsi config [show] [--json]                                 # 查看生效的 teacher/local 配置（key 脱敏）
cua-rsi --help | --version
```

`direct` 从 stdin 读一行 JSON，向 stdout 打一行 JSON：

```jsonc
// stdin
{ "command": "recent-messages", "args": { "chat": "RWKV", "limit": 5 }, "pid": 1234, "window_id": 567890 }
// stdout
{ "ok": true, "text": "..." }   // 或者 { "ok": false, "error": "..." }
```

| 环境变量 | 含义 |
|---|---|
| `CUA_DRIVER_PATH` | `cua-driver` 可执行文件路径（优先于 `PATH`） |
| `AI00X_CUA_DRIVER` | 同上，Ai00-X 兼容别名 |
| `CUA_WINDOW_CLI_DIR` | 独立运行的技能数据目录（默认 `~/.cua/window-cli`） |
| `AI00X_WINDOW_CLI_DIR` | 技能数据目录覆盖（Ai00-X 兼容） |
| `CUA_RSI_ALLOW_WRITE=1` | 跳过写命令的 MCP elicitation 审批门（仅限可信本机环境） |
| `CUA_RSI_CONFIG` | provider 配置文件路径（默认 `~/.cua/config.json`） |
| `CUA_RSI_TEACHER_BASE_URL` / `CUA_RSI_TEACHER_API_KEY` / `CUA_RSI_TEACHER_MODEL` | `teach` / 升级时使用的远端教师（OpenAI-compatible） |
| `CUA_RSI_LOCAL_BASE_URL` / `CUA_RSI_LOCAL_API_KEY` / `CUA_RSI_LOCAL_MODEL` | `run` 使用的本地模型（OpenAI-compatible：Ollama / LM Studio / vLLM…） |
| `CUA_RSI_JEV_HEADS` | JEV 决策头 JSON 目录（默认：内置 `jev/heads/`） |
| `CUA_RSI_MODELS_DIR` | JEV 权重缓存目录（默认 `~/.cua/models`，权重在 `rwkv/` 下） |
| `CUA_RSI_BIN_DIR` | `jev_hidden` 提取器缓存目录（默认 `~/.cua/bin`） |
| `CUA_RSI_JEV_EXTRACTOR` | rwkv-rsv `jev_hidden` 二进制路径，用于现场提取 hidden |
| `AI00_CUA_LOCAL_ONLY=1` | 只暴露 `window_cli`——本地小模型精简模式 |

---

## 安全模型

- **这是真实的电脑控制。** 技能会在你已登录的应用里点击、输入、发送。只安装你信任的 MCP Server。
- **按窗口授权，而非整屏**——每个技能绑定窗口/应用并接收 `pid` + `window_id`，通过 UIA 元素 token 定位，不做盲目屏幕坐标点击。
- **读在写前**——`read` / `navigate` 技能可放心回放；`cua-rsi mcp` 收到 `write` 命令时，会在执行前通过 **MCP elicitation 审批提示**询问用户（`allow once?`）。不支持 elicitation 的宿主**默认直接拒绝**；确需无审批写入请显式设置 `CUA_RSI_ALLOW_WRITE=1`（Ai00-X 由前端自带审批门，默认不走 elicitation）。
- **自测存证**——自测不在真实窗口上通过，技能就不能覆盖可用版本。
- **视觉只作兜底**——`window_vision` 只用于空 UIA 窗口，且永远不会被保存为脚本。

---

## 常见问题

**它是 Computer Use Agent 吗？**
它是 Computer Use Agent 下面那一层。CUA-RSI 不提供大脑，提供的是**有记忆的手**。搭配任意 MCP Agent 或教师模型使用。

**和 Claude Computer Use / OpenAI CUA / Gemini Computer Use 有什么区别？**
它们每一步都看像素再决策——通用、强大，但每次都很贵。CUA-RSI 把这些决策保存成确定性本地技能，重复任务成本几乎为 **0 token**。

**和 trycua/cua 有什么区别？**
我们构建在它之上。`cua-driver` 是我们的执行引擎；CUA-RSI 把它的 63 工具目录压到 3 个，并叠加自测、版本化的技能层。

**和 browser-use / Playwright MCP 有什么区别？**
它们通过 DOM 自动化网站；CUA-RSI 通过 Windows UIA 自动化**原生桌面应用**，不需要浏览器。

**RWKV-0.1B JEV 主干是什么？**
JEV 是 CUA-RSI 的本地决策头栈，主干是 **0.1B RWKV（G1N Int8）**：route（other/cua）、action（read/write/control）、args（complete/missing）以及通用路由头共用一次前向。本地毫秒级运行，并由已验收遥测持续重训——0.1B 小到免费，又大到足以准确路由。

**需要 GPU 或本地模型吗？**
不需要。回放是纯 Node.js。JEV 大脑运行在 Ai00-X 客户端内、CPU 即可；主干引擎已在 [rwkv-rsv](https://github.com/cgisky1980/rwkv-rsv) 开源。

**不装 Ai00-X 能跑 JEV 吗？**
能。决策头与清单已随本仓库 `jev/` 开源。首次执行 `cua-rsi jev decide --text ...`（Windows x64）会自动下载 `jev_hidden` 提取器与 RWKV-0.1B 权重（`router-0.1B-int8.st` + `vocab.json`，约 251MB）到 `~/.cua/`，并按 manifest 的 sha256 校验；可先用 `cua-rsi jev setup` 预下载。macOS / Linux 可从 [rwkv-rsv](https://github.com/cgisky1980/rwkv-rsv) 编译一次提取器后用 `--extractor` 指定；或用 `--hidden` 直接传自己的 768 维向量。

**这里的 RSI 是什么意思？**
Recursive Self-Improvement（递归自我进化）：每次成功运行都沉淀为版本化、自测通过的技能；使用统计与失败遥测同时驱动下一轮技能迭代和下一版 JEV 决策头发布，重复任务越来越快、越来越便宜，而不是每次重新烧 token。

**为什么叫 CUA-RSI？**
它精确说明了是什么：一个**会递归自我进化的 Computer Use Agent**。

---

## 路线图

- [x] `cua-rsi skills list / inspect`——已保存技能目录 CLI
- [x] 原生 MCP 宿主的内置写命令审批提示（MCP elicitation）
- [x] 开源 JEV 决策头运行时 + RWKV-0.1B 发布清单（`jev/`、`cua-rsi jev`、`rwkv-rsv` `jev_hidden`）
- [x] 独立 `teach` / `run` 编排 + 可选 OpenAI-compatible teacher/local provider
- [ ] 技能导出/导入包（在 Agent 之间分享学到的技能）
- [ ] 随 `cua-driver` 成熟补齐 macOS / Linux 一等支持
- [ ] 进化闭环：候选技能影子评估，只有证明有增益才自动安装

---

## 我们的其他开源库

CUA-RSI 是一个更大的「本地优先 · RWKV 原生」开源工具箱的一部分：

| 项目 | 是什么 |
|---|---|
| **[AI00-X](https://github.com/cgisky1980/AI00-X)** | CUA-RSI 的诞生地与实战验证场：桌面 AI Agent 客户端（Tauri + Rust + llama.cpp）。 |
| **[rwkv-rsv](https://github.com/cgisky1980/rwkv-rsv)** | Rust 实现的 RWKV-7 推理引擎（Vulkan 计算着色器，fp16 / int8 / any4）——JEV 背后的主干运行时，新增 `examples/jev_hidden.rs` 供 CUA-RSI 调用。 |
| **[rwkv-router](https://github.com/cgisky1980/rwkv-router)** | 自进化本地优先 LLM 智能路由器（R0–R3）——同一套 RSI 哲学，帮你砍掉云端 LLM token。 |
| **[rwkv7-state-embedding](https://github.com/cgisky1980/rwkv7-state-embedding)** | RWKV-7 状态语义嵌入框架——决策头背后的特征表示。 |
| **[Qwen-Audio-Jev](https://github.com/cgisky1980/Qwen-Audio-Jev)** | 面向音频的问题条件决策头——把 JEV 思路用到语音。 |
| **[ai00-run](https://github.com/cgisky1980/ai00-run)** | 多语言运行时管理与脚本执行库。 |
| **[ai00-ui](https://github.com/cgisky1980/ai00-ui)** | Ai00-X 设计系统：DTCG tokens + React 组件库。 |
| **[Qwen3-TTS-Rust](https://github.com/cgisky1980/Qwen3-TTS-Rust)** | Rust 高性能 Qwen3-TTS：流式、零样本声音克隆。 |
| **[rwkv-tts-rs](https://github.com/cgisky1980/rwkv-tts-rs)** | Rust 实现的 RWKV 语音合成。 |
| **[dspark-rwkv](https://github.com/cgisky1980/dspark-rwkv)** | 面向 RWKV-7 的推测解码（并发场景实测 3.75× 加速）。 |

---

## 许可证

MIT © 2026 CWing —— 见 [LICENSE](LICENSE)。

构建在 [`cua-driver`](https://github.com/trycua/cua)（trycua/cua）之上；从 [**Ai00-X**](https://github.com/cgisky1980/AI00-X) 中拆解并实战打磨而成。
