<div align="center">

# Handvolution

### Give any AI agent hands that evolve.

**Remote-taught once. Locally replayed for free. Every desktop task becomes a versioned, self-tested skill.**

**云上拜师 · 本机成手 · 越用越便宜**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)](package.json)
[![MCP](https://img.shields.io/badge/MCP-stdio-6b5cff?logo=anthropic&logoColor=white)](https://modelcontextprotocol.io)
[![Works with](https://img.shields.io/badge/works%20with-Claude%20%7C%20Cursor%20%7C%20Cline%20%7C%20any%20MCP%20agent-black)](#quick-start)

</div>

---

**Computer Use agents** — Anthropic **Claude Computer Use**, OpenAI **CUA / Operator**, Google **Gemini Computer Use**, ByteDance **UI-TARS**, **trycua/cua**, **Bytebot** — taught AI to *see* a screen: screenshot → think → click → screenshot → think → click, paying a frontier vision model on every single step, every single time.

**Handvolution** teaches AI to *remember*. A strong remote model explores a task **once**, writes a parameterized window script, self-tests it, and saves it as a versioned skill. From then on, any agent — and even a 0.1B local router — replays that skill **locally, deterministically, with zero LLM calls**.

> **Cua taught the AI to see. Handvolution teaches it muscle memory.**

---

## Why Handvolution

| | Screenshot-loop CUA | Handvolution |
|---|---|---|
| Repeat-task cost | Frontier vision model on every step, forever | **0 LLM calls** — deterministic script replay |
| Latency per action | 5–15 s model round-trips | **milliseconds** inside one MCP call |
| Context footprint | 5–60+ K tokens of tools and screenshots | **3 tools**, ~3.3K tokens (vs 63 raw `cua-driver` tools ≈ 39K) |
| Determinism | Sampling, vision grounding, retries | Same script, same window, same result |
| Learning | None — every run starts from zero | **Self-evolving skills**: versioned, self-tested, rollback-able |
| Observation | Pixels (burns vision tokens) | Windows **UIA accessibility tree** first; vision only as fallback |

**Three superpowers, one tiny package:**

- 🧬 **Self-evolving skills** — every successful fix saves a new version with a mandatory self-test. A failing self-test writes nothing and keeps the working version. Old commands are preserved automatically, previous versions go to `history/`, and per-command hit/miss stats feed the next iteration.
- 🎓 **Remote teaching** — a frontier model (Claude, GPT, DeepSeek, Gemini…) teaches **once** through `window_cli_save_script`: a parameterized CommonJS script with real args, real self-test, real read-back verification. Local replay never calls the teacher again.
- ⚡ **Local & cheap** — `handvolution direct` runs a saved skill in a standalone Node process with **no model anywhere in the loop**. `AI00_CUA_LOCAL_ONLY=1` exposes a single tool so even 0.5B–1.7B local models can drive the desktop.

---

## Handvolution vs. the Computer Use crowd

We are not another screenshot agent. **Handvolution is the muscle-memory layer that makes CUA agents cheap.** Here is where it sits next to the hottest projects in the space:

| Project | What it is great at | Where Handvolution plugs in |
|---|---|---|
| **Claude Computer Use** / **OpenAI CUA (Operator)** / **Gemini 2.5 Computer Use** | General-purpose vision models that can operate unfamiliar desktops out of the box | Let them explore and author a skill **once**; Handvolution replays it locally at **~0 cost**. Use them as the **teacher**, not the runtime. |
| **trycua/cua** | Open-source Computer Use driver & agent framework (`cua-driver` is its Rust MCP driver) | Handvolution **builds directly on `cua-driver`** — it's our engine. We compile cua's 63-tool catalog (~39K tokens) down to **3 synthetic tools (~3.3K tokens)** plus window skills. **Complement, not replacement.** |
| **UI-TARS** / **OS-level GUI grounding models** | Vision grounding (where is the button?) for custom-drawn UIs | We prefer the **UIA accessibility tree** — no vision tokens, exact element tokens. When a window has an empty UIA tree (Qt/QML, WeChat 4.x…), `window_vision` falls back to the same coordinates–screenshot loop on demand. |
| **browser-use** / **Playwright MCP** | Reliable web automation through the DOM | Handvolution is for **native desktop apps** (Windows UIA, background delivery, no browser, no Deep Web). Use both: browser tools for the web, Handvolution for the desktop. |
| **Bytebot** / self-hosted desktop agents | Containerized virtual desktops for autonomous workers | Handvolution runs on **your real desktop** (your logged-in apps, your windows), with per-window scoped scripts instead of a whole-VM agent loop. |
| **Handvolution** | Remote-taught, locally-replayed, self-testing window skills | The **skills & thrift layer** on top of any CUA driver / teacher model. |

**Rule of thumb:**
- One-off task on an app you've never touched → use a Computer Use model (Claude, OpenAI CUA, Gemini, cua).
- Task you'll do again, or want cheap and deterministic → save it as a **Handvolution skill**.
- Best combo → **frontier model teaches, Handvolution replays.**

---

## How it works

```mermaid
flowchart LR
  subgraph Teacher["🧠 Remote teacher (once)"]
    T[Claude / GPT / DeepSeek / Gemini]
  end
  subgraph Host["🤖 Any MCP agent"]
    A[Claude Desktop · Cursor · Cline · local model]
  end
  T -->|window_cli_save_script<br/>script + self-test| P
  A -->|window_cli| P
  subgraph HV["⚡ Handvolution (local)"]
    P[MCP proxy<br/>3 tools · ~3.3K tokens]
    E[window-cli engine<br/>skills · vm sandbox · versioning]
    D[direct runner<br/>zero LLM]
    P --> E
    D --> E
  end
  E -->|ctx.callTool| C[cua-driver<br/>UIA + input]
  C --> W[🪟 Your desktop apps]
  E -.->|versioned skills| S[(~/.cua/window-cli/apps)]
```

1. **Proxy** — `handvolution mcp` sits between your MCP client and `cua-driver`, exposing only three tools instead of 63:
   - `window_cli` — run a registered per-window command (read → locate → act → verify, one call)
   - `window_cli_save_script` — author / evolve a per-window CLI script (atomic, self-tested, versioned)
   - `window_vision` — screenshot/coordinate fallback for windows with an empty UIA tree (remote models only)
2. **Skill engine** — per-app manifests + CommonJS scripts run in an isolated `node:vm` (no `require`, no `process`, no `fs`), calling only a whitelisted set of cua-driver tools via `ctx.callTool`.
3. **Direct runner** — `handvolution direct` replays a saved command from stdin JSON in a standalone Node process, **zero model calls**.

---

## Quick start

**Requirements:**
- **Node.js ≥ 18** (zero npm dependencies)
- **`cua-driver`** on `PATH` — install from [trycua/cua](https://github.com/trycua/cua), or pass `--driver <path>` / set `CUA_DRIVER_PATH`
- **Windows** is the primary, battle-tested target (UIA + background input). macOS / Linux follow `cua-driver` support.

### Run it as an MCP server (no install needed)

```jsonc
// Claude Desktop · Cursor · Cline · any MCP client
{
  "mcpServers": {
    "handvolution": {
      "command": "npx",
      "args": ["-y", "github:cgisky1980/handvolution", "mcp"]
    }
  }
}
```

Or clone and point at the binary:

```bash
node bin/handvolution.cjs mcp
# optional: --driver /path/to/cua-driver.exe  -- <extra cua-driver args>
```

Then ask your agent things like:

> “Use window_cli to read the unread messages in Notepad / Calculator / Slack, and save a reusable command for next time.”

The first run teaches. Every run after that is a cheap local replay.

### Replay a saved skill with zero LLM calls

```bash
echo '{"command":"recent-messages","args":{"chat":"RWKV"},"pid":1234,"window_id":567890}' \
  | handvolution direct
# → {"ok":true,"text":"Alice：..."}
```

---

## Skills that evolve

A skill is a per-window CLI: `manifest.json` (commands, args, risk) + `script.cjs` (CommonJS handlers) under `~/.cua/window-cli/apps/<app>/`.

```js
module.exports = {
  unreadCount: async (args, ctx) => {
    const tree = ctx.parseTree(await ctx.readTree({ query: 'Unread' }))
    const rows = tree.all.filter(n => /Unread|未读/.test(n.name || ''))
    return rows.slice(0, 10).map(row => row.name).join('\n') || 'No unread items'
  },
}
```

Save it through `window_cli_save_script` with `commands` metadata and a `run` self-test:

```jsonc
{
  "pid": 1234,
  "window_id": 567890,
  "commands": [
    { "name": "unread-count", "handler": "unreadCount", "risk": "read", "description": "Read unread items" }
  ],
  "script": "module.exports = { unreadCount: async (args, ctx) => { ... } }",
  "run": { "command": "unread-count", "args": {} }
}
```

What the engine guarantees:

- 🧪 **Self-test or it didn't happen** — only a passing self-test is written to disk. A failing self-test saves nothing and keeps the last working version.
- 🧬 **Atomic versioning** — every successful save increments the version and backs up the previous script to `history/vN.cjs`.
- 🛡️ **No skill regression** — commands not redefined by a new script are preserved automatically, pointing at the backed-up handler.
- 🔒 **Local risk inference** — risk (`read` / `navigate` / `write`) is derived from script content locally, never from model self-reporting. Write commands (`type_text`, `set_value`, `press_key`, `hotkey`, `drag`, `run_steps`) are flagged for approval by the host.
- 📊 **Usage stats** — hits, misses and last-used command per app are tracked in `stats.json`, ready for your own evolution loop.
- 🧱 **Sandboxed** — scripts run in an isolated `node:vm` with no `require` / `process` / `fs`; only whitelisted `cua-driver` tools are reachable through `ctx.callTool`.

---

## CLI reference

```text
handvolution mcp [--driver <path>] [-- <cua-driver args...>]   # stdio MCP server
handvolution direct [--driver <path>]                           # replay a skill, zero LLM
handvolution --help | --version
```

`direct` reads one JSON line from stdin and prints one JSON line to stdout:

```jsonc
// stdin
{ "command": "recent-messages", "args": { "chat": "RWKV", "limit": 5 }, "pid": 1234, "window_id": 567890 }
// stdout
{ "ok": true, "text": "..." }   // or { "ok": false, "error": "..." }
```

| Environment variable | Meaning |
|---|---|
| `CUA_DRIVER_PATH` | Path to `cua-driver` (wins over `PATH`) |
| `AI00X_CUA_DRIVER` | Alias kept for Ai00-X compatibility |
| `CUA_WINDOW_CLI_DIR` | Skill data dir for standalone use (default `~/.cua/window-cli`) |
| `AI00X_WINDOW_CLI_DIR` | Skill data dir override (Ai00-X compatible) |
| `AI00_CUA_LOCAL_ONLY=1` | Expose only `window_cli` — slim mode for local small models |

---

## Security model

- **This is real computer control.** Skills click, type and send in your logged-in apps. Only install MCP servers you trust.
- **Scoped, not whole-screen** — every skill is bound to a window/app and receives `pid` + `window_id`; targets are resolved through UIA element tokens, not blind screen coordinates.
- **Read before write** — `read` / `navigate` skills are safe to replay; `write` commands are flagged as requiring user approval. MCP hosts that support approval gates (Ai00-X does out of the box) should require confirmation before executing them.
- **Self-test attestation** — a skill cannot overwrite a working version unless its self-test passes on the real window.
- **Vision is a last resort** — `window_vision` is for empty-UIA windows only and is never saved as a script.

---

## FAQ

**Is this a Computer Use agent?**
It's the layer underneath one. Handvolution doesn't ship a brain; it ships **hands with memory**. Pair it with any MCP agent or teacher model.

**How is it different from Claude Computer Use / OpenAI CUA / Gemini Computer Use?**
They look at pixels and decide every step — powerful, general, and expensive per run. Handvolution saves those decisions as deterministic local scripts, so repeated tasks cost roughly **zero tokens**.

**How is it different from trycua/cua?**
We're built on it. `cua-driver` is our execution engine; Handvolution shrinks its 63-tool catalog to 3 tools and adds a self-testing, versioned skill layer on top.

**How is it different from browser-use / Playwright MCP?**
Those automate websites through the DOM. Handvolution automates **native desktop applications** through Windows UIA — no browser required.

**Do I need a GPU or a local model?**
No. Replay is pure Node.js. Optionally, local small models (0.5B–1.7B) can drive `window_cli` in slim mode.

**Why "Handvolution"?**
Hands + evolution. The agent grows a repertoire of self-tested skills instead of re-deriving every click from pixels.

---

## Roadmap

- [ ] `handvolution skills list / inspect` — catalog CLI for saved skills
- [ ] Built-in write-command approval prompt for raw MCP hosts
- [ ] Skill export / import bundles (share a learned skill between agents)
- [ ] First-class macOS / Linux parity as `cua-driver` matures
- [ ] Evolution loop: shadow-evaluate candidate skills, auto-install only on proven gains

---

## 中文简介

**Handvolution —— 给任何 AI Agent 一双会进化的手：云上拜师，本机成手，越用越便宜。**

- **对比热门 CUA**：Claude Computer Use / OpenAI CUA / Gemini Computer Use / UI-TARS / Bytebot 每走一步都要视觉大模型看截图、想一步、点一下，重复任务每次都烧钱；**trycua/cua** 是强大的开源驱动与框架，Handvolution 直接构建在它的 `cua-driver` 之上，把 63 个工具（约 39K tokens）压缩成 3 个（约 3.3K tokens），再叠加"技能层"。
- **远端教学**：让强模型（Claude / GPT / DeepSeek / Gemini）探索一次，写参数化脚本并自测通过，保存成版本化技能。
- **本地低成本**：之后任意 Agent（甚至 0.1B 本地小模型）用 `window_cli` 直接回放技能；`handvolution direct` 完全零模型调用、毫秒级执行、结果确定。
- **自动进化**：自测不通过绝不落盘；旧命令自动保留、旧版本进 `history/` 可回退；命中/失败统计沉淀在 `stats.json`，供进化循环消费。
- **一句话**：**Cua 教会 AI 看屏幕，Handvolution 教会它肌肉记忆。**

---

## License

MIT © 2026 CWing — see [LICENSE](LICENSE).

Built on [`cua-driver`](https://github.com/trycua/cua) (trycua/cua). Extracted from and battle-tested inside **Ai00-X**.
