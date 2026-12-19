// 自绘更新窗口的页面逻辑：主进程每推来一个状态就重画一次。
// 这里不碰 Sparkle，按钮点了什么交回主进程（custom-update-ui.js）决定，页面只负责显示。
const erk = window.erkUpdate
const byId = (id) => document.getElementById(id)
const el = {
  title: byId('title'),
  detail: byId('detail'),
  bar: byId('bar'),
  fill: byId('fill'),
  primary: byId('primary'),
  secondary: byId('secondary')
}

const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`

// 每个 phase 的文案与按钮。phase 后面带 (state) 的要读状态里的字段。
// 按钮：字符串是文案（主按钮 = accept，次按钮 = cancel）；{ label, action: 'close' } 的按钮只关窗口。
const VIEWS = {
  checking: { title: '正在检查更新…', bar: 'indeterminate' },
  found: (state) => ({
    title: `发现新版本 ${state.version}`,
    detail: {
      'not-downloaded': '下载并验签后安装，应用会重启。',
      downloaded: '更新包已经下载好，接下来解压并安装。',
      installing: '上次的安装没有完成，继续后会立即安装并重启。'
    }[state.stage],
    primary: {
      'not-downloaded': '下载并安装',
      downloaded: '安装',
      installing: '继续安装并重启'
    }[state.stage],
    secondary: '稍后再说'
  }),
  downloading: (state) => ({
    title: `正在下载 ${state.version}`,
    detail: state.expectedBytes
      ? `${state.percent.toFixed(1)}% · ${mb(state.receivedBytes)} / ${mb(state.expectedBytes)}`
      : `${mb(state.receivedBytes)}（总大小未知）`,
    // 总大小未知时 percent 恒为 0，进度条改成滑动。
    bar: state.expectedBytes ? state.percent : 'indeterminate',
    secondary: '取消下载'
  }),
  downloaded: { title: '下载完成', detail: '正在校验 EdDSA 签名…', bar: 'indeterminate' },
  extracting: (state) => ({
    title: '正在解压',
    detail: `${state.percent.toFixed(1)}%`,
    bar: state.percent
  }),
  ready: (state) => ({
    title: `已准备好安装 ${state.version}`,
    detail: '签名校验通过。现在安装并重启，或者稍后再装。',
    primary: '安装并重启',
    secondary: '稍后安装'
  }),
  installing: { title: '正在安装', detail: '应用即将重启…' },
  'not-found': { title: '已是最新版本', primary: { label: '好', action: 'close' } },
  error: (state) => ({
    title: '更新失败',
    detail: state.signature ? '签名校验没有通过，更新包被拒绝。' : state.message,
    primary: { label: '好', action: 'close' }
  })
}

function setButton(button, spec, role) {
  if (!spec) {
    button.hidden = true
    return
  }
  const label = typeof spec === 'string' ? spec : spec.label
  const action = typeof spec === 'string' ? role : spec.action
  if (button.textContent !== label) button.textContent = label
  button.hidden = false
  // 这里只登记处理函数，不能写成直接调用：一渲染就应答的话，界面还没画出来流程就走了。
  if (action === 'close') button.onclick = () => erk.close()
  else if (action === 'primary') button.onclick = () => erk.accept()
  else button.onclick = () => erk.cancel()
}

let lastPhase = ''
function render(state) {
  const view =
    typeof VIEWS[state.phase] === 'function' ? VIEWS[state.phase](state) : VIEWS[state.phase]
  el.title.textContent = view.title
  el.detail.textContent = view.detail || ''
  el.bar.hidden = !view.bar
  el.bar.className = view.bar === 'indeterminate' ? 'bar indeterminate' : 'bar'
  el.fill.style.width = typeof view.bar === 'number' ? `${Math.min(view.bar, 100)}%` : ''
  setButton(el.primary, view.primary, 'primary')
  setButton(el.secondary, view.secondary, 'secondary')
  // 进度事件很密：只在阶段变化时回报一次。
  if (state.phase !== lastPhase) {
    lastPhase = state.phase
    erk.rendered(state.phase)
  }
}

erk.onState(render)
erk.ready()
