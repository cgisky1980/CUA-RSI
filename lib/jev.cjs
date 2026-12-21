'use strict'

/**
 * JEV 0.1B 本地决策头运行时（CUA-RSI 开源部分）。
 *
 * 决策头是对 RWKV-0.1B（G1N Int8）主干 mean-pooled hidden（768 维）的纯线性分类器：
 *   logits = weight · hidden + bias, probabilities = softmax(logits)
 * 头文件随仓库内置（jev/heads/*，清单 jev/manifest.json）；主干权重与提取器按需自动下载并校验
 * sha256（模型/词表哈希取自 manifest：model_sha256 / vocab_sha256）。
 *
 * hidden 向量来源：
 *   1) --hidden <file>（JSON `{ "hidden": [...] }` 或 `[...]`，768 个有限数）
 *   2) 自动下载/缓存的 rwkv-rsv jev_hidden 二进制（CUA_RSI_JEV_EXTRACTOR 可覆盖），
 *      权重缓存于 ~/.cua/models/rwkv/（CUA_RSI_MODELS_DIR 可覆盖；ModelScope → HuggingFace 回退）。
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Readable, Transform } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { spawnSync } = require('node:child_process')

const PKG_ROOT = path.resolve(__dirname, '..')
const PROMPT_PREFIX = "System: Classify the user's request for the desktop assistant. Use any supplied context.\n\nUser: "
const PROMPT_SUFFIX = "\n\nAssistant: {\"label\": \""
const HIDDEN_DIM = 768
const MAX_TOKENS = 512

const BACKBONE_FILE = 'router-0.1B-int8.st'
const VOCAB_FILE = 'vocab.json'
/** 权重公开托管（与 Ai00-X 模型仓库同源）：ModelScope 优先（国内快），HuggingFace 回退。 */
const WEIGHT_HOSTS = [
  'https://modelscope.cn/models/cgisky/Ai00-X/resolve/master/rwkv',
  'https://huggingface.co/cgisky/ai00-x/resolve/main/rwkv',
]
/** rwkv-rsv `jev_hidden` 预编译提取器随 GitHub Release 分发（当前仅 Windows x64）。 */
const EXTRACTOR_RELEASE = 'v0.4.0'
const EXTRACTOR_SHA256 = {
  'windows-x86_64': 'a8adfe305c8d5e51d1aa28502208784169a069f4aba4e4c374f0ccb0e388fece',
}
/** manifest 缺失时的兜底哈希（与 Ai00-X 生产清单 jev-zh-01b-r41 一致）。 */
const FALLBACK_SHA256 = {
  [BACKBONE_FILE]: 'd6f7507f3ab62f8ca66de55e27d37455b7ea739141cc73810ef38b2ac9d5e483',
  [VOCAB_FILE]: 'd0240333485ed4e21265d76a1b053dd3837f56c6f86f3a11202c7452803a6ed0',
}

/** CUA 专用三头（与 Ai00-X jev/mod.rs 的标签顺序一致）。 */
const CUA_HEADS = {
  route: { file: 'island-cua-route-head.json', labels: ['other', 'cua'] },
  action: { file: 'island-cua-action-head.json', labels: ['read', 'write', 'control'] },
  args: { file: 'island-cua-args-head.json', labels: ['complete', 'missing'] },
}

function buildPrompt(text) {
  return `${PROMPT_PREFIX}${String(text ?? '')}${PROMPT_SUFFIX}`
}

function headsDir(env = process.env) {
  if (typeof env.CUA_RSI_JEV_HEADS === 'string' && env.CUA_RSI_JEV_HEADS.trim()) {
    return path.resolve(env.CUA_RSI_JEV_HEADS.trim())
  }
  return path.join(PKG_ROOT, 'jev', 'heads')
}

function manifestPath() {
  return path.join(PKG_ROOT, 'jev', 'manifest.json')
}

