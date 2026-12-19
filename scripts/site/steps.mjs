export function steps(t) {
  return [
    {
      title: t('Install the kit', '安装工具包', '安裝套件'),
      blocks: [
        t(
          'Run one of these commands in the directory containing your app’s <code>package.json</code> to install Electron Release Kit (ERK). If you bundle the main process, install the kit as a development dependency.',
          '在应用的 <code>package.json</code> 所在目录安装 Electron Release Kit（ERK）。如果用打包器处理主进程代码，安装为开发依赖。',
          '在應用程式的 <code>package.json</code> 所在目錄安裝 Electron Release Kit（ERK）。若使用打包工具處理主程序程式碼，請安裝為開發相依套件。'
        ),
        { language: 'bash', code: 'npm install -D electron-release-kit' },
        t(
          'If Electron runs the main process source directly, use a runtime dependency so the packaged app includes <code>electron-release-kit/main</code>.',
          '如果 Electron 直接运行主进程源码，改用下面的命令安装为运行时依赖，确保安装包包含 <code>electron-release-kit/main</code>。',
          '若 Electron 直接執行主程序原始碼，請改用以下指令安裝為執行階段相依套件，確保安裝包包含 <code>electron-release-kit/main</code>。'
        ),
        { language: 'bash', code: 'npm install electron-release-kit' }
      ]
    },
    {
      title: t('Create the workflow', '生成发布工作流', '產生發布工作流程'),
      blocks: [
        t(
          'Run this command at the repository root and choose a language. Add <code>--print</code> to preview the workflow without writing it.',
          '在仓库根目录运行命令，按提示选择语言。加上 <code>--print</code> 可先预览工作流，不写入文件。',
          '在儲存庫根目錄執行指令，依提示選擇語言。加上 <code>--print</code> 可先預覽工作流程，不寫入檔案。'
        ),
        { language: 'bash', code: 'npx erk init' },
        t(
          'Open <code>.github/workflows/release.yml</code>. Check that the release branch (<code>main</code>) and build command (<code>npm run build</code>) match your project. When you upgrade the kit, update the version tag in <code>uses</code> too.',
          '打开生成的 <code>.github/workflows/release.yml</code>，核对发布分支（默认 <code>main</code>）和构建命令（默认 <code>npm run build</code>）。以后升级工具包时，记得同步更新 <code>uses</code> 中的版本标签。',
          '開啟產生的 <code>.github/workflows/release.yml</code>，確認發布分支（預設 <code>main</code>）和建置指令（預設 <code>npm run build</code>）符合專案設定。升級套件時，記得一併更新 <code>uses</code> 中的版本標籤。'
        ),
        {
          language: 'yaml',
          code: `name: Release
on:
  pull_request:
    branches: ["main"]
    types: [closed]
jobs:
  release:
    if: github.event.pull_request.merged == true && github.event.pull_request.head.repo.full_name == github.repository
    uses: PZRvm/electron-release-kit/.github/workflows/release.yml@v1.9.1
    permissions:
      contents: write
    with:
      build-command: "npm run build"
      sparkle-public-ed-key: \${{ vars.SPARKLE_PUBLIC_ED_KEY }}
    secrets:
      SPARKLE_PRIVATE_KEY: \${{ secrets.SPARKLE_PRIVATE_KEY }}`
        },
        t(
          'The default targets are <code>mac-arm64</code>, <code>mac-x64</code> and <code>win-x64</code>. To change them, set <code>targets</code> in your app’s <code>release-kit.config.json</code>. For example, this builds only Windows and Linux on x64.',
          '默认构建 <code>mac-arm64</code>、<code>mac-x64</code> 和 <code>win-x64</code>。如需调整，在应用根目录的 <code>release-kit.config.json</code> 中设置 <code>targets</code>。下面的示例只构建 x64 版 Windows 和 Linux 安装包。',
          '預設建置 <code>mac-arm64</code>、<code>mac-x64</code> 和 <code>win-x64</code>。若要調整，請在應用程式根目錄的 <code>release-kit.config.json</code> 中設定 <code>targets</code>。以下範例只建置 x64 版 Windows 和 Linux 安裝包。'
        ),
        { language: 'json', code: '{ "targets": ["win-x64", "linux-x64"] }' }
      ]
    },
    {
      title: t('Set up Sparkle keys', '配置 Sparkle 密钥', '設定 Sparkle 金鑰'),
      blocks: [
        {
          note: t(
            'If your targets exclude macOS, leave both keys empty and skip to step 4.',
            '如果发布目标不含 macOS，两项密钥都留空，直接进入第 4 步。',
            '若發布目標不含 macOS，兩項金鑰都留空，直接前往第 4 步。'
          )
        },
        t(
          'For your first macOS release, generate an EdDSA key pair in a private local terminal. Reuse the same pair for every update.',
          '首次发布 macOS 版时，在仅自己可见的本地终端生成一对 EdDSA 密钥。后续更新始终沿用这对密钥。',
          '首次發布 macOS 版時，請在僅自己可見的本機終端機產生一對 EdDSA 金鑰。後續更新請沿用這對金鑰。'
        ),
        { language: 'bash', code: 'npx erk keys generate --stdout' },
        t(
          'In your GitHub repository, open <strong>Settings → Secrets and variables → Actions</strong>. Copy only the value under each key label.',
          '在 GitHub 仓库打开 <strong>Settings → Secrets and variables → Actions</strong>。只复制终端中各标签下方的密钥值。',
          '在 GitHub 儲存庫開啟 <strong>Settings → Secrets and variables → Actions</strong>。只複製終端機中各標籤下方的金鑰值。'
        ),
        t(
          'In <strong>Variables</strong>, save the public key as <code>SPARKLE_PUBLIC_ED_KEY</code>.',
          '在 <strong>Variables</strong> 中新建 <code>SPARKLE_PUBLIC_ED_KEY</code>，填入公钥。',
          '在 <strong>Variables</strong> 中新增 <code>SPARKLE_PUBLIC_ED_KEY</code>，填入公鑰。'
        ),
        t(
          'In <strong>Secrets</strong>, save the private key as <code>SPARKLE_PRIVATE_KEY</code>. Back it up offline and keep it out of Git. Installed apps trust the public key embedded at build time.',
          '在 <strong>Secrets</strong> 中新建 <code>SPARKLE_PRIVATE_KEY</code>，填入私钥。请离线备份私钥，切勿提交到 Git。已安装的应用只信任构建时写入的公钥。',
          '在 <strong>Secrets</strong> 中新增 <code>SPARKLE_PRIVATE_KEY</code>，填入私鑰。請離線備份私鑰，切勿提交至 Git。已安裝的應用程式只信任建置時寫入的公鑰。'
        )
      ]
    },
    {
      title: t('Connect updates', '接入应用内更新', '串接應用程式更新'),
      blocks: [
        t(
          'On Windows and Linux, keep using <code>electron-updater</code>. On macOS, initialize Sparkle in the main process after <code>app.whenReady()</code>. If your app already has a menu, add the update item to its existing template.',
          'Windows 和 Linux 继续使用 <code>electron-updater</code>。macOS 需在主进程的 <code>app.whenReady()</code> 完成后初始化 Sparkle。若应用已有菜单，把“检查更新”菜单项加入现有模板即可。',
          'Windows 和 Linux 請繼續使用 <code>electron-updater</code>。macOS 需在主程序的 <code>app.whenReady()</code> 完成後初始化 Sparkle。若應用程式已有選單，請將「檢查更新」項目加入現有範本。'
        ),
        {
          language: 'js',
          code: `import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle()
  if (!sparkle.available) return

  const updates = {
    label: '${t('Check for Updates', '检查更新', '檢查更新')}',
    click: () => sparkle.checkForUpdates()
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: '${t('Help', '帮助', '說明')}', submenu: [updates] }
  ]))
})`
        },
        {
          note: t(
            'Want your own update dialog? Pass <code>ui: \'custom\'</code> to <code>initSparkle()</code>: Sparkle then shows no native window, download and extraction progress arrive as events, and you answer prompts with <code>acceptUpdate()</code> / <code>cancelUpdate()</code>. See the <a href="../api/">API &amp; CLI reference</a>.',
            '想用自己的更新弹窗？给 <code>initSparkle()</code> 传 <code>ui: \'custom\'</code>：Sparkle 不再弹原生窗口，下载与解压进度以事件给出，用 <code>acceptUpdate()</code> / <code>cancelUpdate()</code> 应答。详见<a href="../api/">API 与命令行</a>。',
            '想用自己的更新彈窗？給 <code>initSparkle()</code> 傳 <code>ui: \'custom\'</code>：Sparkle 不再彈原生視窗，下載與解壓進度以事件給出，用 <code>acceptUpdate()</code> / <code>cancelUpdate()</code> 應答。詳見<a href="../api/">API 與命令列</a>。'
          )
        },
        t(
          "Test with a packaged macOS build. In local development and on other platforms, <code>sparkle.available</code> returns <code>false</code>. For Windows and Linux, keep calling <code>autoUpdater.checkForUpdatesAndNotify()</code> from <code>electron-updater</code> when <code>process.platform !== 'darwin'</code>.",
          "用打包后的 macOS 应用测试。未打包的开发环境和其他平台上，<code>sparkle.available</code> 会返回 <code>false</code>。在 <code>process.platform !== 'darwin'</code> 的 Windows 和 Linux 上，继续调用 <code>electron-updater</code> 的 <code>autoUpdater.checkForUpdatesAndNotify()</code>。",
          "請用打包後的 macOS 應用程式測試。在未打包的開發環境和其他平台上，<code>sparkle.available</code> 會回傳 <code>false</code>。在 <code>process.platform !== 'darwin'</code> 的 Windows 與 Linux 上，繼續呼叫 <code>electron-updater</code> 的 <code>autoUpdater.checkForUpdatesAndNotify()</code>。"
        )
      ]
    },
    {
      title: t('Merge and publish', '合并 PR 并发布', '合併 PR 並發布'),
      blocks: [
        t(
          'Run the release wizard beside your app’s <code>package.json</code>. Select <code>patch</code>, <code>minor</code> or <code>major</code>, or enter a higher stable version.',
          '在应用的 <code>package.json</code> 所在目录运行发版向导。选择 <code>patch</code>、<code>minor</code>、<code>major</code>，或输入更高的稳定版本号。',
          '在應用程式的 <code>package.json</code> 所在目錄執行發布精靈。選擇 <code>patch</code>、<code>minor</code>、<code>major</code>，或輸入更高的穩定版本號。'
        ),
        { language: 'bash', code: 'npx erk prepare-release' },
        t(
          'By default, each version needs matching release notes, such as <code>changelogs/release-notes-v1.2.0.md</code> for <code>1.2.0</code>. The wizard reuses existing notes or lets you enter one change per line. End with a blank line and confirm to update the version and npm lockfile.',
          '默认每个版本都需要对应的发布说明，例如 <code>1.2.0</code> 对应 <code>changelogs/release-notes-v1.2.0.md</code>。向导会复用已有说明。新建时每行写一条改动，以空行结束。确认后，向导会同步更新版本号和 npm 锁文件。',
          '預設每個版本都需要對應的發行說明，例如 <code>1.2.0</code> 對應 <code>changelogs/release-notes-v1.2.0.md</code>。精靈會沿用現有說明。新增時每行寫一項變更，以空行結束。確認後，精靈會一併更新版本號和 npm 鎖定檔。'
        ),
        t(
          'Commit the workflow, app changes, version files and notes together. Merge a PR from a branch in the same repository into your release branch. Follow the build in <strong>Actions</strong>, then check <strong>Releases</strong> for the verified installers and update feeds.',
          '把工作流、应用改动、版本文件和发布说明一起提交。从同一仓库的分支发起 PR，合并到发布分支。在 <strong>Actions</strong> 查看构建进度，发布后到 <strong>Releases</strong> 核对已校验的安装包和更新清单。',
          '將工作流程、應用程式變更、版本檔案和發行說明一併提交。從同一儲存庫的分支發起 PR，合併至發布分支。在 <strong>Actions</strong> 查看建置進度，發布後到 <strong>Releases</strong> 核對已驗證的安裝包和更新清單。'
        )
      ]
    }
  ]
}
