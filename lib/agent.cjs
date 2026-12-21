'use strict'

/**
 * CUA-RSI 独立编排：远端教师（teach）与本地优先执行（run）。
 *
 * - 不内置任何写死的厂商地址：只认 OpenAI-compatible `/chat/completions`（见 lib/config.cjs）。
 * - teach：远端/教师模型通过 window_cli + window_cli_save_script 探索并沉淀技能。
 * - run：优先本地模型只调用已注册的 window_cli 命令；无解时（ESCALATE）才升级到 teacher。
 * - 写风险命令默认拒绝，只有显式 `--allow-write` 才放行（由引擎 authorize 钩子统一把关）。
 */
const path = require('node:path')
const { spawn } = require('node:child_process')
const { createWindowCli, parseWindowLines } = require('../window-cli/engine.cjs')
const { chatEndpoint, providerReady } = require('./config.cjs')
const visual = require('./visual.cjs')

const PKG_ROOT = path.resolve(__dirname, '..')
const VERSION = require('../package.json').version

function createDriverClient({ driver, driverArgs = ['mcp'], env = process.env }) {
  const child = spawn(driver, driverArgs, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env })
  let buffer = ''
  let stderrTail = ''
  let nextId = 1
  const pending = new Map()

  child.stderr.on('data', chunk => {
    stderrTail = `${stderrTail}${String(chunk)}`.slice(-2000)
  })
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (!line) continue
      let message
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (message && message.id != null && pending.has(message.id)) {
        const entry = pending.get(message.id)
        pending.delete(message.id)
        clearTimeout(entry.timer)
        if (message.error) entry.reject(new Error(message.error.message || JSON.stringify(message.error)))
        else entry.resolve(message.result)
      }
    }
  })
  const failPending = error => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
    pending.clear()
  }
  child.on('exit', code => {
    failPending(new Error(`cua-driver exited (${code})${stderrTail.trim() ? `: ${stderrTail.trim().slice(0, 200)}` : ''}`))
  })
  child.on('error', error => failPending(new Error(`cannot start cua-driver: ${error.message}`)))

  function rpc(method, params, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const id = nextId
      nextId += 1
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`cua-driver ${method} timed out`))
      }, timeoutMs)
      pending.set(id, { resolve, reject, timer })
      if (child.stdin.destroyed) {
        pending.delete(id)
        clearTimeout(timer)
        reject(new Error('cua-driver connection closed'))
        return
      }
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }

  async function init() {
    await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'cua-rsi-agent', version: VERSION },
    })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  }

  async function callTool(name, args, timeoutMs = 60000) {
    const result = await rpc('tools/call', { name, arguments: args && typeof args === 'object' ? args : {} }, timeoutMs)
    const content = Array.isArray(result && result.content) ? result.content : []
    const text = content
      .filter(item => item && item.type === 'text' && typeof item.text === 'string')
      .map(item => item.text)
      .join('\n')
    const isError = Boolean(result && result.isError) || content.some(item => item && item.isError === true)
    return { text, isError, content }
  }

  function close() {
    try {
      child.kill()
    } catch {
      // 进程可能已退出。
    }
  }

  return { init, callTool, close }
}

