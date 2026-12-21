'use strict'

/**
 * CUA-RSI 可选 provider 配置（teacher / local）。
 *
 * 默认不需要任何配置（通过 MCP 宿主提供模型）；独立使用 `cua-rsi teach` / `cua-rsi run`
 * 时可配置两个 OpenAI-compatible 端点：
 *   ~/.cua/config.json（CUA_RSI_CONFIG 可覆盖路径）
 *   {
 *     "teacher": { "baseUrl": "https://api.deepseek.com/v1", "apiKey": "sk-...", "model": "deepseek-chat" },
 *     "local":   { "baseUrl": "http://127.0.0.1:11434/v1", "model": "qwen2.5:7b" }
 *   }
 * 环境变量优先于配置文件：
 *   CUA_RSI_TEACHER_BASE_URL / CUA_RSI_TEACHER_API_KEY / CUA_RSI_TEACHER_MODEL
 *   CUA_RSI_LOCAL_BASE_URL   / CUA_RSI_LOCAL_API_KEY   / CUA_RSI_LOCAL_MODEL
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function configPath(env = process.env) {
  if (typeof env.CUA_RSI_CONFIG === 'string' && env.CUA_RSI_CONFIG.trim()) {
    return path.resolve(env.CUA_RSI_CONFIG.trim())
  }
  return path.join(os.homedir(), '.cua', 'config.json')
}

function readConfigFile(env) {
  const file = configPath(env)
  try {
    if (!fs.existsSync(file)) return {}
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    return raw && typeof raw === 'object' ? raw : {}
  } catch (error) {
    throw new Error(`invalid config file ${file}: ${error && error.message ? error.message : String(error)}`)
  }
}

function pickProvider(env, fileConfig, name) {
  const section = fileConfig && typeof fileConfig[name] === 'object' && fileConfig[name] ? fileConfig[name] : {}
  const upper = name.toUpperCase()
  const pick = (envKey, ...fileKeys) => {
    if (typeof env[envKey] === 'string' && env[envKey].trim()) return env[envKey].trim()
    for (const key of fileKeys) {
      if (typeof section[key] === 'string' && section[key].trim()) return section[key].trim()
    }
    return ''
  }
  return {
    name,
    baseUrl: pick(`CUA_RSI_${upper}_BASE_URL`, 'baseUrl', 'base_url', 'url'),
    apiKey: pick(`CUA_RSI_${upper}_API_KEY`, 'apiKey', 'api_key', 'key'),
    model: pick(`CUA_RSI_${upper}_MODEL`, 'model'),
  }
}

/** OpenAI-compatible 端点：允许直接给完整 /chat/completions 或只给 base（如 https://api.openai.com/v1）。 */
function chatEndpoint(baseUrl) {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed
  return `${trimmed}/chat/completions`
}

function loadConfig(env = process.env) {
  const file = readConfigFile(env)
  const teacher = pickProvider(env, file, 'teacher')
  const local = pickProvider(env, file, 'local')
  return { configPath: configPath(env), exists: fs.existsSync(configPath(env)), teacher, local }
}

function providerReady(provider) {
  return Boolean(provider && provider.baseUrl && provider.model)
}

function redact(provider) {
  if (!provider) return provider
  return { ...provider, apiKey: provider.apiKey ? '***' : '' }
}

module.exports = { configPath, chatEndpoint, loadConfig, providerReady, redact }