function readManifest() {
  try {
    const raw = JSON.parse(fs.readFileSync(manifestPath(), 'utf8'))
    return {
      model_version: raw.model_version || null,
      feature_version: raw.feature_version || null,
      model_sha256: raw.model_sha256 || null,
      vocab_sha256: raw.vocab_sha256 || null,
      files: raw.files && typeof raw.files === 'object' ? Object.keys(raw.files) : [],
    }
  } catch {
    return null
  }
}

function modelsDir(env = process.env) {
  if (typeof env.CUA_RSI_MODELS_DIR === 'string' && env.CUA_RSI_MODELS_DIR.trim()) {
    return path.resolve(env.CUA_RSI_MODELS_DIR.trim())
  }
  return path.join(os.homedir(), '.cua', 'models')
}

function binDir(env = process.env) {
  if (typeof env.CUA_RSI_BIN_DIR === 'string' && env.CUA_RSI_BIN_DIR.trim()) {
    return path.resolve(env.CUA_RSI_BIN_DIR.trim())
  }
  return path.join(os.homedir(), '.cua', 'bin')
}

function weightPaths(env = process.env) {
  const dir = path.join(modelsDir(env), 'rwkv')
  return {
    dir,
    model: path.join(dir, BACKBONE_FILE),
    vocab: path.join(dir, VOCAB_FILE),
  }
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (value >= 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`
  if (value >= 1024) return `${(value / 1024).toFixed(0)} KB`
  return `${value} B`
}

function progressLogger(label) {
  let lastPct = -10
  return (received, total) => {
    if (!total) return
    const pct = Math.floor((received / total) * 100)
    if (pct >= lastPct + 10) {
      lastPct = pct - (pct % 10)
      process.stderr.write(`  ${label}: ${pct}% (${formatBytes(received)} / ${formatBytes(total)})\n`)
    }
  }
}

async function sha256File(file) {
  const hash = crypto.createHash('sha256')
  await pipeline(fs.createReadStream(file), hash)
  return hash.digest('hex')
}

async function fetchToFile(url, dest, { expectedSha256, onProgress, idleTimeoutMs = 30000, totalTimeoutMs = 900000 } = {}) {
  if (typeof fetch !== 'function') {
    throw new Error('Node.js >= 18 (global fetch) is required for auto-download')
  }
  const controller = new AbortController()
  let abortReason = ''
  let idleTimer = null
  const abortWith = reason => {
    if (!abortReason) abortReason = reason
    controller.abort()
  }
  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => abortWith(`no data for ${Math.round(idleTimeoutMs / 1000)}s`), idleTimeoutMs)
  }
  const totalTimer = setTimeout(() => abortWith(`total timeout ${Math.round(totalTimeoutMs / 1000)}s`), totalTimeoutMs)
  const clearTimers = () => {
    clearTimeout(totalTimer)
    if (idleTimer) clearTimeout(idleTimer)
  }
  armIdle()
  let response
  try {
    response = await fetch(url, { redirect: 'follow', signal: controller.signal })
  } catch (error) {
    clearTimers()
    if (abortReason) throw new Error(`download aborted (${abortReason})`)
    const cause = error && error.cause && error.cause.message ? ` (${error.cause.message})` : ''
    throw new Error(`fetch failed: ${error && error.message ? error.message : String(error)}${cause}`)
  }
  if (!response.ok || !response.body) {
    clearTimers()
    throw new Error(`HTTP ${response.status} ${response.statusText || ''} for ${url}`)
  }
  const total = Number(response.headers.get('content-length')) || 0
  const tmp = `${dest}.download`
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.rmSync(tmp, { force: true })
  let received = 0
  const counter = new Transform({
    transform(chunk, _encoding, callback) {
      armIdle()
      received += chunk.length
      if (typeof onProgress === 'function') onProgress(received, total)
      callback(null, chunk)
    },
  })
  try {
    await pipeline(Readable.fromWeb(response.body), counter, fs.createWriteStream(tmp))
    if (expectedSha256) {
      const actual = await sha256File(tmp)
      if (actual !== expectedSha256) {
        throw new Error(`sha256 mismatch for ${path.basename(dest)}: expected ${expectedSha256}, got ${actual}`)
      }
    }
    fs.rmSync(dest, { force: true })
    fs.renameSync(tmp, dest)
  } catch (error) {
    fs.rmSync(tmp, { force: true })
    if (abortReason) throw new Error(`download aborted (${abortReason})`)
    throw error
  } finally {
    clearTimers()
  }
  return dest
}

/** 确保 RWKV-0.1B 权重与词表位于缓存目录（缺失/哈希不符时从 ModelScope → HuggingFace 下载）。 */
async function ensureWeights({ env = process.env, force = false, log = line => process.stderr.write(`${line}\n`) } = {}) {
  const manifest = readManifest() || {}
  const expected = {
    [BACKBONE_FILE]: manifest.model_sha256 || FALLBACK_SHA256[BACKBONE_FILE],
    [VOCAB_FILE]: manifest.vocab_sha256 || FALLBACK_SHA256[VOCAB_FILE],
  }
  const paths = weightPaths(env)
  const targets = { model: BACKBONE_FILE, vocab: VOCAB_FILE }
  const results = {}
  for (const [key, file] of Object.entries(targets)) {
    const dest = paths[key]
    let ok = false
    if (!force && fs.existsSync(dest) && fs.statSync(dest).size > 1024) {
      ok = (await sha256File(dest)) === expected[file]
      if (!ok && log) log(`[jev] ${file} sha256 mismatch, re-downloading`)
    }
    if (!ok) {
      let lastError = null
      for (const base of WEIGHT_HOSTS) {
        const host = new URL(base).host
        try {
          if (log) log(`[jev] downloading ${file} from ${host} ...`)
          await fetchToFile(`${base}/${file}`, dest, {
            expectedSha256: expected[file],
            onProgress: progressLogger(file),
          })
          ok = true
          break
        } catch (error) {
          lastError = error
          if (log) log(`[jev] download failed from ${host}: ${error.message}`)
        }
      }
      if (!ok) {
        throw new Error(`failed to download ${file}: ${lastError ? lastError.message : 'unknown error'}`)
      }
    }
    results[key] = dest
  }
  return results
}

function extractorAssetKey() {
  const osKey = process.platform === 'win32' ? 'windows' : process.platform
  const archKey = process.arch === 'x64' ? 'x86_64' : process.arch
  return `${osKey}-${archKey}`
}

function extractorCachePath(env = process.env) {
  const name = process.platform === 'win32' ? 'jev_hidden.exe' : 'jev_hidden'
  return path.join(binDir(env), name)
}

/** 确保 jev_hidden 提取器可用：环境变量覆盖 → 已缓存预编译二进制 → 从 GitHub Release 下载。 */
async function ensureExtractor({ env = process.env, force = false, log = line => process.stderr.write(`${line}\n`) } = {}) {
  if (typeof env.CUA_RSI_JEV_EXTRACTOR === 'string' && env.CUA_RSI_JEV_EXTRACTOR.trim()) {
    const explicit = path.resolve(env.CUA_RSI_JEV_EXTRACTOR.trim())
    if (!fs.existsSync(explicit)) {
      throw new Error(`CUA_RSI_JEV_EXTRACTOR not found: ${explicit}`)
    }
    return explicit
  }
  const key = extractorAssetKey()
  const expected = EXTRACTOR_SHA256[key]
  const dest = extractorCachePath(env)
  if (!force && fs.existsSync(dest)) {
    if (!expected || (await sha256File(dest)) === expected) return dest
  }
  if (!expected) {
    throw new Error(
      `no prebuilt jev_hidden binary for ${key}; build it from rwkv-rsv (\`cargo build --release --example jev_hidden\`) and pass --extractor <path> or set CUA_RSI_JEV_EXTRACTOR`,
    )
  }
  const asset = `jev_hidden-${key}${process.platform === 'win32' ? '.exe' : ''}`
  const direct = `https://github.com/cgisky1980/CUA-RSI/releases/download/${EXTRACTOR_RELEASE}/${asset}`
  // GitHub 直连在部分网络不可达：镜像前缀与 pack-cua-driver.mjs 保持一致。
  const urls = [direct, `https://ghproxy.net/${direct}`, `https://gh-proxy.com/${direct}`]
  let lastError = null
  for (const url of urls) {
    const host = new URL(url).host
    try {
      if (log) log(`[jev] downloading ${asset} (${EXTRACTOR_RELEASE}) from ${host} ...`)
      await fetchToFile(url, dest, { expectedSha256: expected, onProgress: progressLogger(asset), idleTimeoutMs: 15000, totalTimeoutMs: 90000 })
      lastError = null
      break
    } catch (error) {
      lastError = error
      if (log) log(`[jev] extractor download failed from ${host}: ${error.message}`)
    }
  }
  if (lastError) throw new Error(`failed to download ${asset}: ${lastError.message}`)
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(dest, 0o755)
    } catch {
      // 权限设置失败时保留默认权限，后续执行会给出明确错误。
    }
  }
  return dest
}

