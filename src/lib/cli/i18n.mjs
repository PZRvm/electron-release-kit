// CLI 国际化支持：简体中文（zh-CN）、繁體中文（zh-TW）与 English（en）。
// 只使用 Node 内置特性，可在 npm ci 之前运行。
import { createInterface } from 'node:readline'

export const SUPPORTED_LOCALES = ['zh-CN', 'zh-TW', 'en']

const LOCALE_CHOICES = [
  { index: '1', locale: 'en', label: 'English (en)' },
  { index: '2', locale: 'zh-CN', label: '简体中文 (zh-CN)' },
  { index: '3', locale: 'zh-TW', label: '繁體中文 (zh-TW)' }
]

/** 将用户输入或系统 locale 规范化为支持的语言代码；无法识别时返回 null。 */
function normalizeLocale(value) {
  if (typeof value !== 'string') return null
  const cleaned = value.trim().split('.')[0].split('@')[0].replace(/_/g, '-').toLowerCase()
  if (!cleaned) return null
  if (
    cleaned === 'zh-tw' ||
    cleaned === 'zh-hant' ||
    cleaned === 'zh-hk' ||
    cleaned === 'zh-mo' ||
    cleaned === 'tw' ||
    cleaned === 'hk' ||
    cleaned.startsWith('zh-hant-') ||
    cleaned.startsWith('zh-tw-') ||
    cleaned.startsWith('zh-hk-') ||
    cleaned.startsWith('zh-mo-')
  ) {
    return 'zh-TW'
  }
  if (
    cleaned === 'zh' ||
    cleaned === 'zh-cn' ||
    cleaned === 'zh-hans' ||
    cleaned === 'zh-sg' ||
    cleaned === 'cn' ||
    cleaned.startsWith('zh-hans-') ||
    cleaned.startsWith('zh-cn-') ||
    cleaned.startsWith('zh-sg-')
  ) {
    return 'zh-CN'
  }
  if (cleaned === 'en' || cleaned.startsWith('en-')) return 'en'
  return null
}

/**
 * 解析当前应使用的语言：
 * 1. 显式 --lang 参数
 * 2. 环境变量 ERK_LANG
 * 3. 系统区域变量 LC_ALL / LC_MESSAGES / LANG
 * 4. 默认回退到 zh-CN
 */
export function resolveLocale(explicitLang, env = process.env) {
  if (explicitLang !== undefined && explicitLang !== '') {
    const normalized = normalizeLocale(explicitLang)
    if (!normalized) {
      throw new Error(`不支持的语言 "${explicitLang}"，可选值：${SUPPORTED_LOCALES.join(' / ')}`)
    }
    return normalized
  }
  if (env.ERK_LANG) {
    const normalized = normalizeLocale(env.ERK_LANG)
    if (!normalized) {
      throw new Error(
        `不支持的 ERK_LANG "${env.ERK_LANG}"，可选值：${SUPPORTED_LOCALES.join(' / ')}`
      )
    }
    return normalized
  }
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANG']) {
    const detected = normalizeLocale(env[key])
    if (detected) return detected
  }
  return 'zh-CN'
}

