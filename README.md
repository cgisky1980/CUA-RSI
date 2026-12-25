<div align="center">

**English** | [中文](README.zh-CN.md)

# CUA-RSI

### Computer Use Agent · Recursive Self-Improvement

**Remote-taught once. Locally replayed for free. Every desktop task becomes a versioned, self-tested skill — so your agent gets cheaper every run.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)](package.json)
[![MCP](https://img.shields.io/badge/MCP-stdio-6b5cff?logo=anthropic&logoColor=white)](https://modelcontextprotocol.io)
[![Backbone](https://img.shields.io/badge/RSI%20brain-RWKV--0.1B%20JEV-ff6b6b)](https://github.com/cgisky1980/rwkv-rsv)
[![Works with](https://img.shields.io/badge/works%20with-Claude%20%7C%20Cursor%20%7C%20Cline%20%7C%20any%20MCP%20agent-black)](#quick-start)

</div>

---

**CUA-RSI = Computer Use Agent + Recursive Self-Improvement.**

Today's **CUA** wave — Anthropic **Claude Computer Use**, OpenAI **CUA / Operator**, Google **Gemini Computer Use**, ByteDance **UI-TARS**, **trycua/cua**, **Bytebot** — taught AI to *see* a screen: screenshot → think → click → screenshot → think → click, paying a frontier vision model on every single step, every single time.

**CUA-RSI** adds the missing half: **recursive self-improvement**. A strong remote model explores a task **once**, writes a parameterized window script, self-tests it, and saves it as a versioned skill. From then on, any agent — and even a **0.1B RWKV JEV** local brain — replays that skill **locally, deterministically, with zero remote LLM calls**. Every replay feeds usage stats back into the loop, so skills compound instead of evaporating.

> **CUA taught the AI to see. CUA-RSI teaches it muscle memory.**

---

## Why CUA-RSI

| | Screenshot-loop CUA | CUA-RSI |
|---|---|---|
| Repeat-task cost | Frontier vision model on every step, forever | **0 LLM calls** — deterministic skill replay |
| Latency per action | 5–15 s model round-trips | **milliseconds** inside one MCP call |
| Context footprint | 5–60+ K tokens of tools and screenshots | **3 tools**, ~3.3K tokens (vs 63 raw `cua-driver` tools ≈ 39K) |
| Determinism | Sampling, vision grounding, retries | Same script, same window, same result |
| Learning | None — every run starts from zero | **Recursive self-improvement**: versioned, self-tested, rollback-able skills |
| Observation | Pixels (burns vision tokens) | Windows **UIA accessibility tree** first; vision only as fallback |
| Local brain | None / cloud router | **RWKV-0.1B JEV heads** — route / action / args, one forward pass, CPU-friendly |

**Three superpowers, one tiny package:**

- 🧬 **Recursive self-improvement** — every successful fix saves a new version with a mandatory self-test. A failing self-test writes nothing and keeps the working version. Old commands are preserved automatically, previous versions go to `history/`, and per-command hit/miss stats feed the next iteration.
- 🎓 **Remote teaching** — a frontier model (Claude, GPT, DeepSeek, Gemini…) teaches **once** through `window_cli_save_script`: a parameterized CommonJS script with real args, real self-test, real read-back verification. Local replay never calls the teacher again.
- ⚡ **Local & cheap** — `cua-rsi direct` runs a saved skill in a standalone Node process with **no model anywhere in the loop**. `AI00_CUA_LOCAL_ONLY=1` exposes a single tool so even 0.5B–1.7B local models can drive the desktop.

---

## The RSI brain: RWKV-0.1B JEV

CUA-RSI's decision layer is **JEV** — a **0.1B RWKV (G1N Int8) backbone** with a handful of tiny linear heads sharing **one forward pass**. It runs locally on CPU in milliseconds, so the agent can decide *what to do* without waking up a remote model.

| JEV head | Labels | What it decides |
|---|---|---|
| `island-cua-route` | `other` / `cua` | Should this request go to the desktop CUA path at all? |
| `island-cua-action` | `read` / `write` / `control` | Read-only vs. type/send vs. window/system control → approval tier |
| `island-cua-args` | `complete` / `missing` | Are required arguments missing? Ask locally instead of launching an empty run |
| + semantic / continuation / completeness / workbench / lookup / fallback-route | — | General local intent routing, shared in the same forward pass |

**Measured on the v3 CUA calibration set** (1338 cross-app Chinese desktop samples: chat, browsers, Explorer, office docs, players, mail, calendar, terminals, IDEs, system control):

| Head | Accuracy / calibration |
|---|---|
| `action` | **95.9%** (141 / 147) |
| `args` | **95.4%** (144 / 151) |
| `route` @ 0.90 threshold | **precision 0.935 · recall 0.850** |

The heads are trained and evolved from real telemetry: verified skill runs (`outcome=verified`, command name only — no message content, no screenshots) feed `jev-evolve`, gate candidates on action/args/route metrics, and only install a new version (`jev-zh-01b-rN`) when the gates pass. That closed loop — **teach → self-test → replay → collect → retrain → roll out** — is the Recursive Self-Improvement part of CUA-RSI.

> **Open-source in this repo:** `jev/manifest.json` + `jev/heads/*` (release `jev-zh-01b-r41`: the 3 CUA heads + 7 general heads) and a zero-dependency runtime — `cua-rsi jev heads | prompt | decide`. The RWKV-0.1B backbone runs through [rwkv-rsv](https://github.com/cgisky1980/rwkv-rsv) (new `examples/jev_hidden.rs`). The closed-loop training/rollout pipeline (`jev-evolve` + verified Ai00-X telemetry) stays in Ai00-X.

Run the full local decision path yourself — **no manual weight setup needed**:

```bash
# 1. list the bundled heads (model version, labels) — already in jev/heads, no download
cua-rsi jev heads

# 2. optional: pre-download / verify weights + extractor (idempotent, sha256-checked)
cua-rsi jev setup

# 3. score a request; missing weights are auto-downloaded on first run
cua-rsi jev decide --text "打开QQ看看RWKV技术研发群最新消息"
#   [jev] downloading jev_hidden-windows-x86_64.exe (v0.4.0) ...
#   [jev] downloading router-0.1B-int8.st from modelscope.cn ...
#   [jev] downloading vocab.json from modelscope.cn ...
# cua_route   → cua      (100.0%)  other=0.0% cua=100.0%
# cua_action  → read     (100.0%)  read=100.0% write=0.0% control=0.0%
# cua_args    → complete (92.1%)   complete=92.1% missing=7.9%
```

- **Initial JEV heads are bundled** (`jev/heads/*`, `jev/manifest.json`) — nothing to download.
- **RWKV-0.1B weights** (`router-0.1B-int8.st` ≈251 MB + `vocab.json`) are auto-downloaded to `~/.cua/models/rwkv/` from ModelScope → HuggingFace, verified against `model_sha256` / `vocab_sha256` in the manifest.
- **Extractor**: a prebuilt `jev_hidden` binary (Windows x64, sha256-checked) is auto-downloaded to `~/.cua/bin/`; on other platforms build it once from [rwkv-rsv](https://github.com/cgisky1980/rwkv-rsv) (`cargo build --release --example jev_hidden`) and pass `--extractor <path>` or set `CUA_RSI_JEV_EXTRACTOR`.
- Precomputed vectors work too: `cua-rsi jev decide --hidden hidden.json [--json]`.

---

## CUA-RSI vs. the Computer Use crowd

We are not another screenshot agent. **CUA-RSI is the muscle-memory layer that makes CUA agents cheap.** Here is where it sits next to the hottest projects in the space:

| Project | What it is great at | Where CUA-RSI plugs in |
|---|---|---|
| **Claude Computer Use** / **OpenAI CUA (Operator)** / **Gemini 2.5 Computer Use** | General-purpose vision models that can operate unfamiliar desktops out of the box | Let them explore and author a skill **once**; CUA-RSI replays it locally at **~0 cost**. Use them as the **teacher**, not the runtime. |
| **trycua/cua** | Open-source Computer Use driver & agent framework (`cua-driver` is its Rust MCP driver) | CUA-RSI **builds directly on `cua-driver`** — it's our engine. We compile cua's 63-tool catalog (~39K tokens) down to **3 synthetic tools (~3.3K tokens)** plus window skills. **Complement, not replacement.** |
| **UI-TARS** / **OS-level GUI grounding models** | Vision grounding (where is the button?) for custom-drawn UIs | We prefer the **UIA accessibility tree** — no vision tokens, exact element tokens. When a window has an empty UIA tree (Qt/QML, WeChat 4.x…), `window_vision` falls back to the coordinates–screenshot loop on demand. |
| **browser-use** / **Playwright MCP** | Reliable web automation through the DOM | CUA-RSI is for **native desktop apps** (Windows UIA, background delivery, no browser, no DOM). Use both: browser tools for the web, CUA-RSI for the desktop. |
| **Bytebot** / self-hosted desktop agents | Containerized virtual desktops for autonomous workers | CUA-RSI runs on **your real desktop** (your logged-in apps, your windows), with per-window scoped skills instead of a whole-VM agent loop. |
| **CUA-RSI** | Remote-taught, locally-replayed, self-testing window skills with a **RWKV-0.1B local decision brain** | The **skills & thrift layer** on top of any CUA driver / teacher model. |

**Rule of thumb:**
- One-off task on an app you've never touched → use a Computer Use model (Claude, OpenAI CUA, Gemini, cua).
- Task you'll do again, or want cheap and deterministic → save it as a **CUA-RSI skill**.
- Best combo → **frontier model teaches, CUA-RSI replays.**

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
  subgraph HV["⚡ CUA-RSI (local)"]
    P[MCP proxy<br/>3 tools · ~3.3K tokens]
    E[window-cli engine<br/>skills · vm sandbox · versioning]
    D[direct runner<br/>zero LLM]
    J[RWKV-0.1B JEV heads<br/>route · action · args]
    P --> E
    D --> E
    J -.->|local routing & approval tier| P
  end
  E -->|ctx.callTool| C[cua-driver<br/>UIA + input]
  C --> W[🪟 Your desktop apps]
  E -.->|versioned skills| S[(~/.cua/window-cli/apps)]
  E -.->|verified telemetry| EV[jev-evolve<br/>gate → roll out rN]
  EV -.->|retrain| J
```

1. **Proxy** — `cua-rsi mcp` sits between your MCP client and `cua-driver`, exposing only three tools instead of 63:
   - `window_cli` — run a registered per-window command (read → locate → act → verify, one call)
   - `window_cli_save_script` — author / evolve a per-window CLI script (atomic, self-tested, versioned)
   - `window_vision` — screenshot/coordinate fallback for windows with an empty UIA tree, with local grounding (`action:"ground"`, optional candidates carrying `source:"uia"|"ocr"`) and app/window-scoped exemplar memory with TTL eviction (`remember`/`list`/`forget`/`prune`/`export`/`import` on the jev backend)
2. **Skill engine** — per-app manifests + CommonJS scripts run in an isolated `node:vm` (no `require`, no `process`, no `fs`), calling only a whitelisted set of cua-driver tools via `ctx.callTool`.
3. **Direct runner** — `cua-rsi direct` replays a saved command from stdin JSON in a standalone Node process, **zero model calls**.
4. **JEV local brain** — the 0.1B RWKV decision heads route intent, infer action risk, and catch missing args locally before any remote model is touched.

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
    "cua-rsi": {
      "command": "npx",
      "args": ["-y", "github:cgisky1980/CUA-RSI", "mcp"]
    }
  }
}
```

Or clone and point at the binary:

```bash
node bin/cua-rsi.cjs mcp
# optional: --driver /path/to/cua-driver.exe  -- <extra cua-driver args>
```

Then ask your agent things like:

> “Use window_cli to read the unread messages in Notepad / Calculator / Slack, and save a reusable command for next time.”

The first run teaches. Every run after that is a cheap local replay.

### Replay a saved skill with zero LLM calls

```bash
echo '{"command":"recent-messages","args":{"chat":"RWKV"},"pid":1234,"window_id":567890}' \
  | cua-rsi direct
# → {"ok":true,"text":"Alice：..."}
```

### Inspect the skills it has learned

```bash
cua-rsi skills                       # list registered per-window skills
cua-rsi skills inspect notepad       # commands, args, risk, version, usage stats
cua-rsi skills list --json
```

---

## Standalone agent mode: `teach` & `run` (optional providers)

Zero config is still the default: as an MCP server, CUA-RSI borrows the model from your MCP host. If you want a **self-contained CLI agent** without an MCP host, configure two optional **OpenAI-compatible** providers in `~/.cua/config.json` (or env vars):

```jsonc
// ~/.cua/config.json  (path override: CUA_RSI_CONFIG)
{
  "teacher": { "baseUrl": "https://api.deepseek.com/v1", "apiKey": "sk-...", "model": "deepseek-chat" },
  "local":   { "baseUrl": "http://127.0.0.1:11434/v1", "model": "qwen2.5:7b" }
}
```

```bash
# equivalents via environment (env wins over the config file)
export CUA_RSI_TEACHER_BASE_URL=https://api.deepseek.com/v1
export CUA_RSI_TEACHER_API_KEY=sk-...
export CUA_RSI_TEACHER_MODEL=deepseek-chat
export CUA_RSI_LOCAL_BASE_URL=http://127.0.0.1:11434/v1   # Ollama / LM Studio / vLLM ...
export CUA_RSI_LOCAL_MODEL=qwen2.5:7b

cua-rsi config show                    # show effective providers (API keys masked)
cua-rsi teach "打开记事本并读一下内容" --app notepad --json
cua-rsi run "看看记事本里写了什么" --app notepad --json
cua-rsi run "看看记事本里写了什么" --pid 1234 --window-id 567890
cua-rsi run "..." --app notepad --command read-document --args '{}'   # zero-model replay
```

- **`teach`** — the remote teacher explores the target window once and may call `window_cli` / `window_cli_save_script`; saved skills are self-tested and versioned like any other.
- **`run`** — local-first: `--command` replays a registered skill with **zero model calls**; otherwise the local model may only call registered `window_cli` commands and is told to reply `ESCALATE: <reason>` when no skill fits (or if it fails), which automatically escalates to the teacher. `--no-escalate` disables that.
- **Write safety** — write-risk commands are rejected unless you pass `--allow-write` (both in `teach` and `run`).
- **Target window** — pass `--pid` + `--window-id`, or `--app <process>` when it identifies exactly one window (ambiguity lists candidates).
- **Not tied to any vendor** — providers only need an OpenAI-compatible `/chat/completions`; `baseUrl` can be `.../v1` or the full endpoint.
- JEV local routing and weights stay independent: `teach`/`run` work with or without them.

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
- 📊 **Usage stats** — hits, misses and last-used command per app are tracked in `stats.json`, ready for your own evolution loop (this is the RSI feedback signal inside Ai00-X).
- 🧱 **Sandboxed** — scripts run in an isolated `node:vm` with no `require` / `process` / `fs`; only whitelisted `cua-driver` tools are reachable through `ctx.callTool`.

---

## CLI reference

```text
cua-rsi mcp [--driver <path>] [-- <cua-driver args...>]        # stdio MCP server
cua-rsi direct [--driver <path>]                               # replay a skill, zero LLM
cua-rsi skills [list] [--json]                                 # list learned window skills
cua-rsi skills inspect <app> [--json]                          # one skill's commands & stats
cua-rsi jev heads [--json]                                     # bundled JEV 0.1B heads
cua-rsi jev prompt --text <text>                               # exact JEV prompt for extractors
cua-rsi jev decide --text <text> --extractor <bin> [--json]    # score CUA heads locally
cua-rsi jev decide --hidden <file> [--head route|action|args]  # score from a precomputed vector
cua-rsi teach "<task>" [--app <p>] [--pid N] [--window-id N] [--allow-write] [--json]
cua-rsi run "<task>" [--app <p>] [--pid N] [--window-id N] [--command <name>] [--args '<json>'] [--allow-write] [--no-escalate] [--json]
cua-rsi config [show] [--json]                                 # effective teacher/local providers (keys masked)
cua-rsi --help | --version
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
| `CUA_RSI_ALLOW_WRITE=1` | Skip the MCP elicitation approval gate for write commands (trusted local setups only) |
| `CUA_RSI_CONFIG` | Provider config file (default `~/.cua/config.json`) |
| `CUA_RSI_TEACHER_BASE_URL` / `CUA_RSI_TEACHER_API_KEY` / `CUA_RSI_TEACHER_MODEL` | Remote teacher (OpenAI-compatible) for `teach` / escalation |
| `CUA_RSI_LOCAL_BASE_URL` / `CUA_RSI_LOCAL_API_KEY` / `CUA_RSI_LOCAL_MODEL` | Local model (OpenAI-compatible: Ollama, LM Studio, vLLM…) for `run` |
| `CUA_RSI_JEV_HEADS` | Folder of JEV head JSON files (default: bundled `jev/heads/`) |
| `CUA_RSI_MODELS_DIR` | JEV weight cache dir (default `~/.cua/models`, weights under `rwkv/`) |
| `CUA_RSI_BIN_DIR` | `jev_hidden` extractor cache dir (default `~/.cua/bin`) |
| `CUA_RSI_JEV_EXTRACTOR` | Path to the `rwkv-rsv` `jev_hidden` binary for on-the-fly hidden extraction |
| `AI00_CUA_LOCAL_ONLY=1` | Expose only `window_cli` — slim mode for local small models |

---

## Security model

- **This is real computer control.** Skills click, type and send in your logged-in apps. Only install MCP servers you trust.
- **Scoped, not whole-screen** — every skill is bound to a window/app and receives `pid` + `window_id`; targets are resolved through UIA element tokens, not blind screen coordinates.
- **Read before write** — `read` / `navigate` skills replay without prompts. In `cua-rsi mcp`, a `write` command triggers an **MCP elicitation approval prompt** (`allow once?`) before anything executes. Hosts without elicitation support are **denied by default**; set `CUA_RSI_ALLOW_WRITE=1` explicitly if you want blind writes (Ai00-X drives its own approval gate in the UI and bypasses elicitation by design).
- **Self-test attestation** — a skill cannot overwrite a working version unless its self-test passes on the real window.
- **Vision is a last resort** — `window_vision` is for empty-UIA windows only and is never saved as a script.

---

## FAQ

**Is this a Computer Use agent?**
It's the layer underneath one. CUA-RSI doesn't ship a brain; it ships **hands with memory**. Pair it with any MCP agent or teacher model.

**How is it different from Claude Computer Use / OpenAI CUA / Gemini Computer Use?**
They look at pixels and decide every step — powerful, general, and expensive per run. CUA-RSI saves those decisions as deterministic local skills, so repeated tasks cost roughly **zero tokens**.

**How is it different from trycua/cua?**
We're built on it. `cua-driver` is our execution engine; CUA-RSI shrinks its 63-tool catalog to 3 tools and adds a self-testing, versioned skill layer on top.

**How is it different from browser-use / Playwright MCP?**
Those automate websites through the DOM. CUA-RSI automates **native desktop applications** through Windows UIA — no browser required.

**What is the RWKV-0.1B JEV backbone?**
JEV is CUA-RSI's local decision-head stack on a **0.1B RWKV (G1N Int8)** backbone: route (other/cua), action (read/write/control), args (complete/missing) and general routing heads share a single forward pass. It runs locally in milliseconds and is retrained from verified telemetry — 0.1B is small enough to be free, large enough to route accurately.

**Can I run JEV without Ai00-X?**
Yes. The heads and manifest ship in `jev/`. On first `cua-rsi jev decide --text ...` (Windows x64), CUA-RSI auto-downloads the `jev_hidden` extractor and the RWKV-0.1B weights (`router-0.1B-int8.st` + `vocab.json`, ~251 MB) into `~/.cua/`, verified by sha256 from the manifest; `cua-rsi jev setup` pre-fetches them. On macOS/Linux build the extractor once from [rwkv-rsv](https://github.com/cgisky1980/rwkv-rsv) and pass `--extractor`. Or pass your own 768-dim vector with `--hidden`.

**Do I need a GPU or a local model?**
No. Replay is pure Node.js. The JEV brain lives in the Ai00-X runtime and runs on CPU; the backbone engine is open source in [rwkv-rsv](https://github.com/cgisky1980/rwkv-rsv).

**What does RSI mean here?**
Recursive Self-Improvement: each successful run becomes a versioned, self-tested skill; usage stats and failure telemetry feed the next skill iteration and the next JEV head release, so repeated tasks get faster and cheaper over time instead of re-burning tokens.

**Why "CUA-RSI"?**
It says exactly what it is: a **Computer Use Agent** that **recursively self-improves**.

---

## Roadmap

- [x] `cua-rsi skills list / inspect` — catalog CLI for saved skills
- [x] Built-in write-command approval prompt for raw MCP hosts (MCP elicitation)
- [x] Open-source the JEV head runtime + RWKV-0.1B release manifest (`jev/`, `cua-rsi jev`, `rwkv-rsv` `jev_hidden`)
- [x] Standalone `teach` / `run` orchestration with optional OpenAI-compatible teacher/local providers
- [ ] Skill export / import bundles (share a learned skill between agents)
- [ ] First-class macOS / Linux parity as `cua-driver` matures
- [ ] Evolution loop: shadow-evaluate candidate skills, auto-install only on proven gains

---

## More open-source from our stack

CUA-RSI is part of a larger local-first, RWKV-native open-source toolkit:

| Project | What it is |
|---|---|
| **[AI00-X](https://github.com/cgisky1980/AI00-X)** | The desktop AI agent where CUA-RSI was born and battle-tested (Tauri + Rust + llama.cpp). |
| **[rwkv-rsv](https://github.com/cgisky1980/rwkv-rsv)** | RWKV-7 inference engine in Rust (Vulkan compute shaders, fp16 / int8 / any4) — the backbone runtime behind JEV, ships `examples/jev_hidden.rs` for CUA-RSI. |
| **[rwkv-router](https://github.com/cgisky1980/rwkv-router)** | Self-evolving local-first LLM smart router (R0–R3) — the same RSI philosophy, cutting cloud LLM tokens. |
| **[rwkv7-state-embedding](https://github.com/cgisky1980/rwkv7-state-embedding)** | RWKV-7 state semantic embedding framework — the feature representation behind decision heads. |
| **[Qwen-Audio-Jev](https://github.com/cgisky1980/Qwen-Audio-Jev)** | Question-conditioned decision heads for audio — the JEV idea applied to speech. |
| **[ai00-run](https://github.com/cgisky1980/ai00-run)** | Multi-language runtime management and script execution library. |
| **[ai00-ui](https://github.com/cgisky1980/ai00-ui)** | Ai00-X design system: DTCG tokens + React components. |
| **[Qwen3-TTS-Rust](https://github.com/cgisky1980/Qwen3-TTS-Rust)** | High-performance Qwen3-TTS in Rust: streaming, zero-shot voice cloning. |
| **[rwkv-tts-rs](https://github.com/cgisky1980/rwkv-tts-rs)** | RWKV-based text-to-speech in Rust. |
| **[dspark-rwkv](https://github.com/cgisky1980/dspark-rwkv)** | Speculative decoding for RWKV-7 (3.75× speedup on concurrent workloads). |

---

## License

MIT © 2026 CWing — see [LICENSE](LICENSE).

Built on [`cua-driver`](https://github.com/trycua/cua) (trycua/cua). Extracted from and battle-tested inside [**Ai00-X**](https://github.com/cgisky1980/AI00-X).