function loadHead(filePath) {
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch (error) {
    throw new Error(`cannot read JEV head ${filePath}: ${error && error.message ? error.message : String(error)}`)
  }
  if (!raw || raw.kind !== 'linear') throw new Error(`invalid JEV head (kind must be linear): ${filePath}`)
  const { mean, scale, weight, bias, labels } = raw
  const finite = value => typeof value === 'number' && Number.isFinite(value)
  if (!Array.isArray(labels) || !labels.length) throw new Error(`invalid JEV head labels: ${filePath}`)
  if (!Array.isArray(mean) || mean.length !== HIDDEN_DIM || !mean.every(finite)) throw new Error(`invalid JEV head mean (expect ${HIDDEN_DIM}): ${filePath}`)
  if (!Array.isArray(scale) || scale.length !== HIDDEN_DIM || !scale.every(v => finite(v) && v > 0)) throw new Error(`invalid JEV head scale (expect ${HIDDEN_DIM}): ${filePath}`)
  if (!Array.isArray(weight) || weight.length !== labels.length || !weight.every(row => Array.isArray(row) && row.length === HIDDEN_DIM && row.every(finite))) {
    throw new Error(`invalid JEV head weight (${labels.length}x${HIDDEN_DIM}): ${filePath}`)
  }
  if (!Array.isArray(bias) || bias.length !== labels.length || !bias.every(finite)) throw new Error(`invalid JEV head bias: ${filePath}`)
  return { labels: labels.slice(), weight, bias }
}

