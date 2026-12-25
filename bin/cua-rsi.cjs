#!/usr/bin/env node
'use strict'

/**
 * CUA-RSI CLI — Computer Use Agent with Recursive Self-Improvement.
 *
 * 用法：
 *   cua-rsi mcp [--driver <cua-driver 可执行文件>] [-- <cua-driver args...>]
 *   cua-rsi direct [--driver <cua-driver 可执行文件>]
 *   cua-rsi skills [list] [--json]
 *   cua-rsi skills inspect <app> [--json]
 *   cua-rsi --help | --version
 *
 * 驱动解析顺序：--driver → CUA_DRIVER_PATH → AI00X_CUA_DRIVER → PATH 上的 cua-driver。
 * window-cli 数据目录（保存的脚本/清单）：AI00X_WINDOW_CLI_DIR → CUA_WINDOW_CLI_DIR →
 * DSH_HOME/window-cli → 独立运行时默认 ~/.cua/window-cli。
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const PKG_ROOT = path.resolve(__dirname, '..')
const VERSION = require('../package.json').version

const USAGE = `cua-rsi ${VERSION}
Computer Use Agent with Recursive Self-Improvement.

CUA-RSI is an MCP proxy + deterministic window-CLI runner. It narrows the upstream
cua-driver catalog to three tools (window_cli, window_cli_save_script, window_vision)
and replays saved, self-tested per-window skills locally with zero LLM calls.

Usage:
  cua-rsi mcp [--driver <path>] [-- <cua-driver args...>]
      Run the stdio MCP server (default upstream args: mcp).
      Write-risk commands ask the MCP client for approval via elicitation
      (set CUA_RSI_ALLOW_WRITE=1 to allow writes without approval).
  cua-rsi direct [--driver <path>]
      Read one JSON request from stdin { command, args?, pid?, window_id?, app? },
      replay a saved window skill with no model in the loop; prints one JSON line
      { ok, text|error } to stdout.
  cua-rsi skills [list] [--json]
      List registered per-window skills (built-in + saved in the data dir).
  cua-rsi skills inspect <app> [--json]
      Show commands, args, risk, source version and usage stats for one skill.
  cua-rsi jev heads [--json]
      List the bundled RWKV-0.1B JEV linear heads (route/action/args + general heads).
  cua-rsi jev prompt --text <text>
      Print the exact prompt the JEV backbone expects (for external extractors).
  cua-rsi jev decide [--text <text>] [--hidden <file>] [--head route|action|args] [--extractor <bin>] [--json]
      Score the CUA heads (or one head) over a 768-dim RWKV-0.1B mean-hidden vector.
      --hidden reads { "hidden": [...] } / [...] JSON. With --text (or text) and no
      --hidden, hidden is extracted on the fly: missing RWKV-0.1B weights are
      auto-downloaded to ~/.cua/models/rwkv (sha256-checked, ModelScope -> HF), and
      the jev_hidden extractor is auto-downloaded (Windows x64) or built from rwkv-rsv.
  cua-rsi jev setup [--force]
      Pre-download/verify the JEV weights and extractor (skip / re-download with --force).
  cua-rsi teach "<task>" [--app <process>] [--pid <pid>] [--window-id <id>] [--allow-write] [--json]
      Remote-teacher mode: the configured teacher model (OpenAI-compatible) explores the
      target window once and saves a self-tested skill via window_cli_save_script.
  cua-rsi run "<task>" [--app <process>] [--pid <pid>] [--window-id <id>]
      [--command <name>] [--args '<json>'] [--allow-write] [--no-escalate] [--json]
      Local-first execution: --command replays a registered skill with zero model;
      otherwise the local model tries registered window_cli skills and replies
      "ESCALATE: ..." when it cannot handle the task, which escalates to the teacher.
  cua-rsi config [show] [--json]
      Show effective teacher/local provider configuration (API keys masked).
  cua-rsi visual status [--json]
      Show local visual JEV runtime status (model, memory, OCR).
  cua-rsi visual ground --image <png> --instruction <text> [--target-text <text>]
      [--candidates '<json>'] [--threshold 0.6] [--memory <npz>] [--json]
      Local visual JEV: pick the target control among candidates (or OCR text boxes).
  cua-rsi visual remember --image <png> --target-text <text>
      (--bbox x0,y0,x1,y1 | --box-px x0,y0,x1,y1 | --click x,y [--width 48 --height 48])
      [--instruction <text>] [--source teacher] [--memory <npz>] [--json]
      Store a verified control crop as a visual exemplar (remote-teacher memory; no retrain).
  cua-rsi visual list [--filter <text>] [--limit <n>] [--app <app>] [--window <win>]
      [--stale] [--memory <npz>] [--json]
      List stored visual memory targets (jev backend; vl keeps no exemplar memory).
  cua-rsi visual forget (--target-text <text> | --key <key> | --app <app> | --window <win> | --all)
      [--memory <npz>] [--json]
      Remove matching entries from visual memory.
  cua-rsi visual prune [--ttl-days <n>] [--max-per-name <n>] [--max-exemplars <n>]
      [--app <app>] [--window <win>] [--dry-run] [--memory <npz>] [--json]
      Evict stale (older than TTL) and overflow memory entries.
  cua-rsi visual export --out <npz> [--memory <npz>] [--json]
      Export a copy of the visual memory file.
  cua-rsi visual import --path <npz> [--mode merge|replace] [--memory <npz>] [--json]
      Import visual exemplars (merge dedupes by crop vector within the same key+scope).
  cua-rsi --help | --version

Environment:
  CUA_DRIVER_PATH        Path to the cua-driver executable (takes priority over PATH)
  AI00X_CUA_DRIVER       Same as above (Ai00-X compatible)
  AI00X_WINDOW_CLI_DIR   Data dir for saved window skills & manifests
  CUA_WINDOW_CLI_DIR     Same, for standalone use (default: ~/.cua/window-cli)
  CUA_RSI_ALLOW_WRITE=1  Skip the MCP elicitation approval gate for write commands
  CUA_RSI_CONFIG         Provider config file (default: ~/.cua/config.json)
  CUA_RSI_TEACHER_BASE_URL / CUA_RSI_TEACHER_API_KEY / CUA_RSI_TEACHER_MODEL
                         OpenAI-compatible remote teacher endpoint
  CUA_RSI_LOCAL_BASE_URL / CUA_RSI_LOCAL_API_KEY / CUA_RSI_LOCAL_MODEL
                         OpenAI-compatible local model endpoint (Ollama, LM Studio, vLLM...)
  CUA_RSI_JEV_HEADS      Directory of JEV head JSON files (default: bundled jev/heads)
  CUA_RSI_MODELS_DIR     JEV weight cache dir (default: ~/.cua/models)
  CUA_RSI_BIN_DIR        jev_hidden cache dir (default: ~/.cua/bin)
  CUA_RSI_JEV_EXTRACTOR  Override path to the rwkv-rsv jev_hidden binary
  CUA_RSI_VISUAL_CMD     Full command line for visual_jev_runtime.py --serve (explicit; no uv auto-launch)
  CUA_RSI_VISUAL_SCRIPT  Path to visual_jev_runtime.py (default: sibling client/scripts/... when present)
  CUA_RSI_VISUAL_PYTHON  Explicit Python interpreter for the optional jev visual backend (default vl needs no Python/uv)
  CUA_RSI_VISUAL_VISION_DIR / CUA_RSI_VISUAL_CHECKPOINT / CUA_RSI_VISUAL_MEMORY
                         Visual JEV SigLIP2 dir / fusion checkpoint / exemplar memory npz
  CUA_RSI_VISUAL_THRESHOLD  Default needs-teacher confidence threshold (default 0.6)
  CUA_RSI_VISUAL_MEMORY_TTL_DAYS / CUA_RSI_VISUAL_MEMORY_MAX_EXEMPLARS / CUA_RSI_VISUAL_MEMORY_MAX_PER_NAME
                         Visual memory expiry (default 30 days) and eviction caps (5000 / 8)
  AI00_CUA_LOCAL_ONLY=1  Expose only window_cli (slim mode for local small models)

Prerequisite: cua-driver (from https://github.com/trycua/cua) installed and on PATH,
or passed with --driver / CUA_DRIVER_PATH.
`

function findOnPath(command) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean)
  const win = process.platform === 'win32'
  const exts = win
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').map(ext => ext.trim()).filter(Boolean)
    : ['']
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = win && !path.extname(command) ? path.join(dir, command + ext) : path.join(dir, command)
      try {
        if (fs.statSync(candidate).isFile()) return candidate
      } catch {
        // 继续搜索下一个目录。
      }
    }
  }
  return null
}

function locateDriver(raw) {
  const value = String(raw || '').trim()
  if (!value) return null
  try {
    if (fs.statSync(value).isFile()) return value
  } catch {
    // 不是现成文件路径，按 PATH 命令名解析。
  }
  return findOnPath(value)
}

function resolveDriver(explicit) {
  if (explicit) {
    const found = locateDriver(explicit)
    if (!found) throw new Error(`cua-driver not found: ${explicit}`)
    return found
  }
  for (const envName of ['CUA_DRIVER_PATH', 'AI00X_CUA_DRIVER']) {
    if (!process.env[envName]) continue
    const found = locateDriver(process.env[envName])
    if (found) return found
    throw new Error(`cua-driver not found (from ${envName}): ${process.env[envName]}`)
  }
  const onPath = locateDriver('cua-driver')
  if (onPath) return onPath
  throw new Error(
    'cua-driver executable not found: pass --driver <path> or set CUA_DRIVER_PATH (install it from https://github.com/trycua/cua and put it on PATH)',
  )
}

function parseCommand(argv) {
  const command = argv[0]
  const rest = argv.slice(1)
  const result = { command, driver: '', rest: [], json: false, force: false, allowWrite: false, escalate: true, options: {} }
  let afterSeparator = false
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]
    if (afterSeparator) {
      result.rest.push(token)
      continue
    }
    if (token === '--') {
      afterSeparator = true
      continue
    }
    if (token === '--driver' || token === '-d') {
      const value = rest[i + 1]
      if (!value) throw new Error('--driver requires a path')
      result.driver = value
      i += 1
      continue
    }
    if (token.startsWith('--driver=')) {
      result.driver = token.slice('--driver='.length)
      if (!result.driver) throw new Error('--driver requires a path')
      continue
    }
    const valueOption = /^--(text|hidden|head|extractor|app|pid|window-id|command|args|image|target-text|candidates|threshold|bbox|box-px|click|width|height|instruction|memory|source|max-candidates|path|out|mode|filter|limit|key|window|ttl-days|max-per-name|max-exemplars)(?:=(.*))?$/.exec(token)
    if (valueOption) {
      let value = valueOption[2]
      if (value === undefined) {
        value = rest[i + 1]
        if (value === undefined) throw new Error(`--${valueOption[1]} requires a value`)
        i += 1
      }
      result.options[valueOption[1]] = value
      continue
    }
    if (token === '--json') {
      result.json = true
      continue
    }
    if (token === '--force') {
      result.force = true
      continue
    }
    if (token === '--allow-write') {
      result.allowWrite = true
      continue
    }
    if (token === '--all') {
      result.options.all = true
      continue
    }
    if (token === '--stale') {
      result.options.stale = true
      continue
    }
    if (token === '--dry-run') {
      result.options['dry-run'] = true
      continue
    }
    if (token === '--no-escalate') {
      result.escalate = false
      continue
    }
    if (token === '--help' || token === '-h') {
      process.stdout.write(USAGE)
      process.exit(0)
    }
    if (token === '--version' || token === '-V') {
      process.stdout.write(VERSION + '\n')
      process.exit(0)
    }
    result.rest.push(token)
  }
  return result
}

function standaloneEnv(base) {
  const env = { ...base }
  if (!env.AI00X_WINDOW_CLI_DIR && !env.CUA_WINDOW_CLI_DIR) {
    env.CUA_WINDOW_CLI_DIR = path.join(os.homedir(), '.cua', 'window-cli')
  }
  return env
}

function windowCliDataDir(env) {
  if (typeof env.AI00X_WINDOW_CLI_DIR === 'string' && env.AI00X_WINDOW_CLI_DIR.trim()) return env.AI00X_WINDOW_CLI_DIR.trim()
  if (typeof env.CUA_WINDOW_CLI_DIR === 'string' && env.CUA_WINDOW_CLI_DIR.trim()) return env.CUA_WINDOW_CLI_DIR.trim()
  if (typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim()) return path.join(env.DSH_HOME.trim(), 'window-cli')
  const appData = env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  return path.join(appData, 'Ai00-X', 'dsh', 'window-cli')
}

function formatUsage(command) {
  const args = Array.isArray(command.args) ? command.args : []
  const rendered = args.map(arg => {
    const suffix = arg.required ? '*' : (arg.default !== undefined ? `=${arg.default}` : '?')
    return `${arg.name}${suffix}`
  })
  return rendered.length ? `${command.name} (${rendered.join(', ')})` : command.name
}

function readSkillStats(dir) {
  try {
    const file = path.join(dir, 'stats.json')
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function loadSkills(env) {
  const { createWindowCli } = require(path.join(PKG_ROOT, 'window-cli', 'engine.cjs'))
  const engine = createWindowCli({
    baseDir: path.join(PKG_ROOT, 'window-cli'),
    callUpstream: async () => ({ text: '', isError: false, content: [] }),
    env,
  })
  return [...engine.apps.values()]
}

function skillToJson(app) {
  const source = app.manifest && app.manifest.source ? app.manifest.source : {}
  return {
    id: app.id,
    name: (app.manifest && app.manifest.name) || app.id,
    processes: app.processes || [],
    version: Number(source.version) || 0,
    verified: Boolean(source.verified),
    dir: app.dir,
    commands: [...app.commands.values()].map(command => ({
      name: command.name,
      risk: command.risk || 'read',
      description: command.description || '',
      usage: formatUsage(command),
      args: Array.isArray(command.args) ? command.args : [],
      handler: command.handler || command.name,
    })),
    stats: readSkillStats(app.dir),
  }
}

function formatSkillList(apps, env) {
  const lines = [`Window skills (data: ${windowCliDataDir(env)})`]
  if (!apps.length) {
    lines.push('', 'No window skills registered yet. Teach one through window_cli_save_script (MCP), then list it here.')
    return lines.join('\n')
  }
  for (const app of apps) {
    const source = (app.manifest && app.manifest.source) || {}
    const version = Number(source.version) || 0
    const tags = [version ? `v${version}` : '', source.verified ? 'verified' : ''].filter(Boolean).join(' ')
    const processText = (app.processes || []).join(', ')
    const name = app.manifest && app.manifest.name ? `  — ${app.manifest.name}` : ''
    lines.push('', `${app.id}${tags ? `  ${tags}` : ''}${processText ? `  [${processText}]` : ''}${name}`)
    const commands = [...app.commands.values()]
    if (!commands.length) lines.push('  (no executable commands)')
    for (const command of commands) {
      lines.push(`  ${formatUsage(command).padEnd(32)} ${String(command.risk || 'read').padEnd(8)} ${command.description || ''}`.trimEnd())
    }
  }
  const total = apps.reduce((sum, app) => sum + app.commands.size, 0)
  lines.push('', `${apps.length} app(s), ${total} command(s)`)
  return lines.join('\n')
}

function formatSkillInspect(app) {
  const source = (app.manifest && app.manifest.source) || {}
  const version = Number(source.version) || 0
  const lines = [
    `App: ${app.id}${app.manifest && app.manifest.name ? ` (${app.manifest.name})` : ''}`,
    `Processes: ${(app.processes || []).join(', ') || '(none)'}`,
    `Version: ${version ? `v${version}` : '(unknown)'}${source.verified ? ' verified' : ''}`,
    `Dir: ${app.dir}`,
    '',
    'Commands:',
  ]
  const commands = [...app.commands.values()]
  if (!commands.length) lines.push('  (no executable commands)')
  for (const command of commands) {
    lines.push(`  ${formatUsage(command)}  [${command.risk || 'read'}]`)
    if (command.description) lines.push(`    ${command.description}`)
    const args = Array.isArray(command.args) ? command.args : []
    for (const arg of args) {
      const kind = arg.type || 'string'
      const req = arg.required ? 'required' : (arg.default !== undefined ? `default=${arg.default}` : 'optional')
      lines.push(`    - ${arg.name}: ${kind} (${req})${arg.description ? ` — ${arg.description}` : ''}`)
    }
  }
  const stats = readSkillStats(app.dir)
  if (stats) {
    const last = stats.lastAt ? `, last=${stats.lastCommand || '?'} @ ${new Date(Number(stats.lastAt)).toISOString()}` : ''
    lines.push('', `Stats: calls=${stats.calls || 0} ok=${stats.ok || 0} fails=${stats.fails || 0}${last}`)
    if (stats.lastError) lines.push(`Last error: ${stats.lastError}`)
  }
  return lines.join('\n')
}

function runSkills(args, parsed) {
  const env = standaloneEnv(process.env)
  let apps
  try {
    apps = loadSkills(env)
  } catch (error) {
    process.stderr.write(`cua-rsi: failed to load window skills: ${error && error.message ? error.message : String(error)}\n`)
    process.exit(1)
  }
  const action = args[0] || 'list'
  if (action === 'list') {
    if (parsed.json) {
      process.stdout.write(JSON.stringify({ dataDir: windowCliDataDir(env), apps: apps.map(skillToJson) }, null, 2) + '\n')
    } else {
      process.stdout.write(formatSkillList(apps, env) + '\n')
    }
    return
  }
  if (action === 'inspect') {
    const id = String(args[1] || '').trim()
    if (!id) {
      process.stderr.write('cua-rsi: skills inspect requires an app id\n')
      process.exit(2)
    }
    const app = apps.find(item => item.id === id) || apps.find(item => (item.manifest && item.manifest.name) === id)
    if (!app) {
      process.stderr.write(`cua-rsi: unknown app "${id}" (registered: ${apps.map(item => item.id).join(', ') || 'none'})\n`)
      process.exit(1)
    }
    if (parsed.json) process.stdout.write(JSON.stringify(skillToJson(app), null, 2) + '\n')
    else process.stdout.write(formatSkillInspect(app) + '\n')
    return
  }
  process.stderr.write(`cua-rsi: unknown skills action "${action}" (use: list | inspect <app>)\n`)
  process.exit(2)
}

async function runJev(args, parsed) {
  const jev = require(path.join(PKG_ROOT, 'lib', 'jev.cjs'))
  const action = args[0] || 'heads'
  const options = parsed.options || {}

  if (action === 'heads') {
    const dir = jev.headsDir(process.env)
    const manifest = jev.readManifest()
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(file => file.endsWith('-head.json')).sort() : []
    const heads = files.map(file => {
      try {
        const head = jev.loadHead(path.join(dir, file))
        return { file, name: file.replace(/-head\.json$/, ''), labels: head.labels, dim: jev.HIDDEN_DIM }
      } catch (error) {
        return { file, error: String(error && error.message ? error.message : error) }
      }
    })
    if (parsed.json) {
      process.stdout.write(JSON.stringify({ dir, manifest, heads }, null, 2) + '\n')
      return
    }
    const lines = [`JEV heads (dir: ${dir})`]
    if (manifest) {
      const model = manifest.model_sha256 ? `${manifest.model_sha256.slice(0, 12)}…` : '?'
      lines.push(`Manifest: ${manifest.model_version || '(unknown)'} · feature ${manifest.feature_version || '?'} · model ${model}`)
    }
    for (const head of heads) {
      lines.push(head.error ? `  ${head.file}  INVALID: ${head.error}` : `  ${head.name.padEnd(28)} [${head.labels.join(', ')}]`)
    }
    process.stdout.write(lines.join('\n') + '\n')
    return
  }

  if (action === 'prompt') {
    const text = options.text !== undefined ? options.text : args.slice(1).join(' ')
    if (!String(text || '').trim()) {
      process.stderr.write('cua-rsi: jev prompt requires --text <text>\n')
      process.exit(2)
    }
    process.stdout.write(jev.buildPrompt(text) + '\n')
    return
  }

  if (action === 'setup') {
    try {
      const log = line => process.stderr.write(`${line}\n`)
      const extractor = await jev.ensureExtractor({ force: parsed.force, log })
      const weights = await jev.ensureWeights({ force: parsed.force, log })
      const manifest = jev.readManifest()
      if (parsed.json) {
        process.stdout.write(JSON.stringify({ extractor, weights, manifest }, null, 2) + '\n')
      } else {
        process.stdout.write([
          'JEV ready',
          `  heads: ${manifest && manifest.model_version ? manifest.model_version : '(bundled)'}`,
          `  extractor: ${extractor}`,
          `  model: ${weights.model}`,
          `  vocab: ${weights.vocab}`,
        ].join('\n') + '\n')
      }
    } catch (error) {
      process.stderr.write(`cua-rsi: jev setup failed: ${error && error.message ? error.message : String(error)}\n`)
      process.exit(1)
    }
    return
  }

  if (action === 'decide') {
    const text = options.text !== undefined ? options.text : args.slice(1).join(' ')
    let hidden
    let hiddenSource = 'file'
    if (options.hidden) {
      hidden = jev.readHiddenFile(options.hidden)
    } else {
      if (!String(text || '').trim()) {
        process.stderr.write('cua-rsi: jev decide requires --text <text> when extracting hidden with an extractor\n')
        process.exit(2)
      }
      hidden = await jev.extractHidden(text, { extractor: options.extractor })
      hiddenSource = 'extractor'
    }
    const dir = jev.headsDir(process.env)
    const names = options.head ? [options.head] : ['route', 'action', 'args']
    const results = {}
    for (const name of names) {
      if (!jev.CUA_HEADS[name]) {
        process.stderr.write(`cua-rsi: unknown JEV head "${name}" (use: route | action | args)\n`)
        process.exit(2)
      }
      results[`cua_${name}`] = jev.scoreHead(jev.loadCuaHead(name, dir), hidden)
    }
    if (parsed.json) {
      process.stdout.write(JSON.stringify({ hiddenDim: hidden.length, hiddenSource, manifest: jev.readManifest(), results }, null, 2) + '\n')
      return
    }
    const lines = []
    for (const [key, value] of Object.entries(results)) {
      const probs = Object.entries(value.probabilities).map(([label, p]) => `${label}=${(p * 100).toFixed(1)}%`).join(' ')
      lines.push(`${key.padEnd(11)} → ${value.label.padEnd(8)} (${(value.confidence * 100).toFixed(1)}%)  ${probs}`)
    }
    process.stdout.write(lines.join('\n') + '\n')
    return
  }

  process.stderr.write(`cua-rsi: unknown jev action "${action}" (use: heads | prompt | decide | setup)\n`)
  process.exit(2)
}

function parseNumberList(raw, expected, name) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return undefined
  const list = String(raw).split(/[,\s]+/).filter(Boolean).map(Number)
  if (list.length !== expected || !list.every(Number.isFinite)) {
    throw new Error(`--${name} must be ${expected} numbers (got "${raw}")`)
  }
  return list
}

async function runVisual(args, parsed) {
  const visual = require(path.join(PKG_ROOT, 'lib', 'visual.cjs'))
  const action = args[0] || 'status'
  const options = parsed.options || {}
  const env = { ...process.env }
  if (options.memory) env.CUA_RSI_VISUAL_MEMORY = path.resolve(options.memory)
  try {
    if (action === 'status') {
      const res = await visual.visualStatus({ env })
      if (parsed.json) {
        process.stdout.write(JSON.stringify(res, null, 2) + '\n')
      } else if (res.backend === 'vl') {
        process.stdout.write([
          `Visual VL: url=${res.model.url} healthy=${res.server_healthy} managed=${res.model.managed}`,
          `  model: ${res.model.model || '(external llama-server)'}  profile: ${res.profile || res.model.profile || 'generic'}`,
          `  confidence: ${res.parse_confidence}  threshold: ${res.default_threshold}${res.model.config ? `  config: ${res.model.config}` : ''}`,
        ].join('\n') + '\n')
      } else {
        process.stdout.write([
          `Visual JEV: device=${res.device} features=${res.model.features} checkpoint=${res.model.checkpoint}`,
          `  memory: ${res.memory_exemplars} exemplars / ${res.memory_names} names @ ${res.memory_path}`,
          `  ocr: ${res.ocr_enabled ? 'enabled' : 'disabled'}  threshold: ${res.default_threshold}`,
        ].join('\n') + '\n')
      }
      return
    }
    if (action === 'ground' || action === 'remember') {
      if (!options.image) throw new Error(`visual ${action} requires --image <png>`)
      const imagePath = path.resolve(options.image)
      if (!fs.existsSync(imagePath)) throw new Error(`image not found: ${imagePath}`)
      const instruction = options.instruction || options.text || ''
      const targetText = options['target-text']
      if (action === 'ground') {
        if (!instruction && !targetText) throw new Error('visual ground requires --instruction or --target-text')
        const payload = { image_path: imagePath, instruction: instruction || targetText }
        if (targetText) payload.target_text = targetText
        if (options.candidates) {
          let raw = options.candidates
          if (String(raw).startsWith('@')) raw = fs.readFileSync(String(raw).slice(1), 'utf8')
          payload.candidates = JSON.parse(raw)
        }
        if (options.threshold !== undefined) payload.threshold = Number(options.threshold)
        if (options['max-candidates'] !== undefined) payload.max_candidates = Number(options['max-candidates'])
        if (options.app) payload.app = String(options.app)
        if (options.window) payload.window = String(options.window)
        const res = await visual.visualGround(payload, { env })
        if (parsed.json) {
          process.stdout.write(JSON.stringify(res, null, 2) + '\n')
        } else {
          const backend = res.backend || 'jev'
          const lines = [
            `visual_${backend} ground: selected=${res.selected} confidence=${(res.confidence * 100).toFixed(1)}% margin=${(res.margin * 100).toFixed(1)}% needs_teacher=${res.needs_teacher} threshold=${res.threshold}`,
            `  target="${res.target_text}" bbox_px=[${res.bbox_px.join(', ')}] center_px=[${res.center_px.join(', ')}] screenshot=${res.image_size.join('x')}`,
          ]
          if (res.memory) {
            const scope = res.memory.app || res.memory.window ? ` scope=${res.memory.app || '*'}/${res.memory.window || '*'}` : ''
            lines.push(`  memory: seen=${res.memory.seen} exemplars=${res.memory.exemplars} names=${res.memory.names}${scope}`)
          }
          if (res.vl_bbox) lines.push(`  vl_bbox=[${res.vl_bbox.join(', ')}] elapsed_ms=${res.elapsed_ms} raw="${String(res.raw_response || '').slice(0, 80)}"`)
          for (const cand of res.candidates || []) {
            const src = cand.source ? ` source=${cand.source}` : ''
            lines.push(`  #${cand.index} prob=${(cand.prob * 100).toFixed(1)}% center_px=[${cand.center_px.join(', ')}] bbox_px=[${cand.bbox_px.join(', ')}]${src} text="${String(cand.ocr_text || '').slice(0, 80)}"`)
          }
          process.stdout.write(lines.join('\n') + '\n')
        }
        return
      }
      if (!targetText && !instruction) throw new Error('visual remember requires --target-text (or --instruction)')
      const payload = { image_path: imagePath, target_text: targetText, instruction }
      if (!payload.target_text) delete payload.target_text
      if (options.bbox !== undefined) payload.bbox = parseNumberList(options.bbox, 4, 'bbox')
      if (options['box-px'] !== undefined) payload.box_px = parseNumberList(options['box-px'], 4, 'box-px')
      if (options.click !== undefined) {
        const [x, y] = parseNumberList(options.click, 2, 'click')
        payload.click = { x, y, width: Number(options.width) || 48, height: Number(options.height) || 48 }
      } else if (options.width !== undefined) {
        payload.width = Number(options.width)
      }
      if (options.height !== undefined) payload.height = Number(options.height)
      if (options.source) payload.source = options.source
      if (options.app) payload.app = String(options.app)
      if (options.window) payload.window = String(options.window)
      const res = await visual.visualRemember(payload, { env })
      if (parsed.json) {
        process.stdout.write(JSON.stringify(res, null, 2) + '\n')
      } else if (res.stored === false) {
        process.stdout.write(`visual_${res.backend || 'jev'} remember: target="${res.display}" stored=false (${res.note || 'no-op'})\n`)
      } else {
        process.stdout.write(`visual_${res.backend || 'jev'} remember: target="${res.display}" exemplars_for_name=${res.exemplars_for_name} deduplicated=${res.deduplicated} memory=${res.memory_exemplars} exemplars/${res.memory_names} names @ ${res.memory_path}\n`)
      }
      return
    }
    if (action === 'list') {
      const payload = {}
      if (options.filter !== undefined) payload.filter = options.filter
      if (options.limit !== undefined) payload.limit = Number(options.limit)
      if (options.app) payload.app = String(options.app)
      if (options.window) payload.window = String(options.window)
      if (options.stale) payload.stale = true
      const res = await visual.visualList(payload, { env })
      if (parsed.json) {
        process.stdout.write(JSON.stringify(res, null, 2) + '\n')
      } else if (!res.items || !res.items.length) {
        process.stdout.write(`visual_${res.backend || 'jev'} list: no memory entries (${res.memory_exemplars || 0} exemplars / ${res.memory_names || 0} names${res.memory_stale ? `, stale ${res.memory_stale}` : ''})${res.note ? ` — ${res.note}` : ''}\n`)
      } else {
        const lines = [`visual_${res.backend || 'jev'} list: ${res.total} targets, ${res.memory_exemplars} exemplars / ${res.memory_names} names${res.memory_stale ? ` (stale ${res.memory_stale})` : ''} ttl=${res.ttl_days ?? '?'}d @ ${res.memory_path}`]
        for (const item of res.items) {
          const scope = item.app || item.window ? ` scope=${item.app || '*'}/${item.window || '*'}` : ''
          const stale = item.stale ? ' STALE' : ''
          lines.push(`  ${item.name} [${item.key}]${scope} exemplars=${item.exemplars} uses=${item.uses ?? 0} sources=${(item.sources || []).join(',')}${stale}`)
        }
        process.stdout.write(lines.join('\n') + '\n')
      }
      return
    }
    if (action === 'forget') {
      const payload = {}
      if (options['target-text']) payload.target_text = options['target-text']
      if (options.instruction) payload.instruction = options.instruction
      if (options.key) payload.key = options.key
      if (options.app) payload.app = String(options.app)
      if (options.window) payload.window = String(options.window)
      if (options.all) payload.all = true
      if (!payload.target_text && !payload.instruction && !payload.key && !payload.app && !payload.window && !payload.all) {
        throw new Error('visual forget requires --target-text <text>, --key <key>, --app <app>, --window <win> or --all')
      }
      const res = await visual.visualForget(payload, { env })
      if (parsed.json) {
        process.stdout.write(JSON.stringify(res, null, 2) + '\n')
      } else {
        process.stdout.write(`visual_${res.backend || 'jev'} forget: removed=${res.removed} → memory ${res.memory_exemplars} exemplars / ${res.memory_names} names @ ${res.memory_path}${res.note ? ` (${res.note})` : ''}\n`)
      }
      return
    }
    if (action === 'prune') {
      const payload = {}
      if (options['ttl-days'] !== undefined) payload.ttl_days = Number(options['ttl-days'])
      if (options['max-per-name'] !== undefined) payload.max_per_name = Number(options['max-per-name'])
      if (options['max-exemplars'] !== undefined) payload.max_exemplars = Number(options['max-exemplars'])
      if (options.app) payload.app = String(options.app)
      if (options.window) payload.window = String(options.window)
      if (options['dry-run']) payload.dry_run = true
      const res = await visual.visualPrune(payload, { env })
      if (parsed.json) {
        process.stdout.write(JSON.stringify(res, null, 2) + '\n')
      } else if (res.note) {
        process.stdout.write(`visual_${res.backend || 'jev'} prune: ${res.note}\n`)
      } else {
        process.stdout.write(`visual_${res.backend || 'jev'} prune: removed=${res.removed} (stale=${res.removed_stale} overflow=${res.removed_overflow})${res.dry_run ? ' [dry-run]' : ''} → memory ${res.memory_exemplars} exemplars / ${res.memory_names} names @ ${res.memory_path}\n`)
      }
      return
    }
    if (action === 'export') {
      const out = options.out || options.path
      if (!out) throw new Error('visual export requires --out <npz>')
      const res = await visual.visualExport({ path: path.resolve(String(out)) }, { env })
      if (parsed.json) {
        process.stdout.write(JSON.stringify(res, null, 2) + '\n')
      } else {
        process.stdout.write(`visual_${res.backend || 'jev'} export: ${res.memory_exemplars} exemplars / ${res.memory_names} names → ${res.path}\n`)
      }
      return
    }
    if (action === 'import') {
      if (!options.path) throw new Error('visual import requires --path <npz>')
      const payload = { path: path.resolve(String(options.path)) }
      if (options.mode) payload.mode = String(options.mode)
      const res = await visual.visualImport(payload, { env })
      if (parsed.json) {
        process.stdout.write(JSON.stringify(res, null, 2) + '\n')
      } else {
        process.stdout.write(`visual_${res.backend || 'jev'} import: mode=${res.mode} added=${res.added} skipped=${res.skipped} → memory ${res.memory_exemplars} exemplars / ${res.memory_names} names @ ${res.memory_path}\n`)
      }
      return
    }
    throw new Error(`unknown visual action "${action}" (use: status | ground | remember | list | forget | prune | export | import)`)
  } catch (error) {
    const message = error && error.message ? error.message : String(error)
    if (parsed.json) process.stdout.write(JSON.stringify({ ok: false, error: message }, null, 2) + '\n')
    process.stderr.write(`cua-rsi: visual ${action} failed: ${message}\n`)
    process.exitCode = 1
  } finally {
    visual.shutdown()
  }
}

function runConfig(args, parsed) {
  const { loadConfig, providerReady, redact } = require(path.join(PKG_ROOT, 'lib', 'config.cjs'))
  const action = args[0] || 'show'
  if (action !== 'show') {
    process.stderr.write(`cua-rsi: unknown config action "${action}" (use: show)\n`)
    process.exit(2)
  }
  let config
  try {
    config = loadConfig(process.env)
  } catch (error) {
    process.stderr.write(`cua-rsi: ${error && error.message ? error.message : String(error)}\n`)
    process.exit(1)
  }
  const view = {
    configPath: config.configPath,
    exists: config.exists,
    teacher: { ...redact(config.teacher), ready: providerReady(config.teacher) },
    local: { ...redact(config.local), ready: providerReady(config.local) },
  }
  if (parsed.json) {
    process.stdout.write(JSON.stringify(view, null, 2) + '\n')
    return
  }
  const line = provider => provider.ready
    ? `ready  baseUrl=${provider.baseUrl}  model=${provider.model}  apiKey=${provider.apiKey || '(none)'}`
    : 'not configured'
  process.stdout.write([
    `Config file: ${view.configPath} (${view.exists ? 'found' : 'missing'})`,
    `teacher: ${line(view.teacher)}`,
    `local:   ${line(view.local)}`,
    'Configure via env (CUA_RSI_TEACHER_BASE_URL / API_KEY / MODEL, CUA_RSI_LOCAL_BASE_URL / API_KEY / MODEL) or ~/.cua/config.json',
  ].join('\n') + '\n')
}

async function runOrchestration(command, args, parsed) {
  const { loadConfig, providerReady } = require(path.join(PKG_ROOT, 'lib', 'config.cjs'))
  const { createDriverClient, resolveTarget, orchestrate } = require(path.join(PKG_ROOT, 'lib', 'agent.cjs'))
  const options = parsed.options || {}
  const task = args.join(' ').trim()
  if (command === 'teach' && !task) {
    process.stderr.write('cua-rsi: teach requires a task string\n')
    process.exit(2)
  }
  if (command === 'run' && !task && !options.command) {
    process.stderr.write('cua-rsi: run requires a task string (or --command <name> for direct replay)\n')
    process.exit(2)
  }
  let commandArgs = {}
  if (options.args !== undefined) {
    if (!options.command) {
      process.stderr.write('cua-rsi: --args requires --command\n')
      process.exit(2)
    }
    try {
      commandArgs = JSON.parse(options.args)
    } catch (error) {
      process.stderr.write(`cua-rsi: --args is not valid JSON: ${error.message}\n`)
      process.exit(2)
    }
    if (!commandArgs || typeof commandArgs !== 'object' || Array.isArray(commandArgs)) {
      process.stderr.write('cua-rsi: --args must be a JSON object\n')
      process.exit(2)
    }
  }
  let config
  try {
    config = loadConfig(process.env)
  } catch (error) {
    process.stderr.write(`cua-rsi: ${error.message}\n`)
    process.exit(1)
  }
  if (command === 'teach' && !providerReady(config.teacher)) {
    process.stderr.write('cua-rsi: teacher provider not configured: set CUA_RSI_TEACHER_BASE_URL / CUA_RSI_TEACHER_API_KEY / CUA_RSI_TEACHER_MODEL (or teacher in ~/.cua/config.json); run `cua-rsi config show`\n')
    process.exit(2)
  }
  if (command === 'run' && !options.command && !providerReady(config.local) && !providerReady(config.teacher)) {
    process.stderr.write('cua-rsi: no provider configured: set teacher/local env vars or ~/.cua/config.json, or pass --command <name> for zero-model replay; run `cua-rsi config show`\n')
    process.exit(2)
  }
  let driverPath
  try {
    driverPath = resolveDriver(parsed.driver)
  } catch (error) {
    process.stderr.write(`cua-rsi: ${error.message}\n`)
    process.exit(2)
  }
  const env = standaloneEnv(process.env)
  const driver = createDriverClient({ driver: driverPath, env })
  let target
  try {
    await driver.init()
    target = await resolveTarget({
      driver,
      pid: options.pid,
      windowId: options['window-id'],
      app: options.app,
    })
    const result = await orchestrate({
      action: command,
      task,
      config,
      driver,
      env,
      target,
      command: options.command,
      commandArgs,
      allowWrite: parsed.allowWrite,
      escalate: parsed.escalate,
      log: line => process.stderr.write(`${line}\n`),
    })
    if (parsed.json) {
      process.stdout.write(JSON.stringify({
        ok: true,
        action: command,
        mode: result.mode,
        escalated: Boolean(result.escalated),
        target,
        answer: result.answer,
        steps: result.steps,
      }, null, 2) + '\n')
    } else {
      process.stdout.write(`${result.answer}${result.answer && !result.answer.endsWith('\n') ? '\n' : ''}`)
    }
  } catch (error) {
    const message = error && error.message ? error.message : String(error)
    if (parsed.json) process.stdout.write(JSON.stringify({ ok: false, action: command, error: message }, null, 2) + '\n')
    process.stderr.write(`cua-rsi: ${message}\n`)
    process.exitCode = 1
  } finally {
    driver.close()
  }
}

function runEntry(script, driverArgs, driver, base) {
  const child = spawn(process.execPath, [script, driver, ...driverArgs], {
    stdio: 'inherit',
    windowsHide: true,
    env: standaloneEnv(base),
  })
  child.on('error', error => {
    process.stderr.write(`cua-rsi: ${String(error && error.message ? error.message : error)}\n`)
    process.exit(1)
  })
  child.on('exit', (code, signal) => {
    if (signal) process.exit(1)
    process.exit(code == null ? 1 : code)
  })
}

async function main() {
  const argv = process.argv.slice(2)
  if (!argv.length || argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(USAGE)
    process.exit(argv.length ? 0 : 1)
  }
  if (argv[0] === '--version' || argv[0] === '-V') {
    process.stdout.write(VERSION + '\n')
    return
  }
  let parsed
  try {
    parsed = parseCommand(argv)
  } catch (error) {
    process.stderr.write(`cua-rsi: ${error.message}\n`)
    process.exit(2)
  }
  const { command, driver: explicitDriver, rest } = parsed
  if (command === 'skills') {
    runSkills(rest, parsed)
    return
  }
  if (command === 'jev') {
    await runJev(rest, parsed)
    return
  }
  if (command === 'config') {
    runConfig(rest, parsed)
    return
  }
  if (command === 'visual') {
    await runVisual(rest, parsed)
    return
  }
  if (command === 'teach' || command === 'run') {
    await runOrchestration(command, rest, parsed)
    return
  }
  if (command !== 'mcp' && command !== 'direct') {
    process.stderr.write(`cua-rsi: unknown command "${command}"\n\n${USAGE}`)
    process.exit(2)
  }
  let driver
  try {
    driver = resolveDriver(explicitDriver)
  } catch (error) {
    process.stderr.write(`cua-rsi: ${error.message}\n`)
    process.exit(2)
  }
  if (command === 'mcp') {
    const childEnv = standaloneEnv(process.env)
    if (childEnv.CUA_RSI_ALLOW_WRITE !== '1' && childEnv.CUA_RSI_WRITE_APPROVAL === undefined) {
      childEnv.CUA_RSI_WRITE_APPROVAL = '1'
    }
    runEntry(path.join(PKG_ROOT, 'index.cjs'), rest.length ? rest : ['mcp'], driver, childEnv)
    return
  }
  runEntry(path.join(PKG_ROOT, 'window-cli', 'direct-runner.cjs'), rest.length ? rest : ['mcp'], driver, process.env)
}

main().catch(error => {
  process.stderr.write(`cua-rsi: ${error && error.message ? error.message : String(error)}\n`)
  process.exit(1)
})