/** 解析目标窗口：显式 pid+window_id 优先，否则 list_windows（可按 --app / --pid 过滤）唯一确定。 */
async function resolveTarget({ driver, pid, windowId, app }) {
  const requestedPid = Number(pid) || 0
  const requestedWin = Number(windowId) || 0
  const wantApp = String(app || '').trim()
  if (requestedPid > 0 && requestedWin > 0) {
    let title = ''
    let processName = wantApp
    try {
      const listed = await driver.callTool('list_windows', { pid: requestedPid })
      const windows = parseWindowLines(listed.text)
      const hit = windows.find(item => item.pid === requestedPid && item.windowId === requestedWin)
        || windows.find(item => item.pid === requestedPid)
      if (hit) {
        title = hit.title || ''
        processName = processName || hit.app || ''
      }
    } catch {
      // 列表失败不阻塞显式 pid/window_id。
    }
    return {
      pid: requestedPid,
      windowId: requestedWin,
      app: wantApp || processName,
      processName,
      title,
    }
  }
  const listed = await driver.callTool('list_windows', wantApp ? { app: wantApp } : {})
  if (listed.isError) throw new Error(`list_windows failed: ${listed.text.slice(0, 300)}`)
  let windows = parseWindowLines(listed.text).filter(item => item.windowId > 0)
  if (requestedPid > 0) windows = windows.filter(item => item.pid === requestedPid)
  if (!windows.length) {
    throw new Error('no target window found; pass --pid <pid> --window-id <id>, or --app <process>')
  }
  const visible = windows.filter(item => !item.offScreen)
  const chosen = windows.length === 1 ? windows[0] : (visible.length === 1 ? visible[0] : null)
  if (!chosen) {
    const candidates = windows.slice(0, 12)
      .map(item => `  pid=${item.pid} window_id=${item.windowId} app=${item.app} title="${item.title}"`)
      .join('\n')
    throw new Error(`multiple windows match; specify --pid and --window-id:\n${candidates}`)
  }
  return {
    pid: chosen.pid,
    windowId: chosen.windowId,
    app: wantApp || chosen.app,
    processName: chosen.app,
    title: chosen.title || '',
  }
}

