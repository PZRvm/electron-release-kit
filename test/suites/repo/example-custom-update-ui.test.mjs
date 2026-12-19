// 示例应用的自绘更新界面（ERK_EXAMPLE_CUSTOM_UI）：示例是 macOS 升级演练的真实构建对象，
// 这里的判定逻辑用假的 Sparkle 实例、BrowserWindow 和 ipcMain 单独验证，页面脚本用最小的假 DOM 跑一遍。
//   examples/plain/src/custom-update-ui.js        主进程：事件 → 状态 → 更新窗口；按钮 → acceptUpdate() / cancelUpdate()
//   examples/plain/src/custom-update-renderer.js  页面：状态 → 文案、进度条、按钮
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { Script } from 'node:vm'

const require = createRequire(import.meta.url)
const { applyCustomUpdateUi } = require('../../../examples/plain/src/custom-update-ui.js')

/** 假的更新窗口：记下发给页面的状态，close() 照常发出 closed。 */
class FakeWindow extends EventEmitter {
  constructor() {
    super()
    this.sent = []
    this.closed = false
    this.webContents = { send: (channel, state) => this.sent.push({ channel, state }) }
  }
  loadFile() {}
  show() {}
  close() {
    this.closed = true
    this.emit('closed')
  }
}

/** 一套假的依赖，外加把“页面就绪”与按钮点击送进主进程的快捷方式。 */
function setup(env, { available = true } = {}) {
  const windows = []
  const ipc = new EventEmitter()
  const listeners = new Map()
  const logs = []
  const calls = []
  const sparkle = {
    available,
    on(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(listener)
      return () => listeners.get(type).delete(listener)
    },
    acceptUpdate() {
      calls.push('accept')
      return true
    },
    cancelUpdate() {
      calls.push('cancel')
      return true
    }
  }
  const ui = applyCustomUpdateUi({
    sparkle,
    env,
    electron: {
      BrowserWindow: class {
        constructor() {
          const window = new FakeWindow()
          windows.push(window)
          return window
        }
      },
      ipcMain: ipc
    },
    log: (event) => logs.push(event)
  })
  return {
    ui,
    windows,
    ipc,
    listeners,
    logs,
    calls,
    emit: (type, event = {}) => {
      for (const listener of listeners.get(type) || []) listener({ type, ...event })
    },
    pageReady: () => ipc.emit('erk-update:ready'),
    click: (button) => ipc.emit(`erk-update:${button}`),
    states: () => windows.at(-1)?.sent.map(({ state }) => state) ?? []
  }
}

const ON = { ERK_EXAMPLE_CUSTOM_UI: '1' }
const AUTO = { ERK_EXAMPLE_CUSTOM_UI: 'auto' }

test('开关没开或原生桥不可用：不订阅事件、不注册 IPC、不建窗口', () => {
  for (const [env, available] of [
    [{}, true],
    [{ ERK_EXAMPLE_CUSTOM_UI: '' }, true],
    [ON, false],
    [AUTO, false]
  ]) {
    const h = setup(env, { available })
    assert.equal(h.ui, null, `${JSON.stringify(env)} / available=${available}`)
    assert.equal(h.listeners.size, 0)
    assert.equal(h.ipc.eventNames().length, 0)
    assert.equal(h.windows.length, 0)
  }
})

test('检查开始后打开窗口；页面就绪前不发状态，就绪后补发当前状态', () => {
  const h = setup(ON)
  assert.equal(h.windows.length, 0, '还没检查更新时不该有窗口')
  h.ui.checking()
  assert.equal(h.windows.length, 1)
  assert.deepEqual(h.states(), [], '页面没就绪时不发')
  h.pageReady()
  assert.deepEqual(h.states(), [{ phase: 'checking', version: '' }])
  assert.deepEqual(h.logs, [{ type: 'ui-ready' }])
})

test('更新事件按顺序变成窗口里的状态，version 跟着最近一次 found 走', () => {
  const h = setup(ON)
  h.ui.checking()
  h.pageReady()
  h.emit('found', { version: '1.0.1', date: 0, stage: 'not-downloaded' })
  h.emit('download-progress', { receivedBytes: 10, expectedBytes: 100, percent: 10 })
  h.emit('download-progress', { receivedBytes: 100, expectedBytes: 100, percent: 100 })
  h.emit('downloaded', { version: '1.0.1' })
  h.emit('extraction-progress', { percent: 40 })
  h.emit('ready-to-install', { version: '1.0.1' })
  h.emit('will-install', { version: '1.0.1' })
  const states = h.states()
  assert.deepEqual(
    states.map((state) => state.phase),
    [
      'checking',
      'found',
      'downloading',
      'downloading',
      'downloaded',
      'extracting',
      'ready',
      'installing'
    ]
  )
  assert.deepEqual(states[1], {
    phase: 'found',
    version: '1.0.1',
    stage: 'not-downloaded'
  })
  assert.deepEqual(states[3], {
    phase: 'downloading',
    version: '1.0.1',
    stage: 'not-downloaded',
    receivedBytes: 100,
    expectedBytes: 100,
    percent: 100
  })
  assert.equal(states[5].percent, 40)
  assert.equal(states.at(-1).version, '1.0.1')
  // 只收事件、没有点按钮时不应答。
  assert.deepEqual(h.calls, [])
})