const MESSAGES = {
  'zh-CN': {
    help: (kitVersion) => `electron-release-kit ${kitVersion}

用法：erk <命令> [参数]

  init [选项]
      写入调用发布工作流的 .github/workflows/release.yml
      --branch main  --build-command "npm run build"  --working-directory .
      --head-branch dev  --workflow-ref <ref>  --lang <zh-CN|zh-TW|en>  --print（只打印不写入）
  prepare-release [--print]
      交互准备应用版本与发布说明，--print 只预览
  version [--dry-run]
      版本门禁，输出 version / publish（不需要 node_modules）
  build [electron-builder 参数]
      用生成的发布配置打包，例如 erk build --mac --arm64
  mac-artifacts <arm64|x64> [--config <文件>]
      macOS 收尾：核对更新包、验签、冒烟加载原生桥、生成 appcast、校验 DMG
  artifact-list <mac|win|linux> <arch> [--config <文件>]
      列出需要上传的构建产物
  appcast <更新包.zip> --notes <发布说明.md> [--base <下载基址>] [--releases <发布页地址>] [--out <目录>]
      自托管发布：校验更新包与发布说明，签名并生成 appcast（不需要 GitHub）
  workflow-check
      校验安装的 kit 与调用它的工作流 major 一致
  collect <产物目录> <输出目录> [--plan <文件>]
      汇总并校验各发布目标的更新附件；--plan 另外写出发布计划
  checksums <附件目录> [产物目录] [--plan <文件>]
      只生成 SHA256SUMS.txt；--plan 回读发布计划并核对附件
  publish <附件目录> [产物目录] [--plan <文件>]
      原子发布 GitHub Release；--plan 只认计划文件与核对过的附件
  keys generate (--stdout | --out <项目外的文件>) [--lang <zh-CN|zh-TW|en>]
      生成 Sparkle EdDSA 密钥对；--out 的文件已存在时拒绝，--force 才替换
  keys check [--lang <zh-CN|zh-TW|en>]
      校验环境里的 Sparkle 公钥与私钥是否匹配
  headers <Electron 版本>
      下载 headers 并打印 SHA-256，供 sparkle.headers.sha256 录入参考
  native-smoke --arch <arch> --electron <可执行文件> [--bridge <源文件>]
      编译原生桥并用指定 Electron 加载（kit 自测用）；--bridge 指定自定义桥源码

全局选项：--lang <zh-CN|zh-TW|en>（也支持环境变量 ERK_LANG 或系统 LANG）
`,
    prepareRelease: {
      help: '用法：erk prepare-release [--print] [--lang <zh-CN|zh-TW|en>]',
      packageMissing: '请在应用的 package.json 所在目录运行 erk prepare-release。',
      versionSelect: '请选择 1–3、输入 patch/minor/major，或直接输入版本号 ',
      versionExplicit: '当前是开发版本。请输入目标稳定版本号（X.Y.Z） ',
      generateNotes: '生成发布说明？',
      notesRequired:
        '当前配置要求发布说明。请生成说明、提前准备同版 Markdown，或将 releaseNotes.strict 设为 false 后重试。',
      notesInput: '输入用户可见的改动，每行一条。输入完后按空行结束。',
      notesEmpty: '请先输入至少一条改动。',
      notesHeading: '本次更新',
      notesFallback: '本版将使用带 Release 链接的默认说明。',
      invalidConfirmation: '请输入 y 或 n。',
      apply: '写入以上文件？',
      cancelled: '已取消发版准备。',
      currentInvalid: (version) => `应用当前版本无效（${version}），请检查 package.json。`,
      currentVersion: (version) => `当前应用版本 ${version}`,
      versionChoices: (patch, minor, major) =>
        `  1) patch ${patch}（修复）\n  2) minor ${minor}（兼容的新功能）\n  3) major ${major}（不兼容变更）`,
      versionInvalid: (current) => `请输入比 ${current} 更新的稳定版本（X.Y.Z）。`,
      notesExisting: (file) => `将使用现有发布说明 ${file}。`,
      notesPath: (suggested, template) =>
        `发布说明路径（${suggested ? `回车使用 ${suggested}` : `须匹配 ${template}`}） `,
      notePathInvalid: (file, template) => `路径 ${file} 必须位于应用目录内，并匹配 ${template}。`,
      notDirectory: (path) => `说明路径的父级必须是实际目录（${path}）。`,
      noteExists: (file) => `文件 ${file} 已存在，请选择其他路径或使用现有说明。`,
      notRegularFile: (file) => `${file} 必须是普通文件。`,
      versionWriteFailed: (file) => `npm 无法同步 ${file} 的版本。请检查该文件后重试。`,
      changedSincePreview: (file) => `预览后 ${file} 已变化，请重新运行向导。`,
      preview: (current, version, files) => `\n准备 ${current} → ${version}\n将写入 ${files}`,
      done: (version) =>
        `\n已准备应用版本 ${version}。\n请检查 git diff 和 git status，然后运行 npx erk version --dry-run。\n确认后按仓库流程提交版本文件和本版说明。合并发布 PR 后由 CI 正式发布。`
    },
    workflowHeader: (kitVersion, repository) =>
      `# 由 electron-release-kit ${kitVersion} 生成。完整发布流程在 https://github.com/${repository}，本文件只是调用入口。`,
    initExists: (file) => `${file} 已存在，未覆盖；要查看将写入的内容请加 --print`,
    initDone: (file) => [
      `已写入 ${file}\n`,
      '剩余的手动步骤：',
      '1. 安装依赖（若尚未安装）：npm i -D electron-release-kit',
      "2. 主进程接入更新入口：import { initSparkle } from 'electron-release-kit/main'",
      '3. GitHub 仓库 Settings → Secrets and variables → Actions：',
      '   Variable SPARKLE_PUBLIC_ED_KEY，Secret SPARKLE_PRIVATE_KEY（生成密钥：npx erk keys generate --stdout）',
      '4. 发布说明：默认读取 changelogs/**/release-notes-v<版本号>.md，可在 release-kit.config.json 调整'
    ],
    workflowRefFallback: (version, ref) =>
      `当前 kit 版本号 ${version} 不是稳定版（X.Y.Z）：工作流引用退回可移动的 ${ref}，会随发版移动。` +
      '发版后重新运行 npx erk init 生成不可变引用，或用 --workflow-ref 指定。',
    workflowRefInvalid: (ref) =>
      `无效的工作流引用 "${ref}"：引用不能为空，也不能包含空白字符（例如 v1、v1.2.3、main）`,
    keys: {
      needOutOrStdout: '请用 --out <项目外的文件路径> 指定私钥保存位置，或用 --stdout 直接打印',
      publicKeyLabel: '公钥（填入仓库 Variable SPARKLE_PUBLIC_ED_KEY）：',
      privateKeyLabel: '私钥（填入仓库 Secret SPARKLE_PRIVATE_KEY）：',
      insideProject: (file) => `私钥不能放在项目目录内：${file}`,
      privateKeyWritten: (file) =>
        `私钥已写入 ${file}，请把文件内容填入仓库 Secret SPARKLE_PRIVATE_KEY 并妥善备份。`,
      keyExists: (file) =>
        `${file} 已存在，未覆盖。已发布的应用只认打包时写入的公钥：私钥一旦丢失或被换掉，老用户将再也收不到更新。确认要换一把新私钥请加 --force`,
      symlinkRefused: (file) => `不能通过符号链接写入私钥：${file}`,
      keysMatched: 'SPARKLE_PUBLIC_ED_KEY 与 SPARKLE_PRIVATE_KEY 格式正确且相互匹配'
    },
    usage: {
      macArtifacts: (received) =>
        '用法：erk mac-artifacts <arm64|x64> [--config <文件>]' +
        (received === undefined ? '' : `：不认识 "${received}"，架构只能是 arm64 / x64`),
      artifactList: () => '用法：erk artifact-list <mac|win|linux> <arch> [--config <文件>]',
      appcast: () =>
        '用法：erk appcast <更新包.zip> --notes <发布说明.md> [--base <下载基址>] [--releases <发布页地址>] [--out <目录>]。--base 缺省读环境变量 SPARKLE_DOWNLOAD_URL',
      collect: () => '用法：erk collect <产物目录> <输出目录> [--plan <文件>]',
      checksums: () => '用法：erk checksums <附件目录> [产物目录] [--plan <文件>]',
      publish: () => '用法：erk publish <附件目录> [产物目录] [--plan <文件>]',
      keys: () => '用法：erk keys generate | check',
      headers: () => '用法：erk headers <Electron 版本>',
      nativeSmokeElectron: () => '请用 --electron 指定 Electron 可执行文件'
    },
    build: {
      configMissing: () =>
        '--config（或 -c）后面要跟一个 electron-builder 配置文件，例如 --config electron-builder.yml',
      buildIdMissing: () =>
        '--build-id 后面要跟一个标识（字母或数字开头），例如 --build-id build-1',
      buildIdInvalid: (buildId) =>
        `--build-id 只能用字母、数字、-、_、.（字母或数字开头，64 字符以内，不能是 Windows 保留设备名或以点结尾）：${buildId}`
    },
    unknownCommand: (command) => `未知命令 "${command}"：运行 erk 查看全部命令`
  },
  'zh-TW': {
    help: (kitVersion) => `electron-release-kit ${kitVersion}

用法：erk <指令> [參數]

  init [選項]
      寫入呼叫發布工作流程的 .github/workflows/release.yml
      --branch main  --build-command "npm run build"  --working-directory .
      --head-branch dev  --workflow-ref <ref>  --lang <zh-CN|zh-TW|en>  --print（僅列印不寫入）
  prepare-release [--print]
      互動準備應用程式版本與發行說明，--print 只預覽
  version [--dry-run]
      版本門禁，輸出 version / publish（不需要 node_modules）
  build [electron-builder 參數]
      使用產生的發布設定打包，例如 erk build --mac --arm64
  mac-artifacts <arm64|x64> [--config <檔案>]
      macOS 收尾：核對更新包、驗簽、冒煙載入原生橋、產生 appcast、驗證 DMG
  artifact-list <mac|win|linux> <arch> [--config <檔案>]
      列出需要上傳的建置產物
  appcast <更新包.zip> --notes <發布說明.md> [--base <下載基址>] [--releases <發布頁位址>] [--out <目錄>]
      自架託管發布：校驗更新包與發布說明，簽名並產生 appcast（不需要 GitHub）
  workflow-check
      檢查安裝的 kit 與呼叫它的工作流程 major 版本一致
  collect <產物目錄> <輸出目錄> [--plan <檔案>]
      彙總並驗證各發布目標的更新附件；--plan 另外寫出發布計劃
  checksums <附件目錄> [產物目錄] [--plan <檔案>]
      僅產生 SHA256SUMS.txt；--plan 回讀發布計劃並核對附件
  publish <附件目錄> [產物目錄] [--plan <檔案>]
      原子發布 GitHub Release；--plan 只認計劃檔案與核對過的附件
  keys generate (--stdout | --out <專案外的檔案>) [--lang <zh-CN|zh-TW|en>]
      產生 Sparkle EdDSA 金鑰對；--out 的檔案已存在時拒絕，--force 才替換
  keys check [--lang <zh-CN|zh-TW|en>]
      檢查環境中的 Sparkle 公鑰與私鑰是否配對
  headers <Electron 版本>
      下載 headers 並印出 SHA-256，供 sparkle.headers.sha256 設定參考
  native-smoke --arch <arch> --electron <執行檔> [--bridge <原始碼>]
      編譯原生橋並以指定 Electron 載入（kit 自測用）；--bridge 指定自訂橋原始碼

全域選項：--lang <zh-CN|zh-TW|en>（亦支援環境變數 ERK_LANG 或系統 LANG）
`,
    prepareRelease: {
      help: '用法：erk prepare-release [--print] [--lang <zh-CN|zh-TW|en>]',
      packageMissing: '請在應用程式的 package.json 所在目錄執行 erk prepare-release。',
      versionSelect: '請選擇 1–3、輸入 patch/minor/major，或直接輸入版本號 ',
      versionExplicit: '目前是開發版本。請輸入目標穩定版本號（X.Y.Z） ',
      generateNotes: '產生發行說明？',
      notesRequired:
        '目前的設定要求發行說明。請產生說明、預先準備同版本的 Markdown，或將 releaseNotes.strict 設為 false 後重試。',
      notesInput: '輸入使用者可見的變更，每行一項。輸入完成後按空白行結束。',
      notesEmpty: '請先輸入至少一項變更。',
      notesHeading: '本次更新',
      notesFallback: '本版會使用附有 Release 連結的預設說明。',
      invalidConfirmation: '請輸入 y 或 n。',
      apply: '寫入以上檔案？',
      cancelled: '已取消發行準備。',
      currentInvalid: (version) => `應用程式目前的版本無效（${version}），請檢查 package.json。`,
      currentVersion: (version) => `目前的應用程式版本 ${version}`,
      versionChoices: (patch, minor, major) =>
        `  1) patch ${patch}（修正）\n  2) minor ${minor}（相容的新功能）\n  3) major ${major}（不相容變更）`,
      versionInvalid: (current) => `請輸入比 ${current} 更新的穩定版本（X.Y.Z）。`,
      notesExisting: (file) => `將使用現有發行說明 ${file}。`,
      notesPath: (suggested, template) =>
        `發行說明路徑（${suggested ? `按 Enter 使用 ${suggested}` : `須符合 ${template}`}） `,
      notePathInvalid: (file, template) =>
        `路徑 ${file} 必須位於應用程式目錄內，且符合 ${template}。`,
      notDirectory: (path) => `說明路徑的上層必須是實際目錄（${path}）。`,
      noteExists: (file) => `檔案 ${file} 已存在，請選擇其他路徑或使用現有說明。`,
      notRegularFile: (file) => `${file} 必須是一般檔案。`,
      versionWriteFailed: (file) => `npm 無法同步 ${file} 的版本。請檢查該檔案後重試。`,
      changedSincePreview: (file) => `預覽後 ${file} 已變更，請重新執行引導指令。`,
      preview: (current, version, files) => `\n準備 ${current} → ${version}\n將寫入 ${files}`,
      done: (version) =>
        `\n已準備應用程式版本 ${version}。\n請檢查 git diff 和 git status，然後執行 npx erk version --dry-run。\n確認後依儲存庫流程提交版本檔案和本版說明。合併發行 PR 後由 CI 正式發行。`
    },
    workflowHeader: (kitVersion, repository) =>
      `# 由 electron-release-kit ${kitVersion} 產生。完整發布流程在 https://github.com/${repository}，本檔案僅為呼叫入口。`,
    initExists: (file) => `${file} 已存在，未覆蓋；若要預覽將寫入的內容請加上 --print`,
    initDone: (file) => [
      `已寫入 ${file}\n`,
      '剩餘的手動步驟：',
      '1. 安裝相依套件（若尚未安裝）：npm i -D electron-release-kit',
      "2. 主程序接入更新入口：import { initSparkle } from 'electron-release-kit/main'",
      '3. GitHub 儲存庫 Settings → Secrets and variables → Actions：',
      '   Variable SPARKLE_PUBLIC_ED_KEY，Secret SPARKLE_PRIVATE_KEY（產生金鑰：npx erk keys generate --stdout）',
      '4. 發布說明：預設讀取 changelogs/**/release-notes-v<版本號>.md，可在 release-kit.config.json 調整'
    ],
    workflowRefFallback: (version, ref) =>
      `目前 kit 版本號 ${version} 不是穩定版（X.Y.Z）：工作流程引用退回可移動的 ${ref}，會隨發版移動。` +
      '發版後重新執行 npx erk init 產生不可變引用，或用 --workflow-ref 指定。',
    workflowRefInvalid: (ref) =>
      `無效的工作流程引用 "${ref}"：引用不能為空，也不能包含空白字元（例如 v1、v1.2.3、main）`,
    keys: {
      needOutOrStdout: '請使用 --out <專案外的檔案路徑> 指定私鑰儲存位置，或使用 --stdout 直接列印',
      publicKeyLabel: '公鑰（填入儲存庫 Variable SPARKLE_PUBLIC_ED_KEY）：',
      privateKeyLabel: '私鑰（填入儲存庫 Secret SPARKLE_PRIVATE_KEY）：',
      insideProject: (file) => `私鑰不能放在專案目錄內：${file}`,
      privateKeyWritten: (file) =>
        `私鑰已寫入 ${file}，請將檔案內容填入儲存庫 Secret SPARKLE_PRIVATE_KEY 並妥善備份。`,
      keyExists: (file) =>
        `${file} 已存在，未覆蓋。已發布的應用程式只認打包時寫入的公鑰：私鑰一旦遺失或被換掉，舊用戶將再也收不到更新。確認要換一把新私鑰請加 --force`,
      symlinkRefused: (file) => `不能透過符號連結寫入私鑰：${file}`,
      keysMatched: 'SPARKLE_PUBLIC_ED_KEY 與 SPARKLE_PRIVATE_KEY 格式正確且相互配對'
    },
    usage: {
      macArtifacts: (received) =>
        '用法：erk mac-artifacts <arm64|x64> [--config <檔案>]' +
        (received === undefined ? '' : `：不認識 "${received}"，架構只能是 arm64 / x64`),
      artifactList: () => '用法：erk artifact-list <mac|win|linux> <arch> [--config <檔案>]',
      appcast: () =>
        '用法：erk appcast <更新包.zip> --notes <發布說明.md> [--base <下載基址>] [--releases <發布頁位址>] [--out <目錄>]。--base 預設讀取環境變數 SPARKLE_DOWNLOAD_URL',
      collect: () => '用法：erk collect <產物目錄> <輸出目錄> [--plan <檔案>]',
      checksums: () => '用法：erk checksums <附件目錄> [產物目錄] [--plan <檔案>]',
      publish: () => '用法：erk publish <附件目錄> [產物目錄] [--plan <檔案>]',
      keys: () => '用法：erk keys generate | check',
      headers: () => '用法：erk headers <Electron 版本>',
      nativeSmokeElectron: () => '請使用 --electron 指定 Electron 執行檔'
    },
    build: {
      configMissing: () =>
        '--config（或 -c）後面要跟一個 electron-builder 設定檔，例如 --config electron-builder.yml',
      buildIdMissing: () =>
        '--build-id 後面要跟一個識別碼（字母或數字開頭），例如 --build-id build-1',
      buildIdInvalid: (buildId) =>
        `--build-id 只能用字母、數字、-、_、.（字母或數字開頭，64 字元以內，不能是 Windows 保留裝置名稱或以點結尾）：${buildId}`
    },
    unknownCommand: (command) => `未知指令 "${command}"：執行 erk 查看全部指令`
  },
  en: {
    help: (kitVersion) => `electron-release-kit ${kitVersion}

Usage: erk <command> [options]

  init [options]
      Write .github/workflows/release.yml to invoke the reusable release workflow
      --branch main  --build-command "npm run build"  --working-directory .
      --head-branch dev  --workflow-ref <ref>  --lang <zh-CN|zh-TW|en>  --print (preview only)
  prepare-release [--print]
      Prepare the app version and release notes interactively. Use --print to preview.
  version [--dry-run]
      Version gate; outputs version / publish (no node_modules required)
  build [electron-builder args]
      Package using the generated release config, e.g. erk build --mac --arm64
  mac-artifacts <arm64|x64> [--config <file>]
      macOS finalize: verify the update archive, verify signature, load-smoke native bridge, generate appcast, verify DMG
  artifact-list <mac|win|linux> <arch> [--config <file>]
      List build artifacts to upload
  appcast <update.zip> --notes <release-notes.md> [--base <download-base>] [--releases <releases-url>] [--out <dir>]
      Self-hosted publishing: verify the update archive and release notes, sign and generate the appcast (no GitHub required)
  workflow-check
      Verify installed kit major version matches the calling workflow
  collect <artifacts-dir> <output-dir> [--plan <file>]
      Collect and validate update assets across all declared targets; --plan also writes a release plan
  checksums <assets-dir> [artifacts-dir] [--plan <file>]
      Generate SHA256SUMS.txt only; --plan re-reads the release plan and verifies the assets against it
  publish <assets-dir> [artifacts-dir] [--plan <file>]
      Atomically publish the GitHub Release; --plan only trusts the plan file and the verified assets
  keys generate (--stdout | --out <file-outside-project>) [--lang <zh-CN|zh-TW|en>]
      Generate a Sparkle EdDSA key pair; refuses to overwrite an existing --out file unless --force
  keys check [--lang <zh-CN|zh-TW|en>]
      Verify that SPARKLE_PUBLIC_ED_KEY matches SPARKLE_PRIVATE_KEY
  headers <electron-version>
      Download Electron headers and print SHA-256 for sparkle.headers.sha256
  native-smoke --arch <arch> --electron <executable> [--bridge <source>]
      Compile the native bridge and load-smoke it in Electron; --bridge specifies a custom .m file

Global options: --lang <zh-CN|zh-TW|en> (also honors ERK_LANG or system LANG)
`,
    prepareRelease: {
      help: 'Usage: erk prepare-release [--print] [--lang <zh-CN|zh-TW|en>]',
      packageMissing:
        "Run erk prepare-release from the directory containing the app's package.json.",
      versionSelect: 'Choose 1–3, enter patch/minor/major, or enter a version ',
      versionExplicit:
        'The app is on a development version. Enter the target stable version (X.Y.Z) ',
      generateNotes: 'Generate release notes?',
      notesRequired:
        'This project requires release notes. Generate them, add the Markdown for this version, or set releaseNotes.strict to false and try again.',
      notesInput: 'Enter one user-visible change per line. Submit a blank line when done.',
      notesEmpty: 'Enter at least one change first.',
      notesHeading: "What's new",
      notesFallback: 'This version will use the default notes with a link to the Release.',
      invalidConfirmation: 'Enter y or n.',
      apply: 'Write these files?',
      cancelled: 'Release preparation cancelled.',
      currentInvalid: (version) => `The app version is invalid (${version}). Check package.json.`,
      currentVersion: (version) => `Current app version ${version}`,
      versionChoices: (patch, minor, major) =>
        `  1) patch ${patch} (fixes)\n  2) minor ${minor} (compatible features)\n  3) major ${major} (breaking changes)`,
      versionInvalid: (current) => `Enter a stable version (X.Y.Z) newer than ${current}.`,
      notesExisting: (file) => `Using existing release notes at ${file}.`,
      notesPath: (suggested, template) =>
        `Release notes path (${suggested ? `Enter for ${suggested}` : `must match ${template}`}) `,
      notePathInvalid: (file, template) =>
        `The path ${file} must be inside the app directory and match ${template}.`,
      notDirectory: (path) => `The release notes require a regular parent directory (${path}).`,
      noteExists: (file) =>
        `${file} already exists. Choose another path or use the existing notes.`,
      notRegularFile: (file) => `${file} must be a regular file.`,
      versionWriteFailed: (file) =>
        `npm could not update the version in ${file}. Check the file and try again.`,
      changedSincePreview: (file) => `${file} changed after the preview. Run the wizard again.`,
      preview: (current, version, files) =>
        `\nPreparing ${current} → ${version}\nFiles to write: ${files}`,
      done: (version) =>
        `\nPrepared app version ${version}.\nReview git diff and git status, then run npx erk version --dry-run.\nCommit the version files and any new notes through your usual PR workflow. CI publishes after the release PR is merged.`
    },
    workflowHeader: (kitVersion, repository) =>
      `# Generated by electron-release-kit ${kitVersion}. Full release workflow: https://github.com/${repository} (this file is only the caller).`,
    initExists: (file) =>
      `${file} already exists and was not overwritten; pass --print to preview the generated content`,
    initDone: (file) => [
      `Wrote ${file}\n`,
      'Remaining manual steps:',
      '1. Install the package (if not installed yet): npm i -D electron-release-kit',
      "2. Wire the updater in your main process: import { initSparkle } from 'electron-release-kit/main'",
      '3. In GitHub Settings → Secrets and variables → Actions:',
      '   Add Variable SPARKLE_PUBLIC_ED_KEY and Secret SPARKLE_PRIVATE_KEY (generate keys: npx erk keys generate --stdout)',
      '4. Release notes: defaults to changelogs/**/release-notes-v<version>.md (configurable via release-kit.config.json)'
    ],
    workflowRefFallback: (version, ref) =>
      `Kit version ${version} is not a stable release (X.Y.Z): falling back to the mutable ${ref} tag, which moves on each release. ` +
      'Re-run npx erk init after the release to pin an immutable ref, or pass --workflow-ref.',
    workflowRefInvalid: (ref) =>
      `Invalid workflow ref "${ref}": a ref must not be empty or contain whitespace (e.g. v1, v1.2.3, main)`,
    keys: {
      needOutOrStdout:
        'Specify --out <file-outside-project> to save the private key, or pass --stdout to print it',
      publicKeyLabel: 'Public key (save in repository Variable SPARKLE_PUBLIC_ED_KEY):',
      privateKeyLabel: 'Private key (save in repository Secret SPARKLE_PRIVATE_KEY):',
      insideProject: (file) => `Private key cannot be placed inside the project directory: ${file}`,
      privateKeyWritten: (file) =>
        `Private key written to ${file}. Save its contents in repository Secret SPARKLE_PRIVATE_KEY and back it up safely.`,
      keyExists: (file) =>
        `${file} already exists and was not overwritten. Published apps only trust the public key baked in at build time: if the private key is lost or replaced, existing users can no longer update. Pass --force to generate a new key anyway`,
      symlinkRefused: (file) =>
        `Refusing to write the private key through a symbolic link: ${file}`,
      keysMatched: 'SPARKLE_PUBLIC_ED_KEY and SPARKLE_PRIVATE_KEY are valid and match'
    },
    usage: {
      macArtifacts: (received) =>
        'Usage: erk mac-artifacts <arm64|x64> [--config <file>]' +
        (received === undefined
          ? ''
          : `: unrecognized "${received}"; the arch must be arm64 or x64`),
      artifactList: () => 'Usage: erk artifact-list <mac|win|linux> <arch> [--config <file>]',
      appcast: () =>
        'Usage: erk appcast <update.zip> --notes <release-notes.md> [--base <download-base>] [--releases <releases-url>] [--out <dir>]. --base defaults to the SPARKLE_DOWNLOAD_URL environment variable',
      collect: () => 'Usage: erk collect <artifacts-dir> <output-dir> [--plan <file>]',
      checksums: () => 'Usage: erk checksums <assets-dir> [artifacts-dir] [--plan <file>]',
      publish: () => 'Usage: erk publish <assets-dir> [artifacts-dir] [--plan <file>]',
      keys: () => 'Usage: erk keys generate | check',
      headers: () => 'Usage: erk headers <electron-version>',
      nativeSmokeElectron: () => 'Specify the Electron executable with --electron'
    },
    build: {
      configMissing: () =>
        '--config (or -c) must be followed by an electron-builder config file, e.g. --config electron-builder.yml',
      buildIdMissing: () =>
        '--build-id must be followed by an identifier (starting with a letter or digit), e.g. --build-id build-1',
      buildIdInvalid: (buildId) =>
        `--build-id only accepts letters, digits, -, _, . (starting with a letter or digit, at most 64 characters, never a Windows reserved device name and never ending with a dot): ${buildId}`
    },
    unknownCommand: (command) => `Unknown command "${command}". Run erk to list all commands`
  }
}