async function chatCompletion(provider, { messages, tools, temperature = 0, timeoutMs = 180000 }) {
  const endpoint = chatEndpoint(provider.baseUrl)
  if (!endpoint) throw new Error(`provider ${provider.name} has no baseUrl configured`)
  if (!provider.model) throw new Error(`provider ${provider.name} has no model configured`)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const headers = { 'Content-Type': 'application/json' }
    if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`
    const body = { model: provider.model, messages, temperature }
    if (Array.isArray(tools) && tools.length) {
      body.tools = tools
      body.tool_choice = 'auto'
    }
    let response
    try {
      response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal })
    } catch (error) {
      const cause = error && error.cause && error.cause.message ? ` (${error.cause.message})` : ''
      throw new Error(`${provider.name} request failed: ${error && error.message ? error.message : String(error)}${cause}`)
    }
    const text = await response.text()
    if (!response.ok) throw new Error(`${provider.name} HTTP ${response.status}: ${text.slice(0, 400)}`)
    let payload
    try {
      payload = JSON.parse(text)
    } catch {
      throw new Error(`${provider.name} returned non-JSON: ${text.slice(0, 200)}`)
    }
    const message = payload && payload.choices && payload.choices[0] && payload.choices[0].message
    if (!message) throw new Error(`${provider.name} returned no message: ${text.slice(0, 200)}`)
    if (!message.tool_calls && message.function_call) {
      message.tool_calls = [{ id: `call_${Date.now()}`, type: 'function', function: message.function_call }]
    }
    if (Array.isArray(message.content)) {
      message.content = message.content.map(part => (part && typeof part.text === 'string' ? part.text : '')).join('')
    }
    return message
  } finally {
    clearTimeout(timer)
  }
}

function makeAuthorize({ allowWrite, log }) {
  return async info => {
    if (info.risk !== 'write') return
    if (!allowWrite) {
      throw new Error(`write command ${info.app}.${info.command} requires explicit --allow-write`)
    }
    if (log) log(`[approve] allowing write command ${info.app}.${info.command} (--allow-write)`)
  }
}

function createEngine({ env, driver, authorize, log }) {
  return createWindowCli({
    baseDir: path.join(PKG_ROOT, 'window-cli'),
    callUpstream: (name, args) => driver.callTool(name, args),
    env,
    authorize,
    log,
  })
}

function windowCliTool(engine) {
  return {
    type: 'function',
    function: {
      name: 'window_cli',
      description: engine.describeTool(),
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          args: { type: 'object', additionalProperties: true },
          pid: { type: 'integer' },
          window_id: { type: 'integer' },
          app: { type: 'string' },
        },
        required: ['command'],
      },
    },
  }
}

function windowCliSaveTool(engine) {
  return {
    type: 'function',
    function: {
      name: 'window_cli_save_script',
      description: engine.describeSaveTool(),
      parameters: {
        type: 'object',
        properties: {
          pid: { type: 'integer' },
          window_id: { type: 'integer' },
          id: { type: 'string' },
          name: { type: 'string' },
          instruction: { type: 'string' },
          windowClasses: { type: 'array', items: { type: 'string' } },
          commands: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                risk: { type: 'string', enum: ['read', 'navigate', 'write'] },
                description: { type: 'string' },
                usage: { type: 'string' },
                handler: { type: 'string' },
                args: { type: 'array', items: { type: 'object', additionalProperties: true } },
              },
              required: ['name'],
            },
          },
          script: { type: 'string' },
          run: {
            type: 'object',
            properties: { command: { type: 'string' }, args: { type: 'object', additionalProperties: true } },
            required: ['command'],
          },
        },
        required: ['commands', 'script'],
      },
    },
  }
}

function teacherPrompt(target) {
  return [
    "You are CUA-RSI's teacher: operate ONE Windows desktop window by choosing the right window_cli tools.",
    `Target window: pid=${target.pid}, window_id=${target.windowId}${target.title ? `, title="${target.title}"` : ''}${target.processName ? `, process=${target.processName}` : ''}. Always pass pid=${target.pid} and window_id=${target.windowId} (and app only if a registered app id is known).`,
    'Rules:',
    '- If a registered window_cli command already fits the task, call it directly — do not inspect first and do not save a duplicate.',
    '- Otherwise inspect with window_cli {command:"inspect", args:{query:"..."} or args:{pane:"..."}} (never a bare inspect; 1-2 focused calls max).',
    '- If no command fits, use window_cli_save_script ONCE: write ONE complete parameterized CommonJS script. Read/navigate commands MUST include run:{command,args} self-test; write scripts are saved without run and require approval when invoked. Reuse high-level ctx helpers (ctx.openConversation, ctx.paneMessages, ctx.sendChatMessage, ctx.clickText, ctx.readTree, ctx.parseTree, ctx.tokenOf, ctx.visualGround); never use raw screenshot x/y coordinates when a UIA token exists.',
    '- VISUAL FALLBACK (empty/unusable UIA or custom-drawn windows): window_vision {action:"ground", instruction:"..."} runs the local visual JEV (SigLIP2 + visual exemplar memory + OCR + geometry) and returns ranked candidates with center_px/bbox_px/confidence/needs_teacher. If confidence is sufficient, click center_px via window_vision {action:"click", x, y} and verify with a fresh screenshot/inspect/ground. After a verified successful click on a control, call window_vision {action:"remember", target_text:"<control name>", box_px:[x0,y0,x1,y1]} to teach the local visual JEV this exemplar for future runs.',
    '- After saving, call the new read/navigate command once, or finish with the verified result.',
    '- Write-risk commands need user approval; if a write command is rejected, stop and report that clearly.',
    "- Reply concisely in the user's language with the concrete evidence read from tool output; never claim success without tool output.",
  ].join('\n')
}

function localPrompt(target) {
  return [
    "You are CUA-RSI's local executor. Complete the user's task on one Windows window using ONLY the provided window_cli tool.",
    `Target window: pid=${target.pid}, window_id=${target.windowId}${target.title ? `, title="${target.title}"` : ''}${target.processName ? `, process=${target.processName}` : ''}.`,
    'If a registered window_cli command clearly fits the task, call it (with pid and window_id) and answer with the concrete result.',
    'If no registered command fits, or you are not confident, do NOT call tools and reply exactly: ESCALATE: <short reason>',
    'Be concise and never invent tool output.',
  ].join('\n')
}

function createToolExecutor({ engine, driver, target, log, label, env = process.env }) {
  async function runVision(rawArgs) {
    const args = { ...(rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) }
    const pid = Number(args.pid) || target.pid
    const windowId = Number(args.window_id) || target.windowId
    const action = String(args.action || '').trim().toLowerCase()
    const call = async (tool, payload) => {
      const result = await driver.callTool(tool, payload)
      if (result.isError) throw new Error(result.text || `${tool} failed`)
      return result
    }
    if (action === 'ground' || action === 'remember') {
      let imageBase64 = typeof args.image_base64 === 'string' ? args.image_base64 : ''
      if (!imageBase64) {
        const shot = await call('get_window_state', { pid, window_id: windowId, include_screenshot: true, max_elements: 30, max_depth: 4 })
        const image = (shot.content || []).find(item => item && item.type === 'image' && typeof item.data === 'string')
        if (!image) throw new Error('视觉 JEV 需要截图，但 get_window_state 未返回 image')
        imageBase64 = image.data
      }
      const res = action === 'ground'
        ? await visual.visualGround({
          image_base64: imageBase64,
          instruction: args.instruction || args.text || '',
          target_text: args.target_text,
          candidates: args.candidates,
          threshold: args.threshold,
          max_candidates: args.max_candidates,
        }, { env })
        : await visual.visualRemember({
          image_base64: imageBase64,
          instruction: args.instruction || args.text || '',
          target_text: args.target_text,
          bbox: args.bbox,
          box_px: args.box_px,
          click: (Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.y)) && args.click !== false)
            ? { x: Number(args.x), y: Number(args.y), width: Number(args.width) || 48, height: Number(args.height) || 48 }
            : args.click,
          width: args.width,
          height: args.height,
          source: args.source || 'teacher',
        }, { env })
      const backend = res.backend || 'jev'
      if (action === 'ground') {
        const lines = [
          `visual_${backend} ground: selected=${res.selected} confidence=${(res.confidence * 100).toFixed(1)}% needs_teacher=${res.needs_teacher} threshold=${res.threshold}`,
          `target="${res.target_text}" center_px=[${res.center_px.join(', ')}] bbox_px=[${res.bbox_px.join(', ')}] screenshot=${res.image_size.join('x')}`,
        ]
        if (res.memory) lines.push(`memory: seen=${res.memory.seen} exemplars=${res.memory.exemplars} names=${res.memory.names}`)
        for (const cand of res.candidates || []) {
          lines.push(`  #${cand.index} prob=${(cand.prob * 100).toFixed(1)}% center_px=[${cand.center_px.join(', ')}] ocr="${String(cand.ocr_text || '').slice(0, 80)}"`)
        }
        lines.push(JSON.stringify(res))
        return { text: lines.join('\n'), isError: false }
      }
      if (res.stored === false) {
        return { text: `visual_${backend} remember: target="${res.display}" stored=false (${res.note || 'no-op'})`, isError: false }
      }
      return { text: `visual_${backend} remember: target="${res.display}" exemplars_for_name=${res.exemplars_for_name} memory=${res.memory_exemplars} exemplars/${res.memory_names} names`, isError: false }
    }
    if (action === 'wait') {
      const ms = Math.max(50, Math.min(5000, Math.trunc(Number(args.ms) || 500)))
      await new Promise(resolve => setTimeout(resolve, ms))
      return { text: `已等待 ${ms}ms；请重新 screenshot/ground 观察当前界面`, isError: false }
    }
    if (action === 'screenshot') {
      const shot = await call('get_window_state', { pid, window_id: windowId, include_screenshot: false, max_elements: 30, max_depth: 4 })
      return { text: `${shot.text}\n(screenshot image omitted in standalone teacher text loop; use window_vision action:"ground" for local visual JEV candidates, or inspect for UIA.)`, isError: false }
    }
    const delivery = args.delivery_mode === 'foreground' ? 'foreground' : args.delivery_mode === 'background' ? 'background' : undefined
    let tool = ''
    let payload = { pid, window_id: windowId }
    if (action === 'focus') {
      tool = 'bring_to_front'
    } else if (action === 'click' || action === 'double_click' || action === 'right_click') {
      const x = Number(args.x)
      const y = Number(args.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('click 需要 x、y（截图像素坐标）')
      tool = 'click'
      payload = { ...payload, x, y, ...(action === 'double_click' ? { count: 2 } : {}), ...(action === 'right_click' ? { button: 'right' } : {}), ...(delivery ? { delivery_mode: delivery } : {}) }
    } else if (action === 'type_text') {
      tool = 'type_text'
      payload = { ...payload, text: String(args.text ?? ''), ...(delivery ? { delivery_mode: delivery } : {}) }
    } else if (action === 'press_key') {
      tool = 'press_key'
      payload = { ...payload, key: String(args.key ?? '').trim(), ...(delivery ? { delivery_mode: delivery } : {}) }
    } else if (action === 'hotkey') {
      const keys = Array.isArray(args.keys) ? args.keys.map(String) : String(args.keys || '').split(/[+\s,]+/).filter(Boolean)
      tool = 'hotkey'
      payload = { ...payload, keys, ...(delivery ? { delivery_mode: delivery } : {}) }
    } else if (action === 'scroll') {
      tool = 'scroll'
      payload = { ...payload, direction: String(args.direction || 'down'), ...(delivery ? { delivery_mode: delivery } : {}) }
      if (Number.isFinite(Number(args.amount))) payload.amount = Math.max(1, Math.min(20, Math.trunc(Number(args.amount))))
      if (Number.isFinite(Number(args.x))) payload.x = Number(args.x)
      if (Number.isFinite(Number(args.y))) payload.y = Number(args.y)
    } else if (action === 'drag') {
      tool = 'drag'
      payload = { ...payload, from_x: Number(args.from_x), from_y: Number(args.from_y), to_x: Number(args.to_x), to_y: Number(args.to_y), ...(delivery ? { delivery_mode: delivery } : {}) }
    } else {
      throw new Error(`window_vision action "${action || '(empty)'}" is not supported in standalone teacher mode`)
    }
    if (action !== 'focus') await call('bring_to_front', { pid, window_id: windowId }).catch(() => {})
    const result = await call(tool, payload)
    return { text: result.text || 'ok', isError: false }
  }

  return async function execute(name, rawArguments) {
    let args = {}
    if (typeof rawArguments === 'string' && rawArguments.trim()) {
      try {
        args = JSON.parse(rawArguments)
      } catch (error) {
        return { text: `tool arguments must be JSON: ${error.message}`, isError: true }
      }
    } else if (rawArguments && typeof rawArguments === 'object') {
      args = rawArguments
    }
    if (name === 'window_vision') {
      try {
        return await runVision(args)
      } catch (error) {
        return { text: `window_vision failed: ${error && error.message ? error.message : String(error)}`, isError: true }
      }
    }
    if (name !== 'window_cli' && name !== 'window_cli_save_script') {
      return { text: `unknown tool: ${name}`, isError: true }
    }
    if (args.pid == null) args.pid = target.pid
    if (args.window_id == null) args.window_id = target.windowId
    if (!args.app && target.app) args.app = target.app
    try {
      const result = name === 'window_cli' ? await engine.run(args) : await engine.saveScript(args)
      return { text: String(result && result.text != null ? result.text : ''), isError: false }
    } catch (error) {
      return { text: `${name} failed: ${error && error.message ? error.message : String(error)}`, isError: true }
    }
  }
}