test('found 与 ready-to-install：主按钮应答安装，次按钮应答暂不', () => {
  const h = setup(ON)
  h.ui.checking()
  h.emit('found', { version: '1.0.1', stage: 'not-downloaded' })
  h.click('accept')
  assert.deepEqual(h.calls, ['accept'])
  h.click('accept')
  assert.deepEqual(h.calls, ['accept'], '同一道询问只应答一次')

  h.emit('ready-to-install', { version: '1.0.1' })
  h.click('cancel')
  assert.deepEqual(h.calls, ['accept', 'cancel'])
  assert.deepEqual(h.logs, [
    { type: 'ui-answer', prompt: 'found', answer: 'accept', auto: false },
    { type: 'ui-answer', prompt: 'ready-to-install', answer: 'cancel', auto: false }
  ])

  h.emit('cycle-finished', {})
  h.click('accept')
  assert.deepEqual(h.calls, ['accept', 'cancel'], '会话结束后没有可应答的询问')
})

test('下载进行中：次按钮中止下载；没有询问也没有下载时按钮什么都不做', () => {
  const h = setup(ON)
  h.ui.checking()
  h.click('cancel')
  assert.deepEqual(h.calls, [])

  h.emit('found', { version: '1.0.1', stage: 'downloaded' })
  h.click('accept')
  h.emit('download-progress', { receivedBytes: 5, expectedBytes: 50, percent: 10 })
  h.click('cancel')
  assert.deepEqual(h.calls, ['accept', 'cancel'])
  assert.equal(h.logs.at(-1).prompt, 'download')
})

test('auto 模式：收到询问后延后应答安装，不等人点', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = setup(AUTO)
  h.ui.checking()
  h.pageReady()
  h.emit('found', { version: '1.0.1', stage: 'not-downloaded' })
  // 不在 Sparkle 回调的调用栈里立刻调回原生层：等一个计时器。
  assert.deepEqual(h.calls, [])
  t.mock.timers.tick(299)
  assert.deepEqual(h.calls, [])
  t.mock.timers.tick(1)
  assert.deepEqual(h.calls, ['accept'])
  assert.equal(h.logs.at(-1).auto, true)

  h.emit('ready-to-install', { version: '1.0.1' })
  t.mock.timers.tick(300)
  assert.deepEqual(h.calls, ['accept', 'accept'])
  // 下载进度等非询问事件不会触发应答。
  h.emit('cycle-finished', {})
  h.emit('download-progress', { receivedBytes: 1, expectedBytes: 2, percent: 50 })
  t.mock.timers.tick(1000)
  assert.deepEqual(h.calls, ['accept', 'accept'])
})

test('窗口被关掉：等着的询问答暂不，进行中的下载被中止', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = setup(ON)
  h.ui.checking()
  h.emit('found', { version: '1.0.1', stage: 'not-downloaded' })
  h.windows[0].close()
  t.mock.timers.tick(300)
  assert.deepEqual(h.calls, ['cancel'], '窗口关着时收到询问，要替用户答暂不')

  h.ui.checking()
  h.click('accept') // 没有询问，不应答
  h.emit('found', { version: '1.0.1', stage: 'not-downloaded' })
  h.click('accept')
  h.emit('download-progress', { receivedBytes: 5, expectedBytes: 50, percent: 10 })
  h.windows[1].close()
  assert.deepEqual(h.calls, ['cancel', 'accept', 'cancel'])
  assert.equal(h.logs.at(-1).prompt, 'download')
})

test('cycle-finished：带 message 显示失败；宿主自己取消的那轮直接收起窗口', () => {
  const h = setup(ON)
  h.ui.checking()
  h.pageReady()
  h.emit('found', { version: '1.0.1', stage: 'not-downloaded' })
  h.click('accept')
  h.emit('cycle-finished', { message: 'EdDSA 签名不符', signature: true })
  assert.deepEqual(
    {
      phase: h.states().at(-1).phase,
      message: h.states().at(-1).message,
      signature: h.states().at(-1).signature
    },
    { phase: 'error', message: 'EdDSA 签名不符', signature: true }
  )
  assert.equal(h.windows[0].closed, false, '失败原因要留给用户看')
  h.click('close')
  assert.equal(h.windows[0].closed, true)
})

