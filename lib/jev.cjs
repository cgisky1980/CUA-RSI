'use strict'

/**
 * JEV 0.1B 本地决策头运行时（CUA-RSI 开源部分）。
 *
 * 决策头是对 RWKV-0.1B（G1N Int8）主干 mean-pooled hidden（768 维）的纯线性分类器：
 *   logits = weight · hidden + bias, probabilities = softmax(logits)
 * 头文件由 Ai00-X 的进化管线训练并导出（kind=linear，weight/bias 已折入标准化与温度）。
 *
 * 本模块不包含 RWKV 主干推理：hidden 向量可以来自：
 *   1) --hidden <file>（JSON `{ "hidden": [...] }` 或 `[...]`，768 个有限数）
 *   2) CUA_RSI_JEV_EXTRACTOR 指向的 rwkv-rsv 示例二进制（jev_hidden），stdin/argv 传 prompt，
 *      输出一行 JSON `{ "hidden": [...], "tokens": N }`
 */
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const PKG_ROOT = path.resolve(__dirname, '..')
const PROMPT_PREFIX = "System: Classify the user's request for the desktop assistant. Use any supplied context.\n\nUser: "
const PROMPT_SUFFIX = "\n\nAssistant: {\"label\": \""
const HIDDEN_DIM = 768
const MAX_TOKENS = 512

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

/** 调用外部 hidden 提取器（rwkv-rsv jev_hidden）：prompt 作为 argv[1]，输出一行 JSON。 */
function extractHidden(text, options = {}) {
  const env = options.env || process.env
  const extractor = options.extractor || env.CUA_RSI_JEV_EXTRACTOR
  if (!extractor) {
    throw new Error(
      'no hidden source: pass --hidden <file> (768-dim JSON vector) or set CUA_RSI_JEV_EXTRACTOR to the rwkv-rsv jev_hidden binary',
    )
  }
  const prompt = buildPrompt(text)
  const result = spawnSync(extractor, [prompt], {
    encoding: 'utf8',
    env,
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
  buildPrompt,
  headsDir,
  readManifest,
  loadHead,
  loadCuaHead,
  scoreHead,
  classifyCua,
  readHiddenFile,
  extractHidden,
  validateHidden,
}
