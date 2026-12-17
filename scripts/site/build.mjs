// Run node scripts/site/build.mjs from the repository root after editing topics.json, faq.json, or steps.mjs.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { format, resolveConfig } from 'prettier'
import { buildDocsGuide } from './docs-guide.mjs'
import { hero } from './hero.mjs'
import { extractHeadingIds, renderDocMarkdown } from './markdown.mjs'
import { steps } from './steps.mjs'

const fromRoot = (path) => new URL('../../' + path, import.meta.url)
const fromHere = (path) => new URL(path, import.meta.url)
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

const { name, version, homepage } = readJson(fromRoot('package.json'))
const topics = readJson(fromHere('./topics.json'))
const questions = readJson(fromHere('./faq.json'))
const icons = readJson(fromHere('./icons.json'))
const prettierConfig = await resolveConfig(fromRoot('.prettierrc'))

const site = homepage
const repo = 'https://github.com/PZRvm/electron-release-kit'
const demo = repo + '-demo'
const npm = 'https://www.npmjs.com/package/' + name
// Dates describe content changes, not a rebuild or an unrelated package commit.
// The new site went live on Dec 16. Keep the same dates across translations.
const contentDates = {
  'electron-release/': '2026-12-17',
  'electron-github-actions/': '2026-12-17',
  'electron-builder-release/': '2026-12-17',
  '': '2026-12-17',
  'electron-auto-update/': '2026-12-17',
  'configuration/': '2026-12-17',
  'api/': '2026-12-17',
  'docs/': '2026-12-17'
}
const kit = {
  '@type': 'SoftwareSourceCode',
  '@id': `${site}#kit`,
  name: 'Electron Release Kit',
  alternateName: [name, 'ERK'],
  codeRepository: repo,
  sameAs: [npm]
}
const AUTHOR = { '@type': 'Person', name: 'Zerui Pang', url: 'https://github.com/PZRvm' }

const locales = [
  {
    lang: 'en',
    dir: '',
    docs: 'en/',
    ogLocale: 'en_US',
    name: 'English',
    homeTitle: `${name} (ERK) | Electron release automation & auto-updates`,
    homeDesc:
      'Electron Release Kit (ERK) automates packaging and in-app updates with electron-builder and GitHub Actions. Use Sparkle on macOS and electron-updater on Windows and Linux.',
    quickSeoTitle: 'Quickstart: 5 steps to release Electron apps'
  },
  {
    lang: 'zh-CN',
    dir: 'zh-CN/',
    docs: '',
    ogLocale: 'zh_CN',
    name: '简体中文',
    homeTitle: `${name}（ERK）| Electron 自动更新与跨平台打包发布`,
    homeDesc:
      'Electron Release Kit（ERK）用 GitHub Actions 打包并发布 Electron 应用内更新。macOS 用 Sparkle 验证更新包，Windows 和 Linux 用 electron-updater 获取新版本。',
    quickSeoTitle: '五步快速接入 Electron 发版工作流'
  },
  {
    lang: 'zh-TW',
    dir: 'zh-TW/',
    docs: 'zh-TW/',
    ogLocale: 'zh_TW',
    name: '繁體中文',
    homeTitle: `${name}（ERK）| Electron 自動更新與跨平台打包發布`,
    homeDesc:
      'Electron Release Kit（ERK）透過 GitHub Actions 打包並發布 Electron 應用程式內更新。macOS 用 Sparkle 驗證更新套件，Windows 和 Linux 用 electron-updater 取得新版本。',
    quickSeoTitle: '五步快速接入 Electron 發布工作流程'
  }
]

const esc = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

const unesc = (s) =>
  s
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&')

const cleanText = (s) =>
  unesc(
    s
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )

const num = (i) => String(i + 1).padStart(2, '0')
const link = (href, label) => `<a href="${href}">${label}</a>`
const mdLink = (label, url) => `[${label}](${url})`

function icon(key) {
  const paint = ['apple', 'windows', 'linux', 'github'].includes(key)
    ? 'fill="currentColor"'
    : 'fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"'
  return `<svg aria-hidden="true" class="icon" viewBox="0 0 24 24" ${paint}>${icons[key]}</svg>`
}

const platform = (os) => icon(os === 'macOS' ? 'apple' : os.toLowerCase())

