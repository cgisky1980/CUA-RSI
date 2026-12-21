#!/usr/bin/env node
'use strict'

/**
 * CUA-RSI CLI — Computer Use Agent with Recursive Self-Improvement.
 *
 * 用法：
 *   cua-rsi mcp [--driver <cua-driver 可执行文件>] [-- <cua-driver args...>]
 *   cua-rsi direct [--driver <cua-driver 可执行文件>]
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
  cua-rsi direct [--driver <path>]
      Read one JSON request from stdin { command, args?, pid?, window_id?, app? },
      replay a saved window skill with no model in the loop; prints one JSON line
      { ok, text|error } to stdout.
  cua-rsi --help | --version

Environment:
  CUA_DRIVER_PATH        Path to the cua-driver executable (takes priority over PATH)
  AI00X_CUA_DRIVER       Same as above (Ai00-X compatible)
  AI00X_WINDOW_CLI_DIR   Data dir for saved window skills & manifests
  CUA_WINDOW_CLI_DIR     Same, for standalone use (default: ~/.cua/window-cli)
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
  let driver = ''
  const trailing = []
  let afterSeparator = false
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]
    if (afterSeparator) {
      trailing.push(token)
      continue
    }
    if (token === '--') {
      afterSeparator = true
      continue
    }
    if (token === '--driver' || token === '-d') {
      const value = rest[i + 1]
      if (!value) throw new Error('--driver requires a path')
      driver = value
      i += 1
      continue
    }
    if (token.startsWith('--driver=')) {
      driver = token.slice('--driver='.length)
      if (!driver) throw new Error('--driver requires a path')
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
    trailing.push(token)
  }
  return { command, driver, trailing }
}

function standaloneEnv(base) {
  const env = { ...base }
  if (!env.AI00X_WINDOW_CLI_DIR && !env.CUA_WINDOW_CLI_DIR) {
    env.CUA_WINDOW_CLI_DIR = path.join(os.homedir(), '.cua', 'window-cli')
  }
  return env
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

function main() {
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
  const { command, driver: explicitDriver, trailing } = parsed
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
    runEntry(path.join(PKG_ROOT, 'index.cjs'), trailing.length ? trailing : ['mcp'], driver, process.env)
    return
  }
  runEntry(path.join(PKG_ROOT, 'window-cli', 'direct-runner.cjs'), trailing.length ? trailing : ['mcp'], driver, process.env)
}

main()