function validateHidden(hidden) {
  if (!Array.isArray(hidden) || hidden.length !== HIDDEN_DIM || !hidden.every(v => typeof v === 'number' && Number.isFinite(v))) {
    throw new Error(`hidden vector must be ${HIDDEN_DIM} finite numbers`)
  }
  return hidden
}

function softmax(logits) {
  const max = Math.max(...logits)
  const exps = logits.map(value => Math.exp(value - max))
  const sum = exps.reduce((acc, value) => acc + value, 0)
  return exps.map(value => value / sum)
}

function scoreHead(head, hidden) {
  validateHidden(hidden)
  const logits = head.weight.map((row, index) => {
    let total = head.bias[index]
    for (let i = 0; i < HIDDEN_DIM; i += 1) total += row[i] * hidden[i]
    return total
  })
  if (!logits.every(Number.isFinite)) throw new Error('non-finite logits computed from JEV head')
  const probabilities = softmax(logits)
  let best = 0
  for (let i = 1; i < probabilities.length; i += 1) {
    if (probabilities[i] > probabilities[best]) best = i
  }
  const map = {}
  head.labels.forEach((label, index) => { map[label] = probabilities[index] })
  return { label: head.labels[best], confidence: probabilities[best], probabilities: map }
}

function loadCuaHead(name, dir) {
  const spec = CUA_HEADS[name]
  if (!spec) throw new Error(`unknown CUA head "${name}" (use: route | action | args)`)
  const head = loadHead(path.join(dir || headsDir(), spec.file))
  if (head.labels.length !== spec.labels.length || head.labels.some((label, index) => label !== spec.labels[index])) {
    throw new Error(`JEV head ${spec.file} labels ${JSON.stringify(head.labels)} do not match expected ${JSON.stringify(spec.labels)}`)
  }
  return head
}