async function runAgentLoop({ provider, engine, driver, env, target, task, systemPrompt, tools, label, log, maxSteps = 24 }) {
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: task },
  ]
  const execute = createToolExecutor({ engine, driver, target, log, label, env })
  const steps = []
  for (let step = 1; step <= maxSteps; step += 1) {
    const message = await chatCompletion(provider, { messages, tools })
    const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : []
    const content = typeof message.content === 'string' ? message.content : ''
    if (toolCalls.length) {
      messages.push({ role: 'assistant', content: content || null, tool_calls: toolCalls })
      for (const call of toolCalls) {
        const functionCall = call && call.function ? call.function : {}
        const name = String(functionCall.name || '')
        const raw = typeof functionCall.arguments === 'string' ? functionCall.arguments : JSON.stringify(functionCall.arguments || {})
        if (log) log(`[${label}] step ${step}: ${name} ${raw.slice(0, 180)}`)
        const result = await execute(name, raw)
        steps.push({ step, tool: name, arguments: raw, ok: !result.isError, result: result.text.slice(0, 600) })
        messages.push({
          role: 'tool',
          tool_call_id: call.id || `call_${step}`,
          content: result.text.slice(0, 6000) || (result.isError ? 'error' : '(empty result)'),
        })
      }
      continue
    }
    return { answer: content.trim(), steps, messages }
  }
  throw new Error(`agent loop exceeded ${maxSteps} steps`)
}