test('宿主自己取消的那一轮：Sparkle 结束会话时带着 message 也不算失败，直接收起窗口', () => {
  const h = setup(ON)
  h.ui.checking()
  h.pageReady()
  h.emit('found', { version: '1.0.1', stage: 'not-downloaded' })
  h.click('cancel')
  h.emit('cycle-finished', { message: 'download cancelled', signature: false })
  assert.equal(h.windows[0].closed, true)
  assert.equal(
    h.states().some((state) => state.phase === 'error'),
    false
  )
})

test('cycle-finished：“已是最新版本”留着不关；安装收尾时不动窗口', () => {
  const h = setup(ON)
  h.ui.checking()
  h.pageReady()
  h.emit('not-found')
  h.emit('cycle-finished', {})
  assert.equal(h.windows[0].closed, false, 'not-found 后紧跟 cycle-finished，不能把“已是最新”关掉')
  assert.equal(h.states().at(-1).phase, 'not-found')
  // 关闭按钮。
  h.click('close')
  assert.equal(h.windows[0].closed, true)

  h.ui.checking()
  h.pageReady()
  h.emit('found', { version: '1.0.1', stage: 'not-downloaded' })
  h.click('accept')
  h.emit('will-install', { version: '1.0.1' })
  h.emit('cycle-finished', {})
  assert.equal(h.windows[1].closed, false, '安装时应用马上重启，窗口保持“正在安装”')
})

test('dispose：退订事件、注销 IPC、关掉窗口', () => {
  const h = setup(ON)
  h.ui.checking()
  assert.equal(h.listeners.size, 8)
  assert.ok(h.ipc.eventNames().length >= 5)
  h.ui.dispose()
  assert.equal(h.windows[0].closed, true)
  for (const set of h.listeners.values()) assert.equal(set.size, 0)
  assert.equal(h.ipc.eventNames().length, 0)
})

/** 用最小的假 DOM 跑一遍页面脚本：记下页面经 erkUpdate 发出的每个调用。 */
function loadRenderer() {
  const elements = Object.fromEntries(
    ['title', 'detail', 'bar', 'fill', 'primary', 'secondary'].map((id) => [
      id,
      { hidden: false, textContent: '', className: '', style: {}, onclick: null }
    ])
  )
  const calls = []
  const rendered = []
  let listener
  new Script(
    readFileSync(
      new URL('../../../examples/plain/src/custom-update-renderer.js', import.meta.url),
      'utf8'
    )
  ).runInNewContext({
    window: {
      erkUpdate: {
        onState: (handler) => (listener = handler),
        ready: () => calls.push('ready'),
        rendered: (phase) => rendered.push(phase),
        accept: () => calls.push('accept'),
        cancel: () => calls.push('cancel'),
        close: () => calls.push('close')
      }
    },
    document: { getElementById: (id) => elements[id] }
  })
  return { elements, calls, rendered, render: (state) => listener(state) }
}

test('页面脚本：渲染任何状态都不会自己应答，只报告就绪与画到了哪个阶段（回归）', () => {
  // 曾经把按钮的处理函数写成了直接调用：界面一出现就答了“安装”，紧接着又取消了下载。
  const h = loadRenderer()
  assert.deepEqual(h.calls, ['ready'])
  for (const state of [
    { phase: 'checking', version: '' },
    { phase: 'found', version: '1.0.1', stage: 'not-downloaded' },
    { phase: 'downloading', version: '1.0.1', receivedBytes: 1, expectedBytes: 2, percent: 50 },
    { phase: 'downloaded', version: '1.0.1' },
    { phase: 'extracting', version: '1.0.1', percent: 50 },
    { phase: 'ready', version: '1.0.1' },
    { phase: 'installing', version: '1.0.1' },
    { phase: 'not-found', version: '' },
    { phase: 'error', version: '', message: 'boom', signature: true }
  ]) {
    h.render(state)
    assert.deepEqual(h.calls, ['ready'], state.phase)
  }
  // 同一个阶段推很多次（下载进度很密）也只回报一次。
  assert.deepEqual(h.rendered, [
    'checking',
    'found',
    'downloading',
    'downloaded',
    'extracting',
    'ready',
    'installing',
    'not-found',
    'error'
  ])
})

