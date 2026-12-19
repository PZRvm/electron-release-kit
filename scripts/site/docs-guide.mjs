export function buildDocsGuide({
  t,
  version,
  esc,
  icon,
  snippet,
  command,
  link,
  more,
  docsAssets,
  topicLinks = []
}) {
  const title = t('Documentation & Usage Guide', '使用文档与框架指南', '使用文件與框架指南')
  const seoTitle = t(
    'Electron Release Kit Docs & Guide',
    'Electron Release Kit（ERK）完整使用文档',
    'Electron Release Kit（ERK）完整使用文件'
  )
  const lead = t(
    'Complete usage guide for Electron Release Kit (ERK): architecture, 5-stage GitHub Actions pipeline, Sparkle integration, multi-target config, and CLI.',
    '全面掌握 Electron Release Kit（ERK）：框架分工、五阶段 GitHub Actions 发布流水线、主进程 Sparkle 接入、多目标配置与常用 CLI 命令。',
    '全面掌握 Electron Release Kit（ERK）：框架分工、五階段 GitHub Actions 發布流水線、主程序 Sparkle 串接、多目標設定與常用 CLI 指令。'
  )

  const directoryItems = [
    {
      href: '../quickstart/',
      title: t('Quickstart', '快速接入', '快速接入'),
      desc: t(
        'Five-step setup from installation to your first verified GitHub Release.',
        '从安装依赖到完成首个 GitHub Release 的五步接入清单。',
        '從安裝相依套件到完成首個 GitHub Release 的五步接入清單。'
      )
    },
    {
      href: '../configuration/',
      title: t('Configuration', '配置指南', '設定指南'),
      desc: t(
        'Full release-kit.config schema, 6 build targets, workflow inputs, and secrets.',
        'release-kit.config 完整结构、6 个构建目标、工作流输入与机密参考。',
        'release-kit.config 完整結構、6 個建置目標、工作流程輸入與機密參考。'
      )
    },
    {
      href: '../api/',
      title: t('API & CLI', 'API 与命令行', 'API 與命令列'),
      desc: t(
        'Main-process Sparkle API, event lifecycle, erk commands, and trial helpers.',
        '主进程 Sparkle 接口、事件生命周期、erk 子命令与本地试用助手。',
        '主程序 Sparkle 介面、事件生命週期、erk 子指令與本地試用助手。'
      )
    },
    {
      href: '../how-it-works/',
      title: t('How It Works', '工作原理', '工作原理'),
      desc: t(
        '5-stage release pipeline, standard asset matrix, key isolation, and security boundaries.',
        '五阶段发布流水线、标准产物清单、私钥隔离与工程安全边界。',
        '五階段發布流水線、標準產物清單、私鑰隔離與工程安全邊界。'
      )
    },
    {
      href: '../faq/',
      title: t('FAQ & Debugging', '常见问题', '常見問題'),
      desc: t(
        'Troubleshooting updates, signing, version gates, and local HTTP feed debugging.',
        '更新体验、签名配置、版本门禁排错与本机 HTTP 更新联调步骤。',
        '更新體驗、簽章設定、版本門禁排錯與本機 HTTP 更新聯調步驟。'
      )
    },
    {
      href: '../#guides',
      title: t('Release Guides', '发版指南', '發布指南'),
      desc: t(
        'Specialized topic guides covering Sparkle, electron-updater, troubleshooting, and multi-arch builds.',
        '九篇专题指南，详解 Sparkle、electron-updater 选型、报错排查与多架构打包。',
        '九篇專題指南，詳解 Sparkle、electron-updater 選型、報錯排查與多架構打包。'
      )
    }
  ]

  const directoryHtml = `<nav class="docs-index" aria-label="${esc(
    t('Documentation directory', '文档目录索引', '文件目錄索引')
  )}">${directoryItems
    .map(
      (item) =>
        `<a class="docs-index-item" href="${item.href}"><span class="docs-index-head"><span class="docs-index-title">${esc(item.title)}</span>${icon('arrow')}</span><span class="docs-index-desc">${esc(item.desc)}</span></a>`
    )
    .join('')}</nav>`

  const sections = [
    {
      id: 'overview',
      text: t('How Electron Release Kit works', '框架总览与分工边界', '框架總覽與分工邊界')
    },
    {
      id: 'workflow',
      text: t('End-to-end release workflow', '端到端发版流程', '端到端發布流程')
    },
    {
      id: 'integration',
      text: t('App integration across platforms', '三端应用内更新接入', '三端應用程式更新串接')
    },
    {
      id: 'configuration',
      text: t('Configuration & common scenarios', '配置与常见场景', '設定與常見場景')
    },
    {
      id: 'cli',
      text: t(
        'CLI commands & local verification',
        '常用 CLI 命令与本地验证',
        '常用 CLI 指令與本地驗證'
      )
    },
    {
      id: 'guides',
      text: t('Release guides & next steps', '专题指南与下一步', '專題指南與下一步')
    }
  ]

  const table = (headers, rows) =>
    `<div class="table-wrap" tabindex="0"><table><thead><tr>${headers
      .map((h) => `<th>${h}</th>`)
      .join('')}</tr></thead><tbody>${rows
      .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
      .join('')}</tbody></table></div>`

  const archAlt = t(
    'Electron Release Kit end-to-end architecture',
    'Electron Release Kit 全链路架构图',
    'Electron Release Kit 全鏈路架構圖'
  )

  const overviewHtml = `<section id="${sections[0].id}">
    <h2>${esc(sections[0].text)}</h2>
    <p>${t(
      'Electron Release Kit layers automated release verification and auto-update plumbing onto your existing <code>electron-builder</code> project without rewriting how you build or package.',
      'Electron Release Kit 建立在现有的 <code>electron-builder</code> 项目之上，负责多端发布校验与自动更新链路，无需重写原有的构建或打包配置。',
      'Electron Release Kit 建立在現有的 <code>electron-builder</code> 專案之上，負責多端發布驗證與自動更新鏈路，無須重寫原有的建置或打包設定。'
    )}</p>
    ${table(
      [
        t('Layer', '职责划分', '職責劃分'),
        t('What stays in your project', '项目保留不变的部分', '專案保留不變的部分'),
        t('What the kit automates', '由工具包自动接管的部分', '由套件自動接管的部分')
      ],
      [
        [
          t(
            '<strong>Packaging</strong>',
            '<strong>应用打包</strong>',
            '<strong>應用程式打包</strong>'
          ),
          t(
            'Your existing <code>electron-builder</code> config (<code>electron-builder.yml</code>, <code>package.json</code> <code>build</code> field, <code>extends</code>, JSON5/TOML/TS), custom <code>afterPack</code> hooks, and <code>.npmrc</code> mirror settings.',
            '保留原有的 <code>electron-builder</code> 配置（<code>electron-builder.yml</code>、<code>package.json</code> 的 <code>build</code> 字段、<code>extends</code>、JSON5/TOML/TS）、已有 <code>afterPack</code> 钩子以及 <code>.npmrc</code> 镜像设置。',
            '保留原有的 <code>electron-builder</code> 設定（<code>electron-builder.yml</code>、<code>package.json</code> 的 <code>build</code> 欄位、<code>extends</code>、JSON5/TOML/TS）、既有 <code>afterPack</code> 鉤子與 <code>.npmrc</code> 鏡像設定。'
          ),
          t(
            '<code>erk build</code> generates a temporary release config that chains your <code>afterPack</code> hook, embeds <code>Sparkle.framework</code> + N-API v8 bridge on macOS, applies ad-hoc signing when no certificate is present, and standardizes installer filenames.',
            '<code>erk build</code> 自动生成临时发布配置：先串接你的 <code>afterPack</code> 钩子，在 macOS 嵌入 <code>Sparkle.framework</code> 与 N-API v8 原生桥，无证书时启用 ad-hoc 签名，并统一安装包文件名模板。',
            '<code>erk build</code> 自動產生暫存發布設定：先串接你的 <code>afterPack</code> 鉤子，在 macOS 嵌入 <code>Sparkle.framework</code> 與 N-API v8 原生橋，無憑證時啟用 ad-hoc 簽章，並統一安裝檔檔名範本。'
          )
        ],
        [
          t(
            '<strong>CI Pipeline</strong>',
            '<strong>发布流水线</strong>',
            '<strong>發布流水線</strong>'
          ),
          t(
            'A short caller workflow at <code>.github/workflows/release.yml</code> specifying your release branch, build command, and optional secrets.',
            '仓库内仅维护一份精简的 <code>.github/workflows/release.yml</code> 入口，声明发布分支、构建命令与可选机密。',
            '儲存庫內僅維護一份精簡的 <code>.github/workflows/release.yml</code> 入口，宣告發布分支、建置指令與選用機密。'
          ),
          t(
            `Reusable workflow <code>release.yml@v${esc(version)}</code> runs the 5-stage pipeline: fast version gate, parallel multi-target builds, macOS finalization, cross-target collection, and atomic GitHub Release publishing.`,
            `可复用工作流 <code>release.yml@v${esc(version)}</code> 自动执行五阶段流水线：秒级版本门禁、多目标并行打包、macOS 收尾验签、跨平台汇总校验与原子发布。`,
            `可重複使用工作流程 <code>release.yml@v${esc(version)}</code> 自動執行五階段流水線：秒級版本門禁、多目標平行打包、macOS 收尾驗簽、跨平台彙總驗證與原子發布。`
          )
        ],
        [
          t(
            '<strong>Auto-Update</strong>',
            '<strong>应用内更新</strong>',
            '<strong>應用程式更新</strong>'
          ),
          t(
            'Your existing <code>electron-updater</code> logic on Windows and Linux, plus a few lines calling <code>initSparkle()</code> in the macOS main process.',
            'Windows 与 Linux 继续沿用已有的 <code>electron-updater</code> 逻辑；macOS 主进程仅需几行代码调用 <code>initSparkle()</code>。',
            'Windows 與 Linux 繼續沿用既有的 <code>electron-updater</code> 邏輯；macOS 主程序僅需幾行程式碼呼叫 <code>initSparkle()</code>。'
          ),
          t(
            'Zero-dependency <code>electron-release-kit/main</code> (ESM &amp; CJS) talks to official <code>Sparkle.framework</code>; CI produces verified <code>appcast-*.xml</code>, <code>latest.yml</code>, and <code>latest-linux*.yml</code> feeds.',
            '零运行时依赖的 <code>electron-release-kit/main</code>（同时支持 ESM 与 CJS）对接官方 <code>Sparkle.framework</code>；CI 自动签发并校验 <code>appcast-*.xml</code>、<code>latest.yml</code> 与 <code>latest-linux*.yml</code> 更新清单。',
            '零執行期相依的 <code>electron-release-kit/main</code>（同時支援 ESM 與 CJS）對接官方 <code>Sparkle.framework</code>；CI 自動簽發並驗證 <code>appcast-*.xml</code>、<code>latest.yml</code> 與 <code>latest-linux*.yml</code> 更新清單。'
          )
        ]
      ]
    )}
    <h3>${esc(t('Prerequisites & support matrix', '前置条件与依赖支持矩阵', '前置條件與相依支援矩陣'))}</h3>
    <p>${t(
      `Auto-update feeds point to public GitHub Release download URLs (<code>…/releases/latest/download/&lt;file&gt;</code>), so a project on the GitHub release flow needs a <strong>public</strong> repository — <code>erk collect</code> explicitly rejects private ones. The exception is a macOS app that already has its own pipeline and update server: turn on <code>sparkleOnly</code> to borrow Sparkle alone and run <code>erk appcast</code> after packaging, with no GitHub involved — see ${link('../configuration/#11-existing-release-pipeline-and-update-server-borrow-sparkle-only', 'recipe 11')}. Versions are checked at the start of <code>erk build</code>:`,
      `自动更新源指向 GitHub Releases 公开下载地址（<code>…/releases/latest/download/&lt;file&gt;</code>），因此走 GitHub 发布流程的项目，仓库必须为<strong>公开仓库</strong>，<code>erk collect</code> 会明确拒绝私有仓库。例外是已有自己的发布流程和更新服务器的 macOS 应用：打开 <code>sparkleOnly</code> 只借 Sparkle，打包后运行 <code>erk appcast</code>，全程不依赖 GitHub，见 ${link('../configuration/#11-项目已有发布流程和更新服务器只借用-sparkle', '配方 11')}。<code>erk build</code> 启动时会核对主要依赖版本：`,
      `自動更新來源指向 GitHub Releases 公開下載位址（<code>…/releases/latest/download/&lt;file&gt;</code>），因此走 GitHub 發布流程的專案，儲存庫必須為<strong>公開儲存庫</strong>，<code>erk collect</code> 會明確拒絕私有儲存庫。例外是已有自己的發布流程與更新伺服器的 macOS 應用程式：開啟 <code>sparkleOnly</code> 只借 Sparkle，打包後執行 <code>erk appcast</code>，全程不依賴 GitHub，見 ${link('../configuration/#11-專案已有發布流程和更新伺服器只借用-sparkle', '配方 11')}。<code>erk build</code> 啟動時會核對主要相依版本：`
    )}</p>
    ${table(
      [
        t('Dependency', '依赖项', '相依項目'),
        t('Supported range', '支持范围', '支援範圍'),
        t('Notes', '说明', '說明')
      ],
      [
        [
          'Node.js',
          '≥ 20',
          t(
            'Verified on 22 (CI) and 26; version gate uses Node built-ins only.',
            '已在 22（CI）与 26 验证；版本门禁仅依赖 Node 内置模块。',
            '已在 22（CI）與 26 驗證；版本門禁僅相依 Node 內建模組。'
          )
        ],
        [
          '<code>electron-builder</code>',
          '26.x',
          t(
            'Verified on 26.18.0; other majors may differ in manifest layout.',
            '已在 26.18.0 验证；其它大版本的更新清单格式可能存在差异。',
            '已在 26.18.0 驗證；其他大版本的更新清單格式可能存在差異。'
          )
        ],
        [
          'Electron',
          '33 – 45',
          t(
            'Verified on 33 &amp; 45 (load smoke) and 45.3.0 (full pipeline); N-API v8 bridge is decoupled from Electron version.',
            '已在 33、45（原生桥加载冒烟）与 45.3.0（全流程）验证；N-API v8 原生桥与 Electron 版本解耦。',
            '已在 33、45（原生橋載入冒煙）與 45.3.0（全流程）驗證；N-API v8 原生橋與 Electron 版本解耦。'
          )
        ],
        [
          '<code>electron-updater</code>',
          t(
            '≥ 6.6.4 for <code>win-arm64</code>',
            '发布 <code>win-arm64</code> 时 ≥ 6.6.4',
            '發布 <code>win-arm64</code> 時 ≥ 6.6.4'
          ),
          t(
            'Older versions install x64 packages on ARM64 Windows; <code>erk build --win --arm64</code> fails fast if below 6.6.4.',
            '更早版本在 ARM64 设备上会误装 x64 安装包；低于 6.6.4 时 <code>erk build --win --arm64</code> 会直接报错。',
            '更早版本在 ARM64 裝置上會誤裝 x64 安裝套件；低於 6.6.4 時 <code>erk build --win --arm64</code> 會直接報錯。'
          )
        ],
        [
          'Sparkle',
          t('2.10.1 (pinned)', '2.10.1（钉死）', '2.10.1（釘死）'),
          t(
            'SHA-256 pinned in <code>sdk/sparkle.json</code>; default minimum macOS deployment target is 13.0.',
            '版本与 SHA-256 钉死在 <code>sdk/sparkle.json</code>；默认最低 macOS 系统版本为 13.0。',
            '版本與 SHA-256 釘死在 <code>sdk/sparkle.json</code>；預設最低 macOS 系統版本為 13.0。'
          )
        ]
      ]
    )}
    <figure class="doc-figure">
      <img width="1280" height="${t(755, 788, 762)}" loading="lazy" src="${docsAssets}${t('en/', '', 'zh-TW/')}architecture-overview.png" alt="${esc(archAlt)}">
      <figcaption>${esc(archAlt)}</figcaption>
    </figure>
  </section>`

  const workflowHtml = `<section id="${sections[1].id}">
    <h2>${esc(sections[1].text)}</h2>
    <p>${t(
      'From initial setup to delivering verified updates to end users, every release follows one deterministic path:',
      '从首次接入到向用户推送经过校验的自动更新，每次发布都遵循同一条可重复的链路：',
      '從首次接入到向使用者推送經過驗證的自動更新，每次發布都遵循同一條可重複的鏈路：'
    )}</p>
    <ol class="docs-flow">
      <li>${t(
        '<strong>Generate the workflow</strong> — run <code>npx erk init</code> at the repository root to write <code>.github/workflows/release.yml</code> pinned to <code>@v' +
          esc(version) +
          '</code>. Confirm the release branch (<code>main</code>) and <code>build-command</code> (<code>npm run build</code>).',
        '<strong>生成发布工作流</strong>——在仓库根目录运行 <code>npx erk init</code>，写出指向 <code>@v' +
          esc(version) +
          '</code> 的 <code>.github/workflows/release.yml</code>，并核对发布分支（<code>main</code>）与 <code>build-command</code>（<code>npm run build</code>）。',
        '<strong>產生發布工作流程</strong>——在儲存庫根目錄執行 <code>npx erk init</code>，寫出指向 <code>@v' +
          esc(version) +
          '</code> 的 <code>.github/workflows/release.yml</code>，並確認發布分支（<code>main</code>）與 <code>build-command</code>（<code>npm run build</code>）。'
      )}</li>
      <li>${t(
        '<strong>Provision Sparkle EdDSA keys</strong> — for macOS targets, run <code>npx erk keys generate --stdout</code> in a private local terminal. Save the public key in GitHub <strong>Variables</strong> as <code>SPARKLE_PUBLIC_ED_KEY</code> and the private key in <strong>Secrets</strong> as <code>SPARKLE_PRIVATE_KEY</code> (skip both if publishing Windows/Linux only).',
        '<strong>配置 Sparkle EdDSA 密钥</strong>——包含 macOS 目标时，在本地私有终端运行 <code>npx erk keys generate --stdout</code>。将公钥存入仓库 <strong>Variables</strong>（<code>SPARKLE_PUBLIC_ED_KEY</code>），私钥存入 <strong>Secrets</strong>（<code>SPARKLE_PRIVATE_KEY</code>）；只发 Windows / Linux 时两项留空。',
        '<strong>設定 Sparkle EdDSA 金鑰</strong>——包含 macOS 目標時，在本機私有終端機執行 <code>npx erk keys generate --stdout</code>。將公鑰存入儲存庫 <strong>Variables</strong>（<code>SPARKLE_PUBLIC_ED_KEY</code>），私鑰存入 <strong>Secrets</strong>（<code>SPARKLE_PRIVATE_KEY</code>）；只發 Windows / Linux 時兩項留空。'
      )}</li>
      <li>${t(
        '<strong>Connect in-app updates</strong> — initialize <code>initSparkle()</code> after <code>app.whenReady()</code> for macOS and keep <code>electron-updater</code> for Windows and Linux.',
        '<strong>接入应用内更新</strong>——在 macOS 主进程的 <code>app.whenReady()</code> 后调用 <code>initSparkle()</code>，Windows 与 Linux 保留 <code>electron-updater</code>。',
        '<strong>串接應用程式更新</strong>——在 macOS 主程序的 <code>app.whenReady()</code> 後呼叫 <code>initSparkle()</code>，Windows 與 Linux 保留 <code>electron-updater</code>。'
      )}</li>
      <li>${t(
        '<strong>Prepare the release</strong> — run <code>npx erk prepare-release</code> beside your app’s <code>package.json</code> to bump the stable <code>X.Y.Z</code> version, sync the npm lockfile, and create or validate <code>changelogs/**/release-notes-v&lt;version&gt;.md</code>.',
        '<strong>准备版本号与发布说明</strong>——在应用 <code>package.json</code> 所在目录运行 <code>npx erk prepare-release</code>，同步更新稳定版本号 <code>X.Y.Z</code> 与 npm 锁文件，并创建或校验 <code>changelogs/**/release-notes-v&lt;version&gt;.md</code>。',
        '<strong>準備版本號與發行說明</strong>——在應用程式 <code>package.json</code> 所在目錄執行 <code>npx erk prepare-release</code>，同步更新穩定版本號 <code>X.Y.Z</code> 與 npm 鎖定檔，並建立或驗證 <code>changelogs/**/release-notes-v&lt;version&gt;.md</code>。'
      )}</li>
      <li>${t(
        '<strong>Merge a same-repo PR</strong> — merge a pull request from a branch in the same repository into your release branch (fork PRs are blocked; docs-only PRs skip packaging once the current tag is published).',
        '<strong>合并同仓库 PR</strong>——从同一仓库的分支向发布分支合并 PR（自动拦截 fork PR；若当前版本 tag 已公开且仅修改文档，将自动跳过打包与发布）。',
        '<strong>合併同儲存庫 PR</strong>——從同一儲存庫的分支向發布分支合併 PR（自動攔截 fork PR；若目前版本 tag 已公開且僅修改文件，將自動跳過打包與發布）。'
      )}</li>
    </ol>
    <h3>${esc(t('5-stage CI pipeline', '五阶段 CI 发布流水线', '五階段 CI 發布流水線'))}</h3>
    ${table(
      [
        t('Stage', '阶段', '階段'),
        t('Command', '执行命令', '執行指令'),
        t('What it verifies &amp; protects', '核心职责与防线', '核心職責與防線')
      ],
      [
        [
          t(
            '<strong>1. Version gate</strong>',
            '<strong>1. 版本门禁</strong>',
            '<strong>1. 版本門禁</strong>'
          ),
          '<code>erk version</code>',
          t(
            'Runs before <code>npm ci</code> (Node built-ins only); rejects invalid versions, lockfile drift, or missing notes, and resumes interrupted draft releases.',
            '在 <code>npm ci</code> 之前运行（仅依赖 Node 内置模块）；秒级拦截非法版本、锁文件不一致或缺失发布说明，支持草稿续发。',
            '在 <code>npm ci</code> 之前執行（僅相依 Node 內建模組）；秒級攔截不合法版本、鎖定檔不一致或缺少發行說明，支援草稿續發。'
          )
        ],
        [
          t(
            '<strong>2. Parallel build</strong>',
            '<strong>2. 多目标并行打包</strong>',
            '<strong>2. 多目標平行打包</strong>'
          ),
          '<code>erk build</code>',
          t(
            'Checks CLI/workflow compatibility via <code>workflow-check</code>, sets <code>CSC_FOR_PULL_REQUEST=true</code> so ad-hoc signing is never skipped on merged PRs, and builds each declared target on its own runner.',
            '通过 <code>workflow-check</code> 确认工作流与 CLI 配套，固定注入 <code>CSC_FOR_PULL_REQUEST=true</code> 防止合并 PR 跳过签名，各目标在独立构建机并行打包。',
            '透過 <code>workflow-check</code> 確認工作流程與 CLI 配套，固定注入 <code>CSC_FOR_PULL_REQUEST=true</code> 防止合併 PR 跳過簽章，各目標在獨立建置機平行打包。'
          )
        ],
        [
          t(
            '<strong>3. macOS finalization</strong>',
            '<strong>3. macOS 收尾</strong>',
            '<strong>3. macOS 收尾</strong>'
          ),
          '<code>erk mac-artifacts</code>',
          t(
            'Runs ZIP &amp; DMG tracks in parallel: <code>codesign --verify --deep --strict</code>, bridge load smoke, <code>sign_update</code> (<code>SPARKLE_PRIVATE_KEY</code> via stdin only) → <code>appcast-*.xml</code>, and <code>hdiutil verify</code>.',
            '并行验证更新 ZIP 与 DMG：<code>codesign --verify --deep --strict</code>、原生桥加载冒烟、<code>sign_update</code>（<code>SPARKLE_PRIVATE_KEY</code> 仅经 stdin 传入）生成 <code>appcast-*.xml</code> 与 <code>hdiutil verify</code>。',
            '平行驗證更新 ZIP 與 DMG：<code>codesign --verify --deep --strict</code>、原生橋載入冒煙、<code>sign_update</code>（<code>SPARKLE_PRIVATE_KEY</code> 僅經 stdin 傳入）產生 <code>appcast-*.xml</code> 與 <code>hdiutil verify</code>。'
          )
        ],
        [
          t(
            '<strong>4. Cross-target collect</strong>',
            '<strong>4. 汇总交叉校验</strong>',
            '<strong>4. 彙總交叉驗證</strong>'
          ),
          '<code>erk collect</code>',
          t(
            'Verifies <code>appcast-*.xml</code> signatures &amp; dates, <code>latest*.yml</code> SHA-512, matching notes, public repo visibility, no dropped targets or regressed <code>CFBundleVersion</code>, and writes a release plan.',
            '交叉核对 <code>appcast-*.xml</code> 签名与时间、<code>latest*.yml</code> SHA-512、各平台发布说明一致、仓库公开性、未意外停发架构或回退 <code>CFBundleVersion</code>，并写出发布计划。',
            '交叉核對 <code>appcast-*.xml</code> 簽章與時間、<code>latest*.yml</code> SHA-512、各平台發行說明一致、儲存庫公開性、未意外停發架構或回退 <code>CFBundleVersion</code>，並寫出發布計劃。'
          )
        ],
        [
          t(
            '<strong>5. Atomic publish</strong>',
            '<strong>5. 原子发布</strong>',
            '<strong>5. 原子發布</strong>'
          ),
          '<code>erk publish</code>',
          t(
            'Runs in a write-enabled job that executes zero project code: creates draft Release, uploads assets + <code>SHA256SUMS.txt</code>, verifies remote size &amp; SHA-256, then publishes without ever overwriting existing tags.',
            '在只运行 kit 自身代码的写权限任务中执行：创建草稿 Release、上传全部附件与 <code>SHA256SUMS.txt</code>、远端核对大小与 SHA-256 后正式公开，永不覆盖已发布版本。',
            '在只執行 kit 自身程式碼的寫權限任務中執行：建立草稿 Release、上傳全部附件與 <code>SHA256SUMS.txt</code>、遠端核對大小與 SHA-256 後正式公開，永不覆蓋已發布版本。'
          )
        ]
      ]
    )}
    <p>${t(
      `Read ${link('../how-it-works/#' + '5-stage-release-pipeline', '5-Stage Release Pipeline')} and ${link('../how-it-works/#' + 'security-boundaries--conventions', 'Security Boundaries')} for the complete asset manifest and private-key isolation details.`,
      `查看 ${link('../how-it-works/#发布流程的-5-个阶段', '发布流程的 5 个阶段')} 与 ${link('../how-it-works/#关键工程与安全约定', '关键工程与安全约定')}，了解标准产物清单与私钥隔离细节。`,
      `查看 ${link('../how-it-works/#發布流程的-5-個階段', '發布流程的 5 個階段')} 與 ${link('../how-it-works/#關鍵工程與安全約定', '關鍵工程與安全約定')}，了解標準產物清單與私鑰隔離細節。`
    )}</p>
  </section>`

  const customUiCode = `import { app } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({ ui: 'custom' })

  // No native window: every prompt waits for the host's answer.
  sparkle.on('found', ({ version, stage }) => {
    // What accepting does depends on stage: 'not-downloaded' starts the download,
    // 'downloaded' only extracts, 'installing' resumes an interrupted install and quits right away.
    showDialog(version, stage, {
      onAccept: () => sparkle.acceptUpdate(),
      onCancel: () => sparkle.cancelUpdate()
    })
  })

  sparkle.on('download-progress', ({ percent, receivedBytes, expectedBytes }) => {
    setProgress(percent, receivedBytes, expectedBytes)
  })
  sparkle.on('extraction-progress', ({ percent }) => setProgress(percent))

  sparkle.on('ready-to-install', ({ version }) => {
    showReady(version, {
      onAccept: () => sparkle.acceptUpdate(), // install and relaunch
      onCancel: () => sparkle.cancelUpdate() // postpone
    })
  })

  sparkle.on('will-install', () => flushState()) // synchronous cleanup only
})

`

  const sparkleCode = `import { app, Menu } from 'electron'
import { initSparkle } from 'electron-release-kit/main'

app.whenReady().then(() => {
  const sparkle = initSparkle({
    onEvent: (event) => console.log('[sparkle]', event.type)
  })

  // ${t(
    'Sparkle is about to replace the app and relaunch: perform synchronous cleanup only',
    'Sparkle 即将替换应用并重启：在此做同步收尾，不要在 before-quit 无条件阻止退出',
    'Sparkle 即將替換應用程式並重新啟動：在此做同步收尾，不要在 before-quit 無條件阻止退出'
  )}
  sparkle.on('will-install', () => flushState())

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '${t('Help', '帮助', '說明')}',
        submenu: [
          {
            label: '${t('Check for Updates', '检查更新', '檢查更新')}',
            enabled: sparkle.available,
            click: () => sparkle.checkForUpdates()
          }
        ]
      }
    ])
  )
})`

  const integrationHtml = `<section id="${sections[2].id}">
    <h2>${esc(sections[2].text)}</h2>
    <h3>${esc(t('Choosing devDependencies vs dependencies', '安装为开发依赖还是运行时依赖', '安裝為開發相依還是執行期相依'))}</h3>
    <p>${t(
      'If a bundler (Webpack, Vite, or esbuild) bundles your main process, install the kit as a development dependency:',
      '如果你的主进程代码经过打包器（Webpack、Vite 或 esbuild）打包，安装为开发依赖即可：',
      '如果你的主程序程式碼經過打包工具（Webpack、Vite 或 esbuild）打包，安裝為開發相依套件即可：'
    )}</p>
    ${command('npm install -D electron-release-kit')}
    <p>${t(
      'If Electron executes your main-process files directly without bundling, omit <code>-D</code> (<code>npm install electron-release-kit</code>) so the packaged app ships <code>electron-release-kit/main</code>.',
      '如果 Electron 直接运行未打包的主进程源码，请去掉 <code>-D</code>（<code>npm install electron-release-kit</code>），确保成品安装包包含 <code>electron-release-kit/main</code>。',
      '如果 Electron 直接執行未打包的主程序原始碼，請移除 <code>-D</code>（<code>npm install electron-release-kit</code>），確保成品安裝包包含 <code>electron-release-kit/main</code>。'
    )}</p>

    <h3>${esc(t('macOS: Sparkle via electron-release-kit/main', 'macOS：通过 electron-release-kit/main 接入 Sparkle', 'macOS：透過 electron-release-kit/main 串接 Sparkle'))}</h3>
    <p>${t(
      '<code>electron-release-kit/main</code> has zero runtime dependencies and supports both ESM and CommonJS. Call <code>initSparkle()</code> on the main thread after <code>app.whenReady()</code>:',
      '<code>electron-release-kit/main</code> 零运行时依赖，同时支持 ESM 与 CommonJS。在主线程的 <code>app.whenReady()</code> 之后调用 <code>initSparkle()</code>：',
      '<code>electron-release-kit/main</code> 零執行期相依，同時支援 ESM 與 CommonJS。在主執行緒的 <code>app.whenReady()</code> 之後呼叫 <code>initSparkle()</code>：'
    )}</p>
    ${snippet(sparkleCode, 'js')}
    <blockquote class="note"><p>${t(
      '<strong>Graceful degradation:</strong> <code>initSparkle()</code> never throws uncaught exceptions. On Windows/Linux (<code>reason: "unsupported-platform"</code>) or unpackaged local dev mode (<code>reason: "bridge-missing"</code>), the app launches normally with <code>sparkle.available === false</code>. Never call <code>event.preventDefault()</code> unconditionally inside Electron’s <code>before-quit</code> handler, or Sparkle cannot relaunch the app.',
      '<strong>优雅降级与退出约定：</strong><code>initSparkle()</code> 绝不抛出未捕获异常。在 Windows / Linux（<code>reason: "unsupported-platform"</code>）或未打包的本地开发模式（<code>reason: "bridge-missing"</code>）下，<code>sparkle.available</code> 返回 <code>false</code>，应用照常启动。切勿在 Electron 的 <code>before-quit</code> 里无条件调用 <code>event.preventDefault()</code>，否则会阻断 Sparkle 重启替换。',
      '<strong>優雅降級與退出約定：</strong><code>initSparkle()</code> 絕不拋出未捕獲例外。在 Windows / Linux（<code>reason: "unsupported-platform"</code>）或未打包的本地開發模式（<code>reason: "bridge-missing"</code>）下，<code>sparkle.available</code> 回傳 <code>false</code>，應用程式照常啟動。切勿在 Electron 的 <code>before-quit</code> 裡無條件呼叫 <code>event.preventDefault()</code>，否則會阻斷 Sparkle 重啟替換。'
    )}</p></blockquote>

    <h3>${esc(t('Sparkle update events', 'Sparkle 更新事件', 'Sparkle 更新事件'))}</h3>
    <p>${t(
      "With <code>ui: 'standard'</code> (the default) Sparkle shows its own native window. With <code>ui: 'custom'</code> there is no native window at all: the host draws its own update UI, answers the prompts with <code>acceptUpdate()</code> / <code>cancelUpdate()</code>, and receives three extra events (marked <em>custom</em> below).",
      "<code>ui: 'standard'</code>（默认）由 Sparkle 弹官方原生更新窗口。<code>ui: 'custom'</code> 不弹任何原生窗口：应用自己画更新界面，用 <code>acceptUpdate()</code> / <code>cancelUpdate()</code> 应答询问，并多出三个事件（下表标注了 <em>custom</em>）。",
      "<code>ui: 'standard'</code>（預設）由 Sparkle 彈官方原生更新視窗。<code>ui: 'custom'</code> 不彈任何原生視窗：應用程式自己畫更新介面，用 <code>acceptUpdate()</code> / <code>cancelUpdate()</code> 應答詢問，並多出三個事件（下表標註了 <em>custom</em>）。"
    )}</p>
    ${table(
      [
        t('Event', '事件名', '事件名稱'),
        t('Payload', '载荷字段', '載荷欄位'),
        t('Timing &amp; notes', '触发时机与注意事项', '觸發時機與注意事項')
      ],
      [
        [
          '<code>found</code>',
          "<code>{ type: 'found', version, date, stage? }</code>",
          t(
            'A new version is available. In <code>standard</code> mode Sparkle shows its update prompt; in <code>custom</code> mode the prompt waits until the host calls <code>acceptUpdate()</code> / <code>cancelUpdate()</code> — <code>stage</code> tells what accepting does.',
            '发现新版本。<code>standard</code> 模式由 Sparkle 弹出更新提示；<code>custom</code> 模式停在原地，等宿主调用 <code>acceptUpdate()</code> / <code>cancelUpdate()</code>，<code>stage</code> 说明应答“安装”会发生什么。',
            '發現新版本。<code>standard</code> 模式由 Sparkle 彈出更新提示；<code>custom</code> 模式停在原地，等宿主呼叫 <code>acceptUpdate()</code> / <code>cancelUpdate()</code>，<code>stage</code> 說明應答「安裝」會發生什麼。'
          )
        ],
        [
          '<code>not-found</code>',
          "<code>{ type: 'not-found' }</code>",
          t(
            'Already on the latest version; transitions directly to <code>cycle-finished</code>.',
            '当前已是最新版本，随后进入 <code>cycle-finished</code>。',
            '目前已是最新版本，隨後進入 <code>cycle-finished</code>。'
          )
        ],
        [
          '<code>download-progress</code><br><em>custom</em>',
          "<code>{ type: 'download-progress', receivedBytes, expectedBytes, percent }</code>",
          t(
            'Download progress in bytes and percent. <code>expectedBytes</code> is <code>0</code> when the total size is unknown, and <code>percent</code> stays <code>0</code> then.',
            '下载进度（字节与百分比）。总大小未知时 <code>expectedBytes</code> 为 <code>0</code>，<code>percent</code> 也保持 <code>0</code>。',
            '下載進度（位元組與百分比）。總大小未知時 <code>expectedBytes</code> 為 <code>0</code>，<code>percent</code> 也保持 <code>0</code>。'
          )
        ],
        [
          '<code>extraction-progress</code><br><em>custom</em>',
          "<code>{ type: 'extraction-progress', percent }</code>",
          t('Extraction progress, 0–100.', '解压进度，0–100。', '解壓進度，0–100。')
        ],
        [
          '<code>downloaded</code>',
          "<code>{ type: 'downloaded', version }</code>",
          t(
            'Download finished. <strong>Not verified yet</strong> — signature failures jump to <code>cycle-finished</code> and never emit <code>will-install</code>.',
            '更新包下载完成。<strong>此时尚未验签</strong>，验签失败会直接进入 <code>cycle-finished</code>，不会触发 <code>will-install</code>。',
            '更新檔下載完成。<strong>此時尚未驗簽</strong>，驗簽失敗會直接進入 <code>cycle-finished</code>，不會觸發 <code>will-install</code>。'
          )
        ],
        [
          '<code>ready-to-install</code><br><em>custom</em>',
          "<code>{ type: 'ready-to-install', version }</code>",
          t(
            'Download and EdDSA verification finished. Waits for <code>acceptUpdate()</code> (install and relaunch) or <code>cancelUpdate()</code> (postpone).',
            '验签与解压完成。等宿主调用 <code>acceptUpdate()</code>（安装并重启）或 <code>cancelUpdate()</code>（暂缓）。',
            '驗簽與解壓完成。等宿主呼叫 <code>acceptUpdate()</code>（安裝並重新啟動）或 <code>cancelUpdate()</code>（暫緩）。'
          )
        ],
        [
          '<code>will-install</code>',
          "<code>{ type: 'will-install', version }</code>",
          t(
            'EdDSA verification succeeded and Sparkle is about to relaunch; run <strong>synchronous</strong> cleanup here.',
            'EdDSA 验签通过，Sparkle 即将替换并重启应用；请在此执行<strong>同步收尾</strong>。',
            'EdDSA 驗簽通過，Sparkle 即將替換並重新啟動應用程式；請在此執行<strong>同步收尾</strong>。'
          )
        ],
        [
          '<code>cycle-finished</code>',
          "<code>{ type: 'cycle-finished', message?, signature? }</code>",
          t(
            'Update check session ended; <code>signature: true</code> indicates EdDSA verification failed.',
            '本次更新会话结束；<code>signature: true</code> 表示 EdDSA 验签失败被拒绝。',
            '本次更新會話結束；<code>signature: true</code> 表示 EdDSA 驗簽失敗遭拒絕。'
          )
        ]
      ]
    )}
    <p>${t(
      "Drawing your own progress dialog with <code>ui: 'custom'</code> (showDialog, setProgress and showReady stand for your own UI):",
      "用 <code>ui: 'custom'</code> 画自己的进度弹窗（showDialog、setProgress、showReady 代表应用自己的界面）：",
      "用 <code>ui: 'custom'</code> 畫自己的進度彈窗（showDialog、setProgress、showReady 代表應用程式自己的介面）："
    )}</p>
    ${snippet(customUiCode, 'js')}

    <h3>${esc(t('Windows NSIS & Linux AppImage: electron-updater', 'Windows NSIS 与 Linux AppImage：继续使用 electron-updater', 'Windows NSIS 與 Linux AppImage：繼續使用 electron-updater'))}</h3>
    <p>${t(
      'Windows and Linux rely on your existing <code>electron-updater</code> setup while the kit builds, validates, and publishes the installers and update manifests. On Windows, <code>win-x64</code> and <code>win-arm64</code> share one merged <code>latest.yml</code> (requiring <code>electron-updater &gt;= 6.6.4</code> for ARM64). On Linux, the kit builds AppImage only with per-architecture manifests (<code>latest-linux.yml</code> and <code>latest-linux-arm64.yml</code>); add <code>toolsets: { appimage: "1.0.3" }</code> to your <code>electron-builder</code> config to ship a static runtime that starts without FUSE2 on Ubuntu 24.04+, Fedora, and Arch. During CI, <code>erk artifact-list</code> inspects <code>resources/app-update.yml</code> inside the built output to confirm the baked update source matches the release plan.',
      'Windows 与 Linux 继续由应用内的 <code>electron-updater</code> 负责检查与安装更新，工具包负责打包、校验并发布安装包与更新清单。Windows 的 <code>win-x64</code> 与 <code>win-arm64</code> 共用合并后的 <code>latest.yml</code>（发布 ARM64 需 <code>electron-updater &gt;= 6.6.4</code>）；Linux 统一产出 AppImage 与分架构清单（<code>latest-linux.yml</code>、<code>latest-linux-arm64.yml</code>），建议在 <code>electron-builder</code> 配置中加入 <code>toolsets: { appimage: "1.0.3" }</code>，不依赖 FUSE2 即可在 Ubuntu 24.04+、Fedora 与 Arch 直接启动。CI 构建期间，<code>erk artifact-list</code> 会检查成品中的 <code>resources/app-update.yml</code>，确保写入应用的更新源与发布计划一致。',
      'Windows 與 Linux 繼續由應用程式內的 <code>electron-updater</code> 負責檢查與安裝更新，套件負責打包、驗證並發布安裝檔與更新清單。Windows 的 <code>win-x64</code> 與 <code>win-arm64</code> 共用合併後的 <code>latest.yml</code>（發布 ARM64 需 <code>electron-updater &gt;= 6.6.4</code>）；Linux 統一產出 AppImage 與分架構清單（<code>latest-linux.yml</code>、<code>latest-linux-arm64.yml</code>），建議在 <code>electron-builder</code> 設定中加入 <code>toolsets: { appimage: "1.0.3" }</code>，不依賴 FUSE2 即可在 Ubuntu 24.04+、Fedora 與 Arch 直接啟動。CI 建置期間，<code>erk artifact-list</code> 會檢查成品中的 <code>resources/app-update.yml</code>，確保寫入應用程式的更新來源與發布計劃一致。'
    )}</p>
    <p>${t(
      `See ${link('../api/#' + 'main-process-integration-electron-release-kitmain', 'Main-Process API Reference')} for <code>createSparkle()</code>, <code>SparkleOptions</code> (the <code>ui</code> driver choice, including <code>custom</code> for a fully in-app update UI and headless <code>none</code>), CommonJS usage, and instance methods.`,
      `前往 ${link('../api/#主进程接入electron-release-kitmain', '主进程 API 参考')} 查看 <code>createSparkle()</code>、<code>SparkleOptions</code>（<code>ui</code> 驱动档位：自绘更新界面的 <code>custom</code>、无界面的 <code>none</code> 等）、CommonJS 写法与全部实例方法。`,
      `前往 ${link('../api/#主程序接入electron-release-kitmain', '主程序 API 參考')} 查看 <code>createSparkle()</code>、<code>SparkleOptions</code>（<code>ui</code> 驅動檔位：自繪更新介面的 <code>custom</code>、無介面的 <code>none</code> 等）、CommonJS 寫法與全部實例方法。`
    )}</p>
  </section>`

  const configExample = `{
  "targets": ["mac-arm64", "mac-x64", "win-x64", "linux-x64"],
  "artifacts": {
    "baseName": "acme-desktop"
  },
  "releaseNotes": {
    "file": "changelogs/**/release-notes-v<version>.md",
    "strict": true
  }
}`

  const configurationHtml = `<section id="${sections[3].id}">
    <h2>${esc(sections[3].text)}</h2>
    <p>${t(
      'Standard defaults work out of the box with <strong>zero configuration</strong>. When you want to customize targets, naming, release notes, or Sparkle options, create <code>release-kit.config.mjs</code>, <code>.cjs</code>, or <code>.json</code> in your app root (<code>working-directory</code>). Unknown keys or mismatched types throw immediately so typos never slip through.',
      '绝大多数项目<strong>零配置即可起步</strong>。需要自定义发布目标、安装包命名、发布说明或 Sparkle 参数时，在应用根目录（<code>working-directory</code>）放置 <code>release-kit.config.mjs</code>、<code>.cjs</code> 或 <code>.json</code> 即可；未知字段或类型不匹配会直接报错，避免拼写错误被静默忽略。',
      '絕大多數專案<strong>零設定即可起步</strong>。需要自訂發布目標、安裝檔命名、發行說明或 Sparkle 參數時，在應用程式根目錄（<code>working-directory</code>）放置 <code>release-kit.config.mjs</code>、<code>.cjs</code> 或 <code>.json</code> 即可；未知欄位或型別不符會直接報錯，避免拼字錯誤被靜默忽略。'
    )}</p>

    <h3>${esc(t('Six supported release targets', '六个受支持的发布目标', '六個受支援的發布目標'))}</h3>
    <p>${t(
      'Pick any non-empty subset in <code>targets</code> — including single-platform releases such as Windows-only (no Sparkle keys required). Dropping a target that existed in the previous public release is blocked unless you explicitly opt in via <code>release.allowDroppedTargets: true</code>, which carries forward previous update assets so existing users never hit 404s.',
      '可在 <code>targets</code> 中任选非空组合，也支持单平台发布（例如仅发 Windows 时完全不需要 Sparkle 密钥）。若相比上一公开版本减少了目标架构，汇总阶段会默认拦截，需显式开启 <code>release.allowDroppedTargets: true</code> 并由工具包沿用旧版更新源，避免旧架构用户遇到 404。',
      '可在 <code>targets</code> 中任選非空組合，也支援單平台發布（例如僅發 Windows 時完全不需要 Sparkle 金鑰）。若相比上一公開版本減少了目標架構，彙總階段會預設攔截，需顯式開啟 <code>release.allowDroppedTargets: true</code> 並由套件沿用舊版更新來源，避免舊架構使用者遇到 404。'
    )}</p>
    ${table(
      [
        t('Target', '目标标识', '目標識別'),
        t('Default', '默认启用', '預設啟用'),
        t('Default runner', '默认 Runner', '預設 Runner'),
        t('Published assets', '发布产物', '發布產物')
      ],
      [
        [
          '<code>mac-arm64</code>',
          t('Yes', '是', '是'),
          '<code>macos-15</code>',
          '<code>.dmg</code>, <code>.zip</code>, <code>appcast-arm64.xml</code>'
        ],
        [
          '<code>mac-x64</code>',
          t('Yes', '是', '是'),
          '<code>macos-15-intel</code>',
          '<code>.dmg</code>, <code>.zip</code>, <code>appcast-x64.xml</code>'
        ],
        [
          '<code>win-x64</code>',
          t('Yes', '是', '是'),
          '<code>windows-2025</code>',
          '<code>-setup.exe</code>, <code>latest.yml</code>'
        ],
        [
          '<code>win-arm64</code>',
          t('Optional', '可选', '選用'),
          '<code>windows-11-arm</code>',
          t(
            '<code>-setup.exe</code>, shared <code>latest.yml</code>',
            '<code>-setup.exe</code>、共用 <code>latest.yml</code>',
            '<code>-setup.exe</code>、共用 <code>latest.yml</code>'
          )
        ],
        [
          '<code>linux-x64</code>',
          t('Optional', '可选', '選用'),
          '<code>ubuntu-24.04</code>',
          '<code>.AppImage</code>, <code>latest-linux.yml</code>'
        ],
        [
          '<code>linux-arm64</code>',
          t('Optional', '可选', '選用'),
          '<code>ubuntu-24.04-arm</code>',
          '<code>.AppImage</code>, <code>latest-linux-arm64.yml</code>'
        ]
      ]
    )}

    <h3>${esc(t('Common scenarios', '常见配置场景', '常見設定場景'))}</h3>
    <ul>
      <li>${t(
        '<strong>Scoped package names (<code>@scope/app</code>):</strong> keep <code>package.json</code> <code>name</code> unchanged and set <code>artifacts.baseName</code> (letters, digits, <code>-</code>, <code>_</code>, <code>.</code> only) for clean cross-platform installer filenames.',
        '<strong>带作用域的 npm 包名（<code>@scope/app</code>）：</strong>保持 <code>package.json</code> 的 <code>name</code> 不变，设置 <code>artifacts.baseName</code>（仅含字母、数字、<code>-</code>、<code>_</code>、<code>.</code>）作为跨平台安装包前缀。',
        '<strong>帶作用域的 npm 套件名稱（<code>@scope/app</code>）：</strong>保持 <code>package.json</code> 的 <code>name</code> 不變，設定 <code>artifacts.baseName</code>（僅含字母、數字、<code>-</code>、<code>_</code>、<code>.</code>）作為跨平台安裝檔前綴。'
      )}</li>
      <li>${t(
        '<strong>Monorepo projects:</strong> place <code>release-kit.config.json</code> inside your app directory (e.g. <code>apps/desktop/</code>), set <code>working-directory</code> in <code>release.yml</code>, and optionally scope change detection with <code>releaseInputs.paths</code>.',
        '<strong>Monorepo 项目：</strong>将 <code>release-kit.config.json</code> 放在应用子目录（如 <code>apps/desktop/</code>），在 <code>release.yml</code> 传入 <code>working-directory</code>，必要时通过 <code>releaseInputs.paths</code> 限定触发发版的文件范围。',
        '<strong>Monorepo 專案：</strong>將 <code>release-kit.config.json</code> 放在應用程式子目錄（如 <code>apps/desktop/</code>），在 <code>release.yml</code> 傳入 <code>working-directory</code>，必要時透過 <code>releaseInputs.paths</code> 限定觸發發布的檔案範圍。'
      )}</li>
      <li>${t(
        `<strong>Localized release notes:</strong> configure <code>releaseNotes.translations</code> with unique <code>locale</code>, native <code>label</code>, and non-overlapping file templates (requires <code>strict: true</code>; incompatible with <code>sparkle.signedFeed</code>). Generates per-locale <code>appcast-&lt;arch&gt;.&lt;locale&gt;.xml</code> and <code>localizedReleaseNotes</code> in <code>latest.yml</code> — see ${link('../configuration/#localized-release-notes', 'Localized release notes')}.`,
        `<strong>多语言发布说明：</strong>配置 <code>releaseNotes.translations</code>，为每种语言声明唯一 <code>locale</code>、语言自名 <code>label</code> 与不重叠路径模板（需开启 <code>strict: true</code>，不可与 <code>sparkle.signedFeed</code> 同开），自动生成多语 <code>appcast-&lt;arch&gt;.&lt;locale&gt;.xml</code> 与 <code>latest.yml</code> 中的 <code>localizedReleaseNotes</code>，详见 ${link('../configuration/#多语言发布说明', '多语言发布说明')}。`,
        `<strong>多語言發行說明：</strong>設定 <code>releaseNotes.translations</code>，為每種語言宣告唯一 <code>locale</code>、語言自稱 <code>label</code> 與不重疊路徑範本（需開啟 <code>strict: true</code>，不可與 <code>sparkle.signedFeed</code> 同開），自動產生多語 <code>appcast-&lt;arch&gt;.&lt;locale&gt;.xml</code> 與 <code>latest.yml</code> 中的 <code>localizedReleaseNotes</code>，詳見 ${link('../configuration/#多語言發行說明', '多語言發行說明')}。`
      )}</li>
      <li>${t(
        `<strong>Optional code-signing certificates:</strong> pass Base64 p12 certificates via workflow secrets <code>macos-certificate</code> / <code>macos-certificate-password</code> and <code>windows-certificate</code> / <code>windows-certificate-password</code> (on Windows, also add <code>publish.publisherName</code> so <code>electron-updater</code> verifies Authenticode). Leave empty for macOS ad-hoc signing and unsigned Windows builds — see ${link('../configuration/#optional-code-signing-certificates-secrets', 'Code-signing secrets')}.`,
        `<strong>可选代码签名证书：</strong>通过工作流机密传入 <code>macos-certificate</code> / <code>macos-certificate-password</code> 与 <code>windows-certificate</code> / <code>windows-certificate-password</code>（Windows 需同步配置数组形式的 <code>publish.publisherName</code> 供 <code>electron-updater</code> 校验发布者）。留空时 macOS 自动采用 ad-hoc 签名、Windows 不签名，详见 ${link('../configuration/#可选的代码签名证书secret', '可选的代码签名证书')}。`,
        `<strong>選用程式碼簽章憑證：</strong>透過工作流程機密傳入 <code>macos-certificate</code> / <code>macos-certificate-password</code> 與 <code>windows-certificate</code> / <code>windows-certificate-password</code>（Windows 需同步設定陣列形式的 <code>publish.publisherName</code> 供 <code>electron-updater</code> 驗證發行者）。留空時 macOS 自動採用 ad-hoc 簽章、Windows 不簽章，詳見 ${link('../configuration/#選用的程式碼簽章憑證secret', '選用的程式碼簽章憑證')}。`
      )}</li>
      <li>${t(
        `<strong>macOS build numbers:</strong> use <code>electron-builder</code>’s <code>buildNumber</code>, <code>buildVersion</code>, or <code>mac.bundleVersion</code> (period-separated non-negative integers). <code>erk collect</code> rejects any <code>CFBundleVersion</code> regression against the previous public release — see ${link('../configuration/#10-build-numbers-for-macos-packages', 'Build numbers for macOS')}.`,
        `<strong>macOS 构建号（<code>CFBundleVersion</code>）：</strong>直接沿用 <code>electron-builder</code> 的 <code>buildNumber</code>、<code>buildVersion</code> 或 <code>mac.bundleVersion</code>（点分隔非负整数），<code>erk collect</code> 会逐架构拦截不高于上一公开版本的回退，详见 ${link('../configuration/#10-给-macos-安装包加构建号', '给 macOS 安装包加构建号')}。`,
        `<strong>macOS 建置號（<code>CFBundleVersion</code>）：</strong>直接沿用 <code>electron-builder</code> 的 <code>buildNumber</code>、<code>buildVersion</code> 或 <code>mac.bundleVersion</code>（點分隔非負整數），<code>erk collect</code> 會逐架構攔截不高於上一公開版本的回退，詳見 ${link('../configuration/#10-給-macos-安裝套件加建置號', '給 macOS 安裝套件加建置號')}。`
      )}</li>
      <li>${t(
        `<strong>Own release pipeline and update server:</strong> turn on <code>sparkleOnly</code> so the kit only embeds Sparkle into the macOS app, then run <code>erk appcast</code> after packaging to sign the update and generate <code>appcast-&lt;arch&gt;.xml</code> (needs the private key, a download base URL, and release notes for that version). No GitHub repository required — see ${link('../configuration/#11-existing-release-pipeline-and-update-server-borrow-sparkle-only', 'recipe 11')}.`,
        `<strong>已有发布流程和更新服务器：</strong>打开 <code>sparkleOnly</code>，kit 只把 Sparkle 嵌进 macOS 应用；打包后运行 <code>erk appcast</code> 给更新包签名并生成 <code>appcast-&lt;arch&gt;.xml</code>（需要私钥、下载基址和一份本版的发布说明），不要求 GitHub 仓库，详见 ${link('../configuration/#11-项目已有发布流程和更新服务器只借用-sparkle', '配方 11')}。`,
        `<strong>已有發布流程與更新伺服器：</strong>開啟 <code>sparkleOnly</code>，kit 只把 Sparkle 嵌進 macOS 應用程式；打包後執行 <code>erk appcast</code> 給更新套件簽章並產生 <code>appcast-&lt;arch&gt;.xml</code>（需要私鑰、下載基址與一份本版的版本說明），不要求 GitHub 儲存庫，詳見 ${link('../configuration/#11-專案已有發布流程和更新伺服器只借用-sparkle', '配方 11')}。`
      )}</li>
    </ul>
    ${snippet(configExample, 'json')}
    ${more('../configuration/', esc(t('Read the full Configuration Reference', '查看完整配置指南与工作流参数', '查看完整設定指南與工作流程參數')))}
  </section>`

  const localVerifySnippet = `# ${t(
    'Package locally with the same release config CI uses',
    '用与 CI 相同的发布配置在本地打包并执行 macOS 收尾校验',
    '用與 CI 相同的發布設定在本地打包並執行 macOS 收尾驗證'
  )}
npx erk build --mac --arm64
npx erk mac-artifacts arm64`

  const cliHtml = `<section id="${sections[4].id}">
    <h2>${esc(sections[4].text)}</h2>
    <p>${t(
      'Installing the package provides two identical CLI entry points: <code>npx erk &lt;command&gt;</code> and <code>npx electron-release-kit &lt;command&gt;</code>. Interactive commands and help output support <code>--lang &lt;zh-CN|zh-TW|en&gt;</code> or <code>ERK_LANG</code>.',
      '安装包提供两个完全等价的命令行入口：<code>npx erk &lt;命令&gt;</code> 与 <code>npx electron-release-kit &lt;命令&gt;</code>。交互命令与帮助信息均支持通过 <code>--lang &lt;zh-CN|zh-TW|en&gt;</code> 或环境变量 <code>ERK_LANG</code> 指定语言。',
      '安裝套件提供兩個完全等價的命令列入口：<code>npx erk &lt;指令&gt;</code> 與 <code>npx electron-release-kit &lt;指令&gt;</code>。互動指令與說明資訊皆支援透過 <code>--lang &lt;zh-CN|zh-TW|en&gt;</code> 或環境變數 <code>ERK_LANG</code> 指定語言。'
    )}</p>
    ${table(
      [
        t('Command', '命令', '指令'),
        t('Purpose', '用途', '用途'),
        t('Key flags', '常用参数', '常用參數')
      ],
      [
        [
          '<code>erk init</code>',
          t(
            'Generate <code>.github/workflows/release.yml</code>.',
            '生成 <code>.github/workflows/release.yml</code>。',
            '產生 <code>.github/workflows/release.yml</code>。'
          ),
          '<code>--print</code>, <code>--branch</code>, <code>--head-branch</code>, <code>--working-directory</code>, <code>--build-command</code>, <code>--workflow-ref</code>, <code>--lang</code>'
        ],
        [
          '<code>erk keys generate</code>',
          t(
            'Generate a Sparkle EdDSA key pair.',
            '生成一对 Sparkle EdDSA 密钥。',
            '產生一對 Sparkle EdDSA 金鑰。'
          ),
          '<code>--stdout</code>, <code>--out &lt;path&gt;</code>, <code>--force</code>, <code>--lang</code>'
        ],
        [
          '<code>erk keys check</code>',
          t(
            'Verify <code>SPARKLE_PUBLIC_ED_KEY</code> and <code>SPARKLE_PRIVATE_KEY</code> match.',
            '校验环境变量中的公私钥格式正确且配对。',
            '檢查環境變數中的公私鑰格式正確且配對。'
          ),
          '<code>--lang</code>'
        ],
        [
          '<code>erk prepare-release</code>',
          t(
            'Interactively bump version, sync npm lockfile, and create/validate release notes.',
            '交互更新版本号与 npm 锁文件，并创建或校验发布说明。',
            '互動更新版本號與 npm 鎖定檔，並建立或驗證發行說明。'
          ),
          '<code>--print</code>, <code>--lang</code>'
        ],
        [
          '<code>erk build [args]</code>',
          t(
            'Run <code>electron-builder</code> with generated release config, forwarding all flags.',
            '以生成的发布配置调用 <code>electron-builder</code>，原样透传参数。',
            '以產生的發布設定呼叫 <code>electron-builder</code>，原樣透傳參數。'
          ),
          '<code>--mac</code>, <code>--win</code>, <code>--linux</code>, <code>--arm64</code>, <code>--x64</code>, <code>--config &lt;file&gt;</code>, <code>--build-id &lt;id&gt;</code>'
        ],
        [
          '<code>erk mac-artifacts &lt;arch&gt;</code>',
          t(
            'Run macOS finalization: <code>codesign</code> verify, load smoke, <code>appcast</code> signing, and <code>hdiutil verify</code>.',
            '执行 macOS 收尾：<code>codesign</code> 验签、原生桥冒烟、签发 <code>appcast</code> 与 <code>hdiutil verify</code>。',
            '執行 macOS 收尾：<code>codesign</code> 驗簽、原生橋冒煙、簽發 <code>appcast</code> 與 <code>hdiutil verify</code>。'
          ),
          '<code>arm64 | x64</code>, <code>--config &lt;file&gt;</code>, <code>--build-id &lt;id&gt;</code>'
        ],
        [
          '<code>erk native-smoke</code>',
          t(
            'Compile the native bridge and load-smoke it in a specific Electron binary.',
            '在指定的 Electron 二进制上编译并冒烟加载原生桥。',
            '在指定的 Electron 執行檔上編譯並冒煙載入原生橋。'
          ),
          '<code>--arch &lt;arch&gt;</code>, <code>--electron &lt;path&gt;</code>, <code>--bridge &lt;file&gt;</code>'
        ],
        [
          '<code>erk appcast &lt;update.zip&gt;</code>',
          t(
            'Self-hosted releases: verify the update ZIP and release notes, sign them, and generate <code>appcast-&lt;arch&gt;.xml</code>. Needs no GitHub repository or build manifest.',
            '自托管发布：校验更新包与发布说明，签名并生成 <code>appcast-&lt;arch&gt;.xml</code>；不依赖 GitHub 仓库，也不需要构建清单。',
            '自架發布：驗證更新套件與版本說明，簽章並產生 <code>appcast-&lt;arch&gt;.xml</code>；不依賴 GitHub 儲存庫，也不需要建置清單。'
          ),
          '<code>--notes &lt;file&gt;</code>, <code>--base &lt;url&gt;</code>, <code>--releases &lt;url&gt;</code>, <code>--out &lt;dir&gt;</code>'
        ]
      ]
    )}
    <h3>${esc(t('Local packaging & HTTP update rehearsal', '本地打包与 HTTP 更新联调', '本地打包與 HTTP 更新聯調'))}</h3>
    ${snippet(localVerifySnippet, 'bash')}
    <p>${t(
      `To rehearse the full macOS upgrade cycle locally (“old build discovers update → downloads → verifies EdDSA → replaces &amp; relaunches”) against a local HTTP server using <code>release-kit.trial.json</code>, <code>SPARKLE_FEED_URL</code>, and <code>SPARKLE_DOWNLOAD_URL</code>, follow the ${link('../faq/#local-update-debugging-guide', 'Local Update Debugging Guide')}. For workflow-internal commands (<code>version</code>, <code>workflow-check</code>, <code>artifact-list</code>, <code>collect</code>, <code>checksums</code>, <code>publish</code>) and low-level <code>electron-release-kit/sparkle</code> helpers, see the ${link('../api/#erk-cli-reference', 'API &amp; CLI Reference')}.`,
      `无需推送到 GitHub，即可通过 <code>release-kit.trial.json</code>、<code>SPARKLE_FEED_URL</code> 与 <code>SPARKLE_DOWNLOAD_URL</code> 在本机 HTTP 服务上演练“旧版发现更新 → 下载 → EdDSA 验签 → 替换重启”全流程，完整步骤见 ${link('../faq/#本地联调更新完整指南', '本地联调更新完整指南')}。工作流内部命令（<code>version</code>、<code>workflow-check</code>、<code>artifact-list</code>、<code>collect</code>、<code>checksums</code>、<code>publish</code>）与底层 <code>electron-release-kit/sparkle</code> 接口见 ${link('../api/#erk-命令行手册', 'API 与命令行手册')}。`,
      `無須推送到 GitHub，即可透過 <code>release-kit.trial.json</code>、<code>SPARKLE_FEED_URL</code> 與 <code>SPARKLE_DOWNLOAD_URL</code> 在本機 HTTP 服務上演練「舊版發現更新 → 下載 → EdDSA 驗簽 → 替換重啟」全流程，完整步驟見 ${link('../faq/#本地聯調更新完整指南', '本地聯調更新完整指南')}。工作流程內部指令（<code>version</code>、<code>workflow-check</code>、<code>artifact-list</code>、<code>collect</code>、<code>checksums</code>、<code>publish</code>）與底層 <code>electron-release-kit/sparkle</code> 介面見 ${link('../api/#erk-命令列手冊', 'API 與命令列手冊')}。`
    )}</p>
  </section>`

  const topicListHtml = topicLinks.length
    ? `<p class="refs">${topicLinks.map(({ slug, label }) => link(`../${slug}/`, esc(label))).join(' ')}</p>`
    : ''
  const guidesHtml = `<section id="${sections[5].id}">
    <h2>${esc(sections[5].text)}</h2>
    <p>${t(
      'Need deeper guidance on a specific topic? These specialized Release Guides cover GitHub Releases publishing, three-platform update feeds, Sparkle main-process integration, certificate-free macOS updates, auto-update error fixes, scoped packages, Sparkle vs. <code>electron-updater</code>, and multi-architecture builds.',
      '如果你想深入了解某一专项主题，专题发版指南分别详解 GitHub Releases 自动化、三端更新机制、Sparkle 主进程接入、无苹果证书的 macOS 更新、自动更新报错排查、作用域包名、Sparkle 与 <code>electron-updater</code> 对比以及多架构构建。',
      '如果你想深入了解某一專項主題，專題發布指南分別詳解 GitHub Releases 自動化、三端更新機制、Sparkle 主程序串接、無蘋果憑證的 macOS 更新、自動更新報錯排查、作用域套件名稱、Sparkle 與 <code>electron-updater</code> 比較以及多架構建置。'
    )}</p>
    ${topicListHtml}
    <div class="docs-next">
      ${more('../quickstart/', esc(t('Start the 5-step Quickstart', '进入五步快速接入', '進入五步快速接入')))}
      ${more('../#guides', esc(t('Browse all Release Guides', '浏览全部发版指南', '瀏覽全部發布指南')))}
    </div>
  </section>`

  return {
    title,
    seoTitle,
    lead,
    outline: sections.map(({ id, text }) => ({ id, text })),
    bodyHtml:
      directoryHtml +
      overviewHtml +
      workflowHtml +
      integrationHtml +
      configurationHtml +
      cliHtml +
      guidesHtml
  }
}