async function runTeach({ task, provider, driver, env, target, allowWrite, log, maxSteps = 24 }) {
  const authorize = makeAuthorize({ allowWrite, log })
  const engine = createEngine({ env, driver, authorize, log })
  const tools = [windowCliTool(engine), windowCliSaveTool(engine), visual.windowVisionTool()]
  return runAgentLoop({
    provider,
    engine,
    driver,
    env,
    target,
    task,
    systemPrompt: teacherPrompt(target),
    tools,
    label: 'teach',
    log,
    maxSteps,
  })
}

async function runLocal({ task, provider, driver, env, target, allowWrite, log, maxSteps = 8 }) {
  const authorize = makeAuthorize({ allowWrite, log })
  const engine = createEngine({ env, driver, authorize, log })
  const tools = [windowCliTool(engine)]
  return runAgentLoop({
    provider,
    engine,
    driver,
    env,
    target,
    task,
    systemPrompt: localPrompt(target),
    tools,
    label: 'local',
    log,
    maxSteps,
  })
}

async function runDirectCommand({ command, args, driver, env, target, allowWrite, log }) {
  const authorize = makeAuthorize({ allowWrite, log })
  const engine = createEngine({ env, driver, authorize, log })
  const request = { command, args: args && typeof args === 'object' ? args : {}, pid: target.pid, window_id: target.windowId }
  if (target.app) request.app = target.app
  const result = await engine.run(request)
  const text = String(result && result.text != null ? result.text : '')
  return {
    answer: text,
    steps: [{ step: 1, tool: 'window_cli', arguments: JSON.stringify({ command, args: request.args }), ok: true, result: text.slice(0, 600) }],
  }
}