export function getCliMessages(locale) {
  return MESSAGES[locale] || MESSAGES['zh-CN']
}

/** 解析交互式语言选择：支持序号 1/2/3、空输入回退默认值或直接输入语言代码。 */
export function parseLocaleChoice(raw, fallback = 'zh-CN') {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return fallback
  const byIndex = LOCALE_CHOICES.find((item) => item.index === trimmed)
  if (byIndex) return byIndex.locale
  return normalizeLocale(trimmed)
}

/** 在交互式终端中提示用户选择输出语言，EOF 时安全回退默认语言。 */
export async function promptLocale({
  input = process.stdin,
  output = process.stdout,
  env = process.env
} = {}) {
  const fallback = resolveLocale(undefined, env)
  const fallbackChoice =
    LOCALE_CHOICES.find((item) => item.locale === fallback) || LOCALE_CHOICES[0]
  output.write('? Select language / 选择语言 / 選擇語言:\n')
  for (const choice of LOCALE_CHOICES) {
    output.write(`  ${choice.index}) ${choice.label}\n`)
  }
  const ask = () =>
    output.write(`Choose [1-3] (Enter = ${fallbackChoice.index} ${fallbackChoice.label}): `)
  const rl = createInterface({ input, output })
  try {
    ask()
    for await (const answer of rl) {
      const picked = parseLocaleChoice(answer, fallback)
      if (picked) return picked
      output.write('Please enter 1, 2, or 3 / 请输入 1、2 或 3 / 請輸入 1、2 或 3\n')
      ask()
    }
    return fallback
  } finally {
    rl.close()
  }
}