const faqSchema = (url, lang, items) => ({
  '@type': 'FAQPage',
  '@id': `${url}#faq`,
  inLanguage: lang,
  mainEntity: items.map(({ q, a }) => ({
    '@type': 'Question',
    name: q,
    acceptedAnswer: { '@type': 'Answer', text: a }
  }))
})

const renderTableMarkdown = ({ heading, headers, rows }) => {
  const escCell = (c) => c.replaceAll('|', '\\|').replaceAll('*', '\\*')
  return [
    `## ${heading}`,
    [
      `| ${headers.map(escCell).join(' | ')} |`,
      `| ${headers.map(() => '---').join(' | ')} |`,
      ...rows.map((row) => `| ${row.map(escCell).join(' | ')} |`)
    ].join('\n')
  ]
}

const renderChecklistMarkdown = ({ heading, items }) => [
  `## ${heading}`,
  items.map((item) => `- ${item}`).join('\n')
]

async function writeFormatted(pathFromRoot, body) {
  const target = fromRoot(pathFromRoot)
  writeFileSync(target, await format(body, { ...prettierConfig, filepath: target.pathname }))
}

const urls = []
const llms = [
  `# Electron Release Kit (ERK) · ${name}`,
  '> Electron Release Kit (ERK) provides the erk CLI and a GitHub Actions workflow for electron-builder. It publishes installers and feeds for in-app updates. Apps use Sparkle on macOS and electron-updater on Windows (NSIS) and Linux (AppImage).',
  `- [Source](${repo})\n- [npm](${npm})\n- [Demo](${demo}/releases)`
]