/**
 * 独立编排入口：
 *   action='teach' → 必须配置 teacher；
 *   action='run'   → --command 零模型直达；否则 local 优先，ESCALATE/失败时（--no-escalate 除外）升级 teacher。
 */
async function orchestrate({ action, task, config, driver, env, target, command, commandArgs, allowWrite, escalate = true, log = () => {} }) {
  if (action === 'teach') {
    if (!providerReady(config.teacher)) {
      throw new Error('teacher provider not configured: set CUA_RSI_TEACHER_BASE_URL / CUA_RSI_TEACHER_API_KEY / CUA_RSI_TEACHER_MODEL (or teacher in ~/.cua/config.json)')
    }
    const result = await runTeach({ task, provider: config.teacher, driver, env, target, allowWrite, log })
    return { mode: 'teacher', ...result }
  }
  if (action !== 'run') throw new Error(`unknown orchestration action: ${action}`)
  if (command) {
    const result = await runDirectCommand({ command, args: commandArgs, driver, env, target, allowWrite, log })
    return { mode: 'direct', ...result }
  }
  const localReady = providerReady(config.local)
  const teacherReady = providerReady(config.teacher)
  if (!localReady && !teacherReady) {
    throw new Error('no provider configured: set teacher/local env vars or ~/.cua/config.json, or pass --command <name> for zero-model replay')
  }
  if (localReady) {
    try {
      const result = await runLocal({ task, provider: config.local, driver, env, target, allowWrite, log })
      const answer = (result.answer || '').trim()
      const wantsEscalate = !answer || /^ESCALATE\b/i.test(answer)
      if (!wantsEscalate) return { mode: 'local', ...result }
      log(`[run] local declined (${answer.slice(0, 140) || 'empty answer'})`)
      if (!teacherReady) {
        throw new Error(`local model declined and no teacher is configured (use --command for deterministic replay): ${answer || 'empty answer'}`)
      }
      if (!escalate) throw new Error(`local model declined and escalation is disabled (--no-escalate): ${answer || 'empty answer'}`)
    } catch (error) {
      if (!teacherReady) throw error
      if (!escalate) throw error
      log(`[run] local path failed (${error.message}); escalating to teacher`)
    }
  } else if (!teacherReady) {
    throw new Error('teacher provider not configured')
  }
  if (!teacherReady) throw new Error('teacher provider not configured')
  const result = await runTeach({ task, provider: config.teacher, driver, env, target, allowWrite, log })
  return { mode: 'teacher', escalated: true, ...result }
}

module.exports = {
  createDriverClient,
  resolveTarget,
  chatCompletion,
  makeAuthorize,
  windowCliTool,
  windowCliSaveTool,
  runTeach,
  runLocal,
  runDirectCommand,
  orchestrate,
}
