const languages = {
  'zh-CN': {
    summary:
      '用一个 GitHub Actions 工作流为 macOS、Windows 和 Linux 打包、校验并发布 Electron 应用。',
    quick: '快速接入 ↓',
    demo: '体验 macOS 自动更新 ↗',
    mac: '无需 Apple 开发者证书，Sparkle 即可通过 EdDSA 签名验证更新包。首次启动时，系统仍可能显示安全提示。',
    win: '构建 x64 和 arm64 安装包，通过 electron-updater 自动更新。',
    linux: '将 AppImage 和更新元数据与其他平台的安装包一起发布到同一个 GitHub Release。',
    title: '快速接入',
    intro: '先看命令行演示，再跟着指南安装工具、生成工作流并配置签名密钥。',
    guide: '查看五步接入指南 ↗',
    toggle: '隐藏动画',
    show: '播放动画',
    alt: '命令行接入演示'
  },
  'zh-TW': {
    summary:
      '用一個 GitHub Actions 工作流程為 macOS、Windows 和 Linux 打包、驗證並發布 Electron 應用程式。',
    quick: '快速接入 ↓',
    demo: '體驗 macOS 自動更新 ↗',
    mac: '無需 Apple 開發者憑證，Sparkle 即可透過 EdDSA 簽章驗證更新套件。首次啟動時，系統仍可能顯示安全提示。',
    win: '建置 x64 和 arm64 安裝程式，透過 electron-updater 自動更新。',
    linux: '將 AppImage 和更新中繼資料與其他平台的安裝程式一起發布到同一個 GitHub Release。',
    title: '快速接入',
    intro: '先看命令列示範，再跟著指南安裝工具、產生工作流程並設定簽章金鑰。',
    guide: '查看五步接入指南 ↗',
    toggle: '隱藏動畫',
    show: '播放動畫',
    alt: '命令列接入示範'
  }
}
const select = document.querySelector('select')
const byId = (id) => document.getElementById(id)
const gif = byId('gif')
const toggle = byId('toggle')
const preferred = navigator.language
const initial = /^zh/i.test(preferred)
  ? /TW|HK|MO|Hant/i.test(preferred)
    ? 'zh-TW'
    : 'zh-CN'
  : 'en'
const lang = new URLSearchParams(location.search).get('lang') || initial
select.value = ['en', 'zh-CN', 'zh-TW'].includes(lang) ? lang : 'en'
select.onchange = () => {
  location.search = '?lang=' + select.value
}
const copy = languages[select.value]
if (copy) {
  document.documentElement.lang = select.value
  document.title = 'Electron Release Kit · ' + copy.title
  for (const [key, value] of Object.entries(copy)) {
    const element = byId(key)
    if (element) element.textContent = value
  }
  const readme =
    'https://github.com/PZRvm/electron-release-kit/blob/main/README.' + select.value + '.md'
  byId('guide').href = readme + '#5-步快速接入'
  byId('demo').href = readme + '#30-秒演示'
  gif.src = 'assets/' + (select.value === 'zh-TW' ? 'zh-TW/' : '') + 'quickstart-cli.gif'
  gif.alt = copy.alt
}
function setHidden(hidden) {
  gif.hidden = hidden
  toggle.textContent = hidden ? copy?.show || 'Show animation' : copy?.toggle || 'Hide animation'
}
setHidden(matchMedia('(prefers-reduced-motion: reduce)').matches)
toggle.onclick = () => setHidden(!gif.hidden)