function classifyCua(hidden, options = {}) {
  const dir = headsDir(options.env || process.env)
  const out = {}
  for (const name of Object.keys(CUA_HEADS)) out[`cua_${name}`] = scoreHead(loadCuaHead(name, dir), hidden)
  return out
}

function parseHiddenPayload(text) {
  const parsed = JSON.parse(text)
  const hidden = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.hidden) ? parsed.hidden : null
  return validateHidden(hidden)
}

function readHiddenFile(filePath) {
  return parseHiddenPayload(fs.readFileSync(path.resolve(filePath), 'utf8'))
}

/**
 * 提取 hidden：自动解析/下载 jev_hidden 与 RWKV-0.1B 权重（缺失时），
 * prompt 作为 argv[1]，输出一行 JSON `{ "hidden": [...], "tokens": N }`。
 */
async function extractHidden(text, options = {}) {
  const env = options.env || process.env
  const log = options.log || (line => process.stderr.write(`${line}\n`))
  let extractor = options.extractor || env.CUA_RSI_JEV_EXTRACTOR
  if (!extractor) extractor = await ensureExtractor({ env, log })
  let modelPath = env.MODEL_PATH
  let vocabPath = env.VOCAB_JSON
  const haveExplicitWeights = Boolean(modelPath && vocabPath && fs.existsSync(modelPath) && fs.existsSync(vocabPath))
  if (!haveExplicitWeights) {
    const weights = await ensureWeights({ env, log })
    modelPath = modelPath || weights.model
    vocabPath = vocabPath || weights.vocab
  }
  const prompt = buildPrompt(text)
  const result = spawnSync(extractor, [prompt], {
    encoding: 'utf8',
    env: {
      ...env,
      MODEL_PATH: modelPath,
      VOCAB_JSON: vocabPath,
      MAX_TOKENS: env.MAX_TOKENS || String(MAX_TOKENS),
    },
    timeout: options.timeoutMs || 300000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  })
  if (result.error) throw new Error(`hidden extractor failed: ${result.error.message}`)
  if (result.status !== 0) {
    throw new Error(`hidden extractor exited ${result.status}: ${String(result.stderr || '').trim().slice(0, 400)}`)
  }
  const lines = String(result.stdout || '').trim().split(/\r?\n/).filter(Boolean)
  if (!lines.length) throw new Error('hidden extractor produced no output')
  return parseHiddenPayload(lines[lines.length - 1])
}

module.exports = {
  PROMPT_PREFIX,
  PROMPT_SUFFIX,
  HIDDEN_DIM,
  MAX_TOKENS,
  CUA_HEADS,
  BACKBONE_FILE,
  VOCAB_FILE,
  buildPrompt,
  headsDir,
  readManifest,
  modelsDir,
  binDir,
  weightPaths,
  loadHead,
  loadCuaHead,
  scoreHead,
  classifyCua,
  readHiddenFile,
  ensureWeights,
  ensureExtractor,
  extractHidden,
  validateHidden,
  sha256File,
}