test('页面脚本：按钮点了才应答——主按钮 accept，次按钮 cancel，“好”只关窗口', () => {
  const h = loadRenderer()
  const { primary, secondary } = h.elements

  h.render({ phase: 'found', version: '1.0.1', stage: 'not-downloaded' })
  assert.equal(primary.textContent, '下载并安装')
  assert.equal(secondary.textContent, '稍后再说')
  primary.onclick()
  secondary.onclick()
  assert.deepEqual(h.calls, ['ready', 'accept', 'cancel'])

  // stage 决定主按钮的文案。
  h.render({ phase: 'found', version: '1.0.1', stage: 'installing' })
  assert.equal(primary.textContent, '继续安装并重启')

  // 下载进行中没有主按钮，次按钮是“取消下载”。
  h.render({
    phase: 'downloading',
    version: '1.0.1',
    receivedBytes: 1,
    expectedBytes: 2,
    percent: 1
  })
  assert.equal(primary.hidden, true)
  assert.equal(secondary.textContent, '取消下载')
  secondary.onclick()
  assert.equal(h.calls.at(-1), 'cancel')

  h.render({ phase: 'ready', version: '1.0.1' })
  assert.equal(primary.textContent, '安装并重启')
  assert.equal(secondary.textContent, '稍后安装')

  h.render({ phase: 'not-found', version: '' })
  assert.equal(primary.textContent, '好')
  assert.equal(secondary.hidden, true)
  primary.onclick()
  assert.equal(h.calls.at(-1), 'close')

  // 验签失败：文案说明原因，仍然只是关窗口。
  h.render({
    phase: 'error',
    version: '',
    message: 'The update archive was corrupted.',
    signature: true
  })
  assert.match(h.elements.title.textContent, /更新失败/)
  assert.match(h.elements.detail.textContent, /签名/)
  primary.onclick()
  assert.equal(h.calls.at(-1), 'close')
})

test('页面脚本：有总大小时进度条按百分比走，总大小未知改成滑动；百分比封顶 100', () => {
  const h = loadRenderer()
  const { bar, fill, detail } = h.elements
  h.render({
    phase: 'downloading',
    version: '1.0.1',
    receivedBytes: 1048576,
    expectedBytes: 4194304,
    percent: 25
  })
  assert.equal(bar.className, 'bar')
  assert.equal(fill.style.width, '25%')
  assert.equal(detail.textContent, '25.0% · 1.0 MB / 4.0 MB')

  h.render({
    phase: 'downloading',
    version: '1.0.1',
    receivedBytes: 512,
    expectedBytes: 0,
    percent: 0
  })
  assert.equal(bar.className, 'bar indeterminate')
  assert.equal(fill.style.width, '')
  assert.match(detail.textContent, /总大小未知/)

  h.render({ phase: 'extracting', version: '1.0.1', percent: 120 })
  assert.equal(fill.style.width, '100%')

  // “正在检查更新”没有百分比：滑动条。
  h.render({ phase: 'checking', version: '' })
  assert.equal(bar.className, 'bar indeterminate')
})

test('auto 模式：询问先于页面到达时等页面就绪再应答；页面一直不就绪也有兜底', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = setup(AUTO)
  h.ui.checking()
  h.emit('found', { version: '1.0.1', stage: 'not-downloaded' })
  // GitHub 的 runner 上下载比页面加载还快：不等页面的话，“发现更新 / 正在下载”根本来不及显示。
  t.mock.timers.tick(300)
  assert.deepEqual(h.calls, [], '页面还没画出来，先不应答')
  t.mock.timers.tick(9699)
  assert.deepEqual(h.calls, [])
  // 页面就绪：先补发当前状态，再按正常的延迟应答。
  h.pageReady()
  assert.equal(h.states().at(-1).phase, 'found')
  t.mock.timers.tick(299)
  assert.deepEqual(h.calls, [])
  t.mock.timers.tick(1)
  assert.deepEqual(h.calls, ['accept'])
  assert.deepEqual(h.logs, [
    { type: 'ui-ready' },
    { type: 'ui-answer', prompt: 'found', answer: 'accept', auto: true }
  ])
  h.ui.dispose()

  // 兜底：页面始终不就绪（加载失败或机器太慢），到点照常应答，演练不会卡住。
  const stuck = setup(AUTO)
  stuck.ui.checking()
  stuck.emit('found', { version: '1.0.1', stage: 'not-downloaded' })
  t.mock.timers.tick(9999)
  assert.deepEqual(stuck.calls, [])
  t.mock.timers.tick(1)
  assert.deepEqual(stuck.calls, ['accept'])
})