for (const locale of locales) {
  const { lang, dir, docs, ogLocale, name: localeName, homeTitle, homeDesc, quickSeoTitle } = locale
  const t = (...args) => args[locales.indexOf(locale)]
  const base = site + dir
  const root = 'docs/' + dir
  const image = site + 'site/share-' + lang + '.png'

  const workflow = t('Workflow', '发布流程', '發布流程')
  const quick = t('Quickstart', '快速接入', '快速接入')
  const docsNav = t('Docs', '文档', '文件')
  const guides = t('Release guides', '发版指南', '發布指南')
  const faqLabel = t('Frequently asked questions', '常见问题', '常見問題')
  const home = t('Home', '首页', '首頁')
  const more = (href, label) => `<a class="more" href="${href}">${label} ${icon('arrow')}</a>`
  const copy = `<button class="copy" aria-label="${t('Copy code', '复制代码', '複製程式碼')}">${icon('copy')}</button>`
  const command = (cmd) => `<div class="command"><code>${esc(cmd)}</code>${copy}</div>`
  const snippet = (code, language = 'bash') =>
    `<div class="snippet"><div class="toolbar"><span>${icon('terminal')} ${language}</span>${copy}</div><pre tabindex="0"><code>${esc(code)}</code></pre></div>`
  const faq = (items) =>
    items
      .map(
        ({ q, a, id, url, label }) =>
          `<details${id ? ' id="' + id + '"' : ''}><summary>${esc(q)} ${icon('down')}</summary><p>${esc(a)} ${url ? link(url, esc(label)) : ''}</p></details>`
      )
      .join('')

  // 1. Homepage
  const homeUrl = base
  const homeDemo = repo + (lang === 'en' ? '#live-demo' : `/blob/main/README.${lang}.md#30-秒演示`)
  const actions = `<div class="actions"><a class="primary" href="quickstart/">${t('Get started', '开始接入', '開始接入')} ${icon('arrow')}</a><a class="secondary" href="${homeDemo}">${t('Try the demo', '体验示例应用', '體驗範例程式')} ${icon('upRight')}</a></div>`
  const intro = t(
    'ERK uses GitHub Actions to build and publish your Electron app and its updates for macOS, Windows and Linux.',
    '用 ERK 和 GitHub Actions 为 macOS、Windows 和 Linux 打包、校验并发布 Electron 应用和自动更新。',
    '使用 ERK 和 GitHub Actions 為 macOS、Windows 和 Linux 打包、驗證並發布 Electron 應用程式與自動更新。'
  )
  const homeSiteAssets = (dir ? '../' : '') + 'site/'
  const homeDocsAssets = (dir ? '../' : '') + 'assets/'
  const guideLinks = topics
    .map((x, i) =>
      link(x.slug + '/', `<span class="num">${num(i)}</span>${esc(x[lang].title)}${icon('arrow')}`)
    )
    .join('')
  const cli = `<figure><img width="960" height="700" loading="lazy" src="${homeDocsAssets}${t('en/', '', 'zh-TW/')}quickstart-cli.gif" alt="${t('CLI setup demo', '命令行接入演示', '命令列接入示範')}"><figcaption>${t('CLI demo', '命令行演示', '命令列示範')}</figcaption></figure>`
  const start = `<section class="start home-section wrap" id="start"><div><h2>${quick}</h2>
    <p>${t('Start with a public GitHub repository, electron-builder 26.x and Node.js 20 or later. Run these commands in your app directory.', '准备公开的 GitHub 仓库、electron-builder 26.x 和 Node.js 20 或更高版本。在应用目录运行以下命令。', '準備公開的 GitHub 儲存庫、electron-builder 26.x 和 Node.js 20 或更新版本。在應用程式目錄執行以下指令。')}</p>
    ${snippet('npm install -D electron-release-kit\nnpx erk init')}
    <p>${t('If your main process runs without a bundler, omit <code>-D</code> to include the runtime in the packaged app.', '如果主进程代码未经打包器处理，请去掉 <code>-D</code>，确保安装包包含运行时依赖。', '若主程序未經打包工具處理，請移除 <code>-D</code>，確保安裝套件包含執行階段相依套件。')}</p>
    <div class="start-links">${more('quickstart/', t('Follow the five steps', '查看五步接入指南', '查看五步接入指南'))}<a class="more more-muted" href="docs/">${t('Read full documentation', '查看完整文档', '查看完整文件')} ${icon('arrow')}</a></div></div>${cli}</section>`
  const catalog = `<section id="guides" class="guides home-section wrap"><h2>${guides}</h2><div class="guide-list">${guideLinks}</div></section>`
  const before = `<section id="faq" class="faq home-section wrap"><h2>${faqLabel}</h2>${faq(questions[lang])}</section>`
  const homeSchema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        ...kit,
        url: homeUrl,
        inLanguage: lang,
        softwareVersion: version,
        author: AUTHOR,
        description: homeDesc,
        license: `${repo}/blob/main/LICENSE`,
        programmingLanguage: 'JavaScript',
        image
      },
      faqSchema(homeUrl, lang, questions[lang])
    ]
  }
  await writePage({
    outputPath: root + 'index.html',
    pagePath: '',
    kind: 'home',
    title: homeTitle,
    description: homeDesc,
    canonical: homeUrl,
    ogType: 'website',
    schema: homeSchema,
    siteAssets: homeSiteAssets,
    homeRel: './',
    rootRel: dir ? '../' : '',
    body: `<main>${hero({ t, version, icon, intro, actions, command, platform })}${start}${catalog}${before}</main>`
  })

  // 2. Quickstart
  const quickUrl = base + 'quickstart/'
  const setup = steps(t)
  const stepTitle = t(
    'Five steps to your first release',
    '五步发布你的 Electron 应用',
    '五步發布你的 Electron 應用程式'
  )
  const prerequisites = t(
    'Use a public GitHub repository, Node.js 20+ and electron-builder 26.x. Set a stable X.Y.Z version in package.json and declare your GitHub repository in repository or the builder’s publish settings. Check that your production build command works.',
    '准备公开的 GitHub 仓库、Node.js 20+ 和 electron-builder 26.x。将 package.json 中的版本号设为稳定版 X.Y.Z，在 repository 或打包配置的 publish 中指定 GitHub 仓库，并确认生产构建命令可用。',
    '準備公開的 GitHub 儲存庫、Node.js 20+ 和 electron-builder 26.x。將 package.json 的版本設為穩定版 X.Y.Z，在 repository 或打包設定的 publish 中指定 GitHub 儲存庫，並確認正式建置指令可用。'
  )
  const blocks = (items) =>
    items
      .map((x) =>
        typeof x === 'string'
          ? `<p>${x}</p>`
          : x.note
            ? `<p class="note">${x.note}</p>`
            : x.language === 'bash'
              ? command(x.code)
              : snippet(x.code, x.language)
      )
      .join('')
  const contents = setup
    .map(
      ({ title: sTitle, blocks: items }, i) =>
        `<section id="step-${i + 1}"><h2><span class="num">${num(i)} / 05</span>${esc(sTitle)}</h2>${blocks(items)}</section>`
    )
    .join('')
  const sidebar = setup
    .map(({ title: sTitle }, i) =>
      link('#step-' + (i + 1), `<span class="num">${num(i)}</span>${esc(sTitle)}`)
    )
    .join('')
  const quickSchema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        '@id': `${quickUrl}#article`,
        headline: stepTitle,
        description: prerequisites,
        inLanguage: lang,
        url: quickUrl,
        image,
        author: AUTHOR,
        publisher: { '@type': 'Organization', name: 'Electron Release Kit', url: site },
        about: kit
      },
      {
        '@type': 'HowTo',
        '@id': `${quickUrl}#howto`,
        name: stepTitle,
        description: prerequisites,
        inLanguage: lang,
        step: setup.map(({ title: sTitle, blocks: items }, i) => ({
          '@type': 'HowToStep',
          position: i + 1,
          name: sTitle,
          url: `${quickUrl}#step-${i + 1}`,
          text: items
            .map((x) =>
              typeof x === 'string' ? cleanText(x) : x.note ? cleanText(x.note) : x.code
            )
            .join(' ')
        }))
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: home, item: base },
          { '@type': 'ListItem', position: 2, name: quick, item: quickUrl }
        ]
      }
    ]
  }
  const subRootRel = dir ? '../../' : '../'
  const subSiteAssets = subRootRel + 'site/'
  mkdirSync(fromRoot(root + 'quickstart/'), { recursive: true })
  await writePage({
    outputPath: root + 'quickstart/index.html',
    pagePath: 'quickstart/',
    kind: 'quickstart',
    title: `${quickSeoTitle} | ${name}`,
    description: prerequisites,
    canonical: quickUrl,
    ogType: 'article',
    schema: quickSchema,
    siteAssets: subSiteAssets,
    homeRel: '../',
    rootRel: subRootRel,
    body: article(
      quick,
      stepTitle,
      prerequisites,
      sidebar,
      contents + more('../' + topics[0].slug + '/', esc(topics[0][lang].title))
    )
  })

  const refDocs = [
    {
      slug: 'faq',
      nav: t('FAQ & Debugging', '常见问题', '常見問題'),
      seoTitle: t('FAQ & Local Update Debugging', '常见问题与本地联调', '常見問題與本地聯調'),
      lead: t(
        'Answers on update behaviour, code signing, version gates, and a step-by-step local feed debugging guide.',
        '关于更新行为、代码签名、版本门禁的常见问题解答，以及本机 HTTP 更新联调完整步骤。',
        '關於更新行為、程式碼簽章、版本門禁的常見問題解答，以及本機 HTTP 更新聯調完整步驟。'
      ),
      next: 'configuration'
    },
    {
      slug: 'configuration',
      nav: t('Configuration', '配置指南', '設定指南'),
      seoTitle: t(
        'Configuration & Workflow Inputs',
        '配置指南与工作流参数',
        '設定指南與工作流程參數'
      ),
      lead: t(
        'Complete reference for release-kit.config, multi-target recipes, reusable workflow inputs, and secrets.',
        'release-kit.config 配置结构、多平台与构建号常见配方、可复用工作流输入与机密完整参考。',
        'release-kit.config 設定結構、多平台與建置號常見配方、可重複使用工作流程輸入與機密完整參考。'
      ),
      next: 'how-it-works'
    },
    {
      slug: 'how-it-works',
      nav: t('How It Works', '工作原理', '工作原理'),
      seoTitle: t('How It Works & Security Design', '工作原理与安全设计', '工作原理與安全設計'),
      lead: t(
        'End-to-end 5-stage release pipeline, output assets, signing key isolation, and security boundaries.',
        '五阶段发布流水线、标准产物清单、私钥隔离机制及工程与安全边界说明。',
        '五階段發布流水線、標準產物清單、私鑰隔離機制及工程與安全邊界說明。'
      ),
      next: 'api'
    },
    {
      slug: 'api',
      nav: t('API & CLI', 'API 与命令行', 'API 與命令列'),
      seoTitle: t(
        'Main Process API & CLI Reference',
        '主进程 API 与命令行手册',
        '主程序 API 與命令列手冊'
      ),
      lead: t(
        'Main-process Sparkle integration, event lifecycle, erk CLI subcommands, and low-level trial helpers.',
        '主进程 Sparkle 接入接口、事件生命周期、erk 命令行子命令及底层试用接口完整参考。',
        '主程序 Sparkle 串接介面、事件生命週期、erk 命令列子指令及底層試用介面完整參考。'
      ),
      next: 'quickstart'
    }
  ]

  llms.push(
    '## ' + localeName,
    `- [${home}](${base})\n- [${quick}](${quickUrl})\n- [${docsNav}](${base}docs/)\n` +
      refDocs.map((d) => '- ' + mdLink(d.nav, base + d.slug + '/')).join('\n') +
      '\n' +
      topics.map((x) => '- ' + mdLink(x[lang].title, base + x.slug + '/guide.md')).join('\n')
  )

  // 3. Topic pages
  for (const topic of topics) {
    const { slug, next, doc, syntax, code } = topic
    const {
      title,
      seoTitle,
      summary,
      overview,
      table,
      step,
      instructions,
      checklist,
      questions: items
    } = topic[lang]
    const topicPath = slug + '/'
    const topicUrl = base + topicPath

    const relatedTopic = topics.find((x) => x.slug === next)[lang]
    const row = (cells, tag) =>
      '<tr>' + cells.map((c) => `<${tag}>${esc(c)}</${tag}>`).join('') + '</tr>'
    const toc = topics
      .map(
        (x) =>
          `<a href="../${x.slug}/"${x === topic ? ' aria-current="page"' : ''}>${esc(x[lang].title)}</a>`
      )
      .join('')
    const refSpecs = [
      [t('Project documentation', '项目文档', '專案文件'), '../' + doc + '/', ''],
      [quick, '../quickstart/', ''],
      ['Markdown', 'guide.md', ' ↗']
    ]
    const mdRefSpecs = [
      [t('Project documentation', '项目文档', '專案文件'), base + doc + '/'],
      [quick, base + 'quickstart/']
    ]
    if (
      [
        'electron-release',
        'electron-auto-update',
        'electron-sparkle',
        'macos-auto-update-without-certificate'
      ].includes(slug)
    ) {
      for (const v of ['v1.0.0', 'v1.0.1']) {
        refSpecs.push(['Demo ' + v, demo + '/releases/tag/' + v, ' ↗'])
        mdRefSpecs.push([
          t('Demo releases', '示例应用版本', '範例應用程式版本') + ' ' + v,
          demo + '/releases/tag/' + v
        ])
      }
      refSpecs.push([
        t('Build log', '构建记录', '建置紀錄'),
        demo + '/actions/runs/48626829485',
        ' ↗'
      ])
      mdRefSpecs.push([
        t('Successful build', '发布记录', '發布紀錄'),
        demo + '/actions/runs/48626829485'
      ])
    }
    if (slug === 'electron-release') {
      for (const guide of [
        'electron-builder-release',
        'electron-cross-platform-build',
        'electron-auto-update'
      ]) {
        const label = topics.find((entry) => entry.slug === guide)[lang].title
        refSpecs.push([label, '../' + guide + '/', ''])
        mdRefSpecs.push([label, base + guide + '/'])
      }
      const ymlUrl = demo + '/blob/v1.0.1/.github/workflows/release.yml'
      refSpecs.push(['v1.0.1 release.yml', ymlUrl, ' ↗'])
      mdRefSpecs.push(['v1.0.1 · release.yml', ymlUrl])
    }
    if (slug === 'electron-auto-update') {
      const api = t('Main process API', '主进程 API', '主程序 API')
      refSpecs.push([api, '../api/', ''])
      mdRefSpecs.push([api, base + 'api/'])
    }
    if (slug === 'electron-updater-alternatives' || slug === 'electron-auto-update') {
      refSpecs.push(
        ['electron-updater', 'https://www.electron.build/docs/features/auto-update/', ' ↗'],
        ['Sparkle', 'https://sparkle-project.org/documentation/', ' ↗']
      )
      mdRefSpecs.push(
        ['electron-updater', 'https://www.electron.build/docs/features/auto-update/'],
        ['Sparkle', 'https://sparkle-project.org/documentation/']
      )
    }

    const topicSchema = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'TechArticle',
          '@id': `${topicUrl}#article`,
          headline: title,
          description: summary,
          inLanguage: lang,
          url: topicUrl,
          image,
          author: AUTHOR,
          publisher: { '@type': 'Organization', name: 'Electron Release Kit', url: site },
          about: kit,
          citation: mdRefSpecs.map(([, href]) => href)
        },
        faqSchema(topicUrl, lang, items),
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: home, item: base },
            { '@type': 'ListItem', position: 2, name: guides, item: `${base}#guides` },
            { '@type': 'ListItem', position: 3, name: title, item: topicUrl }
          ]
        }
      ]
    }

    const example = topic.example
    const exampleHtml = example
      ? `<section id="${esc(example.id)}"><h2>${esc(example[lang].heading)}</h2><p>${esc(example[lang].intro)}</p>${snippet(example.code, example.syntax)}</section>`
      : ''
    const body = `<p>${esc(overview)}</p>${exampleHtml}<section><h2>${esc(table.heading)}</h2><div class="table-wrap" tabindex="0"><table><thead>${row(table.headers, 'th')}</thead><tbody>${table.rows.map((r) => row(r, 'td')).join('')}</tbody></table></div></section>
    <section><h2>${esc(step)}</h2><p>${esc(instructions)}</p>${snippet(code, syntax)}</section>
    <section><h2>${esc(checklist.heading)}</h2><ul>${checklist.items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></section>
    <section class="faq"><h2>${faqLabel}</h2>${faq(items)}</section>
    <p class="refs">${refSpecs.map(([label, href, suffix]) => link(href, esc(label) + suffix)).join(' ')}</p>
    ${more('../' + next + '/', esc(relatedTopic.title))}`

    mkdirSync(fromRoot(root + topicPath), { recursive: true })
    await writePage({
      outputPath: root + topicPath + 'index.html',
      pagePath: topicPath,
      kind: 'topic',
      title: `${seoTitle || title} | ${name}`,
      description: summary,
      canonical: topicUrl,
      ogType: 'article',
      markdownAlternate: `${topicUrl}guide.md`,
      schema: topicSchema,
      siteAssets: subSiteAssets,
      homeRel: '../',
      rootRel: subRootRel,
      body: article(guides, title, summary, toc, body)
    })

    await writeFormatted(
      root + topicPath + 'guide.md',
      [
        '# ' + title,
        summary,
        overview,
        ...(example
          ? [
              '## ' + example[lang].heading,
              example[lang].intro,
              '```' + example.syntax + '\n' + example.code + '\n```'
            ]
          : []),
        ...renderTableMarkdown(table),
        '## ' + step,
        instructions,
        '```' + syntax + '\n' + code + '\n```',
        ...renderChecklistMarkdown(checklist),
        ...items.flatMap(({ q, a }) => ['## ' + q, a]),
        mdRefSpecs.map(([label, href]) => '- ' + mdLink(label, href)).join('\n'),
        '## ' + t('Related guide', '相关指南', '相關指南'),
        mdLink(relatedTopic.title, base + next + '/'),
        mdLink('HTML', topicUrl)
      ].join('\n\n')
    )
  }

  // 4. Standalone documentation pages (docs overview + faq, configuration, how-it-works, api)
  const docLabel = t('Documentation', '项目文档', '專案文件')
  const onThisPage = t('On this page', '本页目录', '本頁目錄')
  const subDocsAssets = subRootRel + 'assets/'
  const docNavItems = [
    { slug: 'docs', nav: t('Overview', '文档总览', '文件總覽') },
    ...refDocs.map(({ slug, nav }) => ({ slug, nav }))
  ]
  const renderDocToc = (currentSlug, outline) => {
    const docSwitcher = docNavItems
      .map(
        (item) =>
          `<a href="../${item.slug}/"${item.slug === currentSlug ? ' aria-current="page"' : ''}>${esc(item.nav)}</a>`
      )
      .join('')
    const outlineLinks = outline
      .map(({ id, text }) => `<a href="#${esc(id)}">${esc(text)}</a>`)
      .join('')
    return `<div class="toc-docs"><span class="kicker">${esc(docLabel)}</span><nav aria-label="${esc(docLabel)}">${docSwitcher}</nav></div><details class="toc-mobile" open><summary><span class="kicker">${esc(onThisPage)}</span>${icon('down')}</summary><nav class="toc-outline" aria-label="${esc(onThisPage)}">${outlineLinks}</nav></details>`
  }

  const docsPath = 'docs/'
  const docsUrl = base + docsPath
  const docsGuide = buildDocsGuide({
    t,
    version,
    esc,
    icon,
    snippet,
    command,
    link,
    more,
    docsAssets: subDocsAssets
  })
  const docsSchema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        '@id': `${docsUrl}#article`,
        headline: docsGuide.title,
        description: docsGuide.lead,
        inLanguage: lang,
        url: docsUrl,
        image,
        author: AUTHOR,
        publisher: { '@type': 'Organization', name: 'Electron Release Kit', url: site },
        about: kit
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: home, item: base },
          { '@type': 'ListItem', position: 2, name: docLabel, item: docsUrl }
        ]
      }
    ]
  }
  mkdirSync(fromRoot(root + docsPath), { recursive: true })
  await writePage({
    outputPath: root + docsPath + 'index.html',
    pagePath: docsPath,
    kind: 'reference',
    title: `${docsGuide.seoTitle} | ${name}`,
    description: docsGuide.lead,
    canonical: docsUrl,
    ogType: 'article',
    schema: docsSchema,
    siteAssets: subSiteAssets,
    homeRel: '../',
    rootRel: subRootRel,
    body: `<main class="wrap"><div class="crumb">${link('../', home)} / ${esc(docLabel)}</div><div class="doc"><aside class="toc">${renderDocToc('docs', docsGuide.outline)}</aside><article class="article"><h1>${esc(docsGuide.title)}</h1><p class="lead">${esc(docsGuide.lead)}</p>${docsGuide.bodyHtml}</article></div></main>`
  })

  const docSources = new Map()
  const headingMap = new Map()
  for (const d of refDocs) {
    const md = readFileSync(fromRoot('docs/' + docs + d.slug + '.md'), 'utf8')
    docSources.set(d.slug, md)
    headingMap.set(d.slug, extractHeadingIds(md))
  }
  for (const d of refDocs) {
    const docPath = d.slug + '/'
    const docUrl = base + docPath
    const rendered = renderDocMarkdown(docSources.get(d.slug), {
      docsAssets: subDocsAssets,
      repo,
      docSlug: d.slug,
      headingMap,
      snippet
    })
    const tocHtml = renderDocToc(d.slug, rendered.outline)
    const nextTarget = refDocs.find((item) => item.slug === d.next)
    const nextLink = nextTarget
      ? more('../' + nextTarget.slug + '/', esc(nextTarget.nav))
      : more('../quickstart/', esc(quick))

    const graph = [
      {
        '@type': 'TechArticle',
        '@id': `${docUrl}#article`,
        headline: rendered.title,
        description: d.lead,
        inLanguage: lang,
        url: docUrl,
        image,
        author: AUTHOR,
        publisher: { '@type': 'Organization', name: 'Electron Release Kit', url: site },
        about: kit
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: home, item: base },
          { '@type': 'ListItem', position: 2, name: docLabel, item: docsUrl },
          { '@type': 'ListItem', position: 3, name: rendered.title, item: docUrl }
        ]
      }
    ]
    if (d.slug === 'faq' && rendered.faqItems.length) {
      graph.push(faqSchema(docUrl, lang, rendered.faqItems))
    }

    mkdirSync(fromRoot(root + docPath), { recursive: true })
    await writePage({
      outputPath: root + docPath + 'index.html',
      pagePath: docPath,
      kind: 'reference',
      title: `${d.seoTitle} | ${name}`,
      description: d.lead,
      canonical: docUrl,
      ogType: 'article',
      schema: { '@context': 'https://schema.org', '@graph': graph },
      siteAssets: subSiteAssets,
      homeRel: '../',
      rootRel: subRootRel,
      body: `<main class="wrap"><div class="crumb">${link('../', home)} / ${link('../docs/', esc(docLabel))}</div><div class="doc"><aside class="toc">${tocHtml}</aside><article class="article"><h1>${esc(rendered.title)}</h1><p class="lead">${esc(d.lead)}</p>${rendered.bodyHtml}${nextLink}</article></div></main>`
    })
  }

  function article(label, title, lead, toc, body) {
    return `<main class="wrap"><div class="crumb">${link('../', home)} / ${esc(label)}</div><div class="doc"><aside class="toc"><span class="kicker">${esc(label)}</span>${toc}</aside><article class="article"><h1>${esc(title)}</h1><p class="lead">${esc(lead)}</p>${body}</article></div></main>`
  }

  async function writePage({
    outputPath,
    pagePath,
    kind,
    title,
    description,
    canonical,
    ogType,
    markdownAlternate,
    schema,
    siteAssets,
    homeRel,
    rootRel,
    body
  }) {
    const modified = contentDates[pagePath] ?? '2026-12-16'
    schema['@graph'][0].dateModified = modified
    urls.push({ url: canonical, modified })
    const docsAttr =
      pagePath === 'docs/' ? ' aria-current="page"' : kind === 'reference' ? ' class="active"' : ''
    const nav = `${link(homeRel + '#workflow', workflow)}<a href="${homeRel}quickstart/"${kind === 'quickstart' ? ' aria-current="page"' : ''}>${quick}</a><a href="${homeRel}docs/"${docsAttr}>${docsNav}</a>${link(homeRel + '#guides', guides)}${link(homeRel + '#faq', t('FAQ', '常见问题', '常見問題'))}`
    const langs = locales
      .map(
        (l) =>
          `<a hreflang="${l.lang}" lang="${l.lang}" href="${rootRel + l.dir + pagePath || './'}"${lang === l.lang ? ' aria-current="page"' : ''}>${l.name}</a>`
      )
      .join('')
    const hreflangs = [...locales, { lang: 'x-default', dir: '' }]
      .map((l) => `<link rel="alternate" hreflang="${l.lang}" href="${site + l.dir + pagePath}">`)
      .join('')
    const motion =
      kind === 'home'
        ? ['third_party/gsap.min.js', 'third_party/ScrollTrigger.min.js', 'motion.js']
            .map((src) => `<script defer src="${siteAssets + src}"></script>`)
            .join('')
        : ''
    const verification =
      kind === 'home' && lang === 'en'
        ? '<meta name="google-site-verification" content="5bCtyYo5eBRyRsKRqRnQHcaMBN4IggklqcvQvUNETHM">'
        : ''
    const sitemapLink =
      kind === 'home' ? `<link rel="sitemap" type="application/xml" href="${site}sitemap.xml">` : ''
    const mdAlt = markdownAlternate
      ? `<link rel="alternate" type="text/markdown" href="${markdownAlternate}">`
      : ''

    const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">${verification}<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(description)}">${sitemapLink}<link rel="canonical" href="${canonical}">${hreflangs}${mdAlt}<meta property="og:title" content="${esc(title)}"><meta property="og:type" content="${ogType}"><meta property="og:site_name" content="Electron Release Kit"><meta property="og:url" content="${canonical}"><meta property="og:locale" content="${ogLocale}"><meta property="og:description" content="${esc(description)}"><meta property="og:image" content="${image}"><meta property="og:image:alt" content="Electron Release Kit · macOS / Windows / Linux"><meta property="og:image:width" content="1280"><meta property="og:image:height" content="640"><meta name="twitter:card" content="summary_large_image"><link rel="icon" href="${siteAssets}stack.svg"><link rel="stylesheet" href="${siteAssets}base.css"><link rel="stylesheet" href="${siteAssets}theme.css"><script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script><script defer src="${siteAssets}ui.js"></script>${motion}</head>
    <body class="${kind}"><header class="site-header"><div class="bar wrap">
      <a class="brand" href="${homeRel}"><img src="${siteAssets}stack.svg" width="44" height="40" alt="">Electron Release Kit</a>
      <nav class="nav">${nav}</nav><div class="utilities">
      <details class="languages"><summary aria-label="${t('Language', '语言', '語言')}">${icon('globe')}<span>${localeName}</span>${icon('down')}</summary><div>${langs}</div></details>
      <a class="git" aria-label="GitHub" href="${repo}">${icon('github')}</a>
      <button class="hamburger" aria-controls="mobile" aria-expanded="false" aria-label="${t('Menu', '菜单', '選單')}">${icon('menu')}</button></div>
      <nav class="nav-mobile" id="mobile" hidden>${nav}</nav></div></header>
      ${body}
      <footer class="footer wrap"><div><strong>Electron Release Kit</strong> · <a href="${npm}">${name}</a> · MIT</div><nav>${link(homeRel + 'quickstart/', quick)}${link(homeRel + 'docs/', docsNav)}${link(npm, 'npm ↗')}${link(demo, 'Demo ↗')}${link(repo, 'GitHub ↗')}</nav></footer>
    </body></html>`
    await writeFormatted(outputPath, html)
  }
}

writeFileSync(fromRoot('docs/llms.txt'), llms.join('\n\n') + '\n')
writeFileSync(fromRoot('docs/sitemap.txt'), urls.map(({ url }) => url).join('\n') + '\n')
writeFileSync(
  fromRoot('docs/sitemap.xml'),
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls
      .map(({ url, modified }) => `  <url><loc>${url}</loc><lastmod>${modified}</lastmod></url>`)
      .join('\n') +
    '\n</urlset>\n'
)
writeFileSync(
  fromRoot('docs/robots.txt'),
  `User-agent: *\nAllow: /\n\nSitemap: ${site}sitemap.xml\n`
)
