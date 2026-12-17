import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => readFileSync(path, 'utf8')
const { homepage, name, version } = JSON.parse(read('package.json'))
const topics = JSON.parse(read('scripts/site/topics.json'))
const homeFolders = ['', 'zh-CN/', 'zh-TW/']
const quickstartFolders = homeFolders.map((base) => base + 'quickstart/')
const docSlugs = ['docs', 'faq', 'configuration', 'how-it-works', 'api']
const docFolders = homeFolders.flatMap((base) => docSlugs.map((slug) => base + slug + '/'))
const topicFolders = homeFolders.flatMap((base) => topics.map(({ slug }) => base + slug + '/'))
const folders = [...homeFolders, ...quickstartFolders, ...docFolders, ...topicFolders]

function readJsonLd(html, label) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
  assert.ok(match, label + ' missing JSON-LD')
  return JSON.parse(match[1])
}

test('官网两份站点地图与 robots.txt 覆盖所有语言、文档和专题，网址无重复', () => {
  const expected = folders.map((folder) => homepage + folder).sort()
  assert.equal(new Set(expected).size, expected.length)
  const xml = [...read('docs/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1])
  assert.deepEqual(xml.sort(), expected)
  assert.deepEqual(read('docs/sitemap.txt').trim().split(/\r?\n/).sort(), expected)
  const robots = read('docs/robots.txt')
  assert.ok(robots.includes('User-agent: *'))
  assert.ok(robots.includes('Allow: /'))
  assert.ok(robots.includes(`Sitemap: ${homepage}sitemap.xml`))
})

// sitemap 的 hreflang alternate 是搜索引擎的语言信号，生成器改坏不会有页面报错。
test('站点地图每条网址的 hreflang alternate 完整指向对应语言路径', () => {
  const xml = read('docs/sitemap.xml')
  assert.ok(
    xml.includes('xmlns:xhtml="http://www.w3.org/1999/xhtml"'),
    'sitemap.xml missing xhtml namespace'
  )
  const entries = xml.match(/<url>[\s\S]*?<\/url>/g)
  assert.ok(entries.length > 0, 'sitemap.xml has no <url> entries')
  const dirs = { en: '', 'zh-CN': 'zh-CN/', 'zh-TW': 'zh-TW/', 'x-default': '' }
  const locs = new Set(entries.map((entry) => entry.match(/<loc>(.*?)<\/loc>/)[1]))
  for (const entry of entries) {
    const loc = entry.match(/<loc>(.*?)<\/loc>/)[1]
    // en 与 x-default 都指向无语言目录的路径，zh-CN/zh-TW 加各自目录前缀。
    const path = loc.slice(homepage.length).replace(/^zh-(?:CN|TW)\//, '')
    const alternates = [
      ...entry.matchAll(/<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)
    ]
    assert.deepEqual(
      alternates.map(([, lang]) => lang).sort(),
      ['en', 'x-default', 'zh-CN', 'zh-TW'],
      loc + ' alternate 语言不全'
    )
    for (const [, lang, href] of alternates) {
      assert.equal(href, homepage + dirs[lang] + path, `${loc} hreflang=${lang} 路径不对`)
      assert.ok(locs.has(href), `${loc} 的 alternate ${href} 不在站点地图里`)
    }
  }
})

test('官网静态页面的包名、规范地址和结构化数据与 npm 元数据一致', () => {
  for (const folder of folders) {
    const rawHtml = read('docs/' + folder + 'index.html')
    assert.ok(!rawHtml.includes('noindex'), folder + ' must not contain noindex')
    const html = rawHtml.replace(/\s+/g, ' ')
    const title = html.match(/<title>(.*?)<\/title>/s)?.[1]?.trim()
    assert.ok(title?.includes(name), folder + 'index.html')
    const expectedUrl = homepage + folder
    assert.ok(html.includes('rel="canonical" href="' + expectedUrl + '"'), folder)
    if (html.includes('class="hero"')) {
      assert.ok(
        html.includes('href="https://www.npmjs.com/package/' + name + '">' + name + '</a>'),
        folder
      )
    }

    const ld = readJsonLd(rawHtml, folder)
    assert.ok(Array.isArray(ld['@graph']), folder + ' JSON-LD missing @graph')

    if (homeFolders.includes(folder)) {
      const faq = ld['@graph'].find((node) => node['@type'] === 'FAQPage')
      assert.ok(faq, folder + ' missing FAQPage')
      const code = ld['@graph'].find((node) => node['@type'] === 'SoftwareSourceCode')
      assert.ok(code, folder + ' missing SoftwareSourceCode')
      const hero = html.match(/<section class="hero">(.*?)<\/section>/)?.[1]
      assert.ok(hero, folder + ' missing hero')
      const heading = hero.match(/<h1>(.*?)<\/h1>/)?.[1]?.replace(/<[^>]+>/g, '')
      assert.equal(heading, code.name, folder + ' product name')
      assert.ok(hero.includes('href="electron-release/"'), folder + ' missing release guide')
      assert.equal(code.url, expectedUrl, folder + ' SoftwareSourceCode.url')
      assert.equal(code.softwareVersion, version, folder + ' SoftwareSourceCode.softwareVersion')
      assert.ok(code.dateModified, folder + ' SoftwareSourceCode.dateModified')
      assert.ok(faq.mainEntity.length >= 3, folder + ' FAQPage.mainEntity')
    } else if (quickstartFolders.includes(folder)) {
      assert.ok(title.length <= 75, `${folder} title too long (${title.length}): ${title}`)
      const article = ld['@graph'].find((node) => node['@type'] === 'TechArticle')
      assert.ok(article, folder + ' missing TechArticle')
      assert.equal(article.url, expectedUrl, folder + ' TechArticle.url')
      assert.ok(article.dateModified, folder + ' TechArticle.dateModified')
      const howTo = ld['@graph'].find((node) => node['@type'] === 'HowTo')
      assert.ok(howTo, folder + ' missing HowTo')
      assert.equal(howTo.step?.length, 5, folder + ' HowTo should have 5 steps')
      const breadcrumb = ld['@graph'].find((node) => node['@type'] === 'BreadcrumbList')
      assert.ok(breadcrumb, folder + ' missing BreadcrumbList')
    } else if (docFolders.includes(folder)) {
      assert.ok(title.length <= 75, `${folder} title too long (${title.length}): ${title}`)
      const article = ld['@graph'].find((node) => node['@type'] === 'TechArticle')
      assert.ok(article, folder + ' missing TechArticle')
      assert.equal(article.url, expectedUrl, folder + ' TechArticle.url')
      assert.ok(article.dateModified, folder + ' TechArticle.dateModified')
      const breadcrumb = ld['@graph'].find((node) => node['@type'] === 'BreadcrumbList')
      assert.ok(breadcrumb, folder + ' missing BreadcrumbList')
      if (folder.endsWith('faq/')) {
        const faq = ld['@graph'].find((node) => node['@type'] === 'FAQPage')
        assert.ok(faq, folder + ' missing FAQPage')
        assert.ok(faq.mainEntity.length >= 10, folder + ' FAQPage.mainEntity')
      }
    } else {
      assert.ok(title.length <= 75, `${folder} title too long (${title.length}): ${title}`)
      assert.ok(html.includes('<table>'), folder + ' missing comparison table')
      const article = ld['@graph'].find((node) => node['@type'] === 'TechArticle')
      assert.ok(article, folder + ' missing TechArticle')
      assert.equal(article.url, expectedUrl, folder + ' TechArticle.url')
      assert.ok(article.dateModified, folder + ' TechArticle.dateModified')
      const faq = ld['@graph'].find((node) => node['@type'] === 'FAQPage')
      assert.ok(faq, folder + ' missing FAQPage')
      assert.ok(faq.mainEntity.length >= 4, folder + ' FAQPage.mainEntity')
      const breadcrumb = ld['@graph'].find((node) => node['@type'] === 'BreadcrumbList')
      assert.ok(breadcrumb, folder + ' missing BreadcrumbList')
      const md = read('docs/' + folder + 'guide.md')
      assert.ok(md.includes('| ---'), folder + 'guide.md missing Markdown table')
    }
  }
})

test('官网 FAQ 与文档链接指向站内独立网页而非 GitHub Markdown，且站内锚点与图片有效', () => {
  for (const base of homeFolders) {
    const homeHtml = read('docs/' + base + 'index.html')
    assert.ok(
      !homeHtml.includes('github.com/PZRvm/electron-release-kit/blob/main/docs/'),
      base + ' must link to intra-site pages instead of GitHub docs'
    )
    const headerNav = homeHtml.match(/<nav class="nav">[\s\S]*?<\/nav>/)?.[0] || ''
    assert.ok(headerNav.includes('href="./docs/"'), `${base} header nav missing ./docs/`)
    const startSection = homeHtml.match(/<section class="start[\s\S]*?<\/section>/)?.[0] || ''
    assert.ok(startSection.includes('href="quickstart/"'), `${base} #start missing quickstart/`)
    assert.ok(startSection.includes('href="docs/"'), `${base} #start missing docs/`)
    const footerNav = homeHtml.match(/<footer[\s\S]*?<\/footer>/)?.[0] || ''
    assert.ok(footerNav.includes('href="./docs/"'), `${base} footer missing ./docs/`)
    const faqSection = homeHtml.match(/<section id="faq"[\s\S]*?<\/section>/)?.[0] || ''
    assert.ok(faqSection, base + ' missing #faq section')
    for (const slug of ['faq/', 'configuration/', 'how-it-works/']) {
      assert.ok(faqSection.includes(`href="${slug}"`), `${base} #faq missing ${slug}`)
    }
  }

  for (const folder of topicFolders) {
    const html = read('docs/' + folder + 'index.html')
    const refs = html.match(/<p class="refs">[\s\S]*?<\/p>/)?.[0] || ''
    assert.ok(
      !refs.includes('github.com/PZRvm/electron-release-kit/blob/main/docs/'),
      folder + ' .refs must link to intra-site doc page'
    )
  }

  for (const folder of docFolders) {
    const html = read('docs/' + folder + 'index.html')
    const articleHtml = html.match(/<article class="article">[\s\S]*?<\/article>/)?.[0] || ''
    assert.ok(articleHtml, folder + ' missing article')
    assert.ok(
      !html.includes('github.com/PZRvm/electron-release-kit/blob/main/docs/'),
      folder + ' must not link directly to GitHub Markdown docs'
    )
    const tocDocs = html.match(/<div class="toc-docs">[\s\S]*?<\/div>/)?.[0] || ''
    assert.ok(tocDocs.includes('href="../docs/"'), `${folder} .toc-docs missing ../docs/`)

    for (const [, src] of articleHtml.matchAll(/<img[^>]+src="([^"]+)"/g)) {
      const resolved = new URL(src, 'https://example.com/' + folder).pathname.slice(1)
      assert.ok(
        existsSync('docs/' + resolved),
        `${folder} broken image: ${src} -> docs/${resolved}`
      )
    }

    for (const [, href] of html.matchAll(/<a[^>]+href="([^"]+)"/g)) {
      if (href.startsWith('http') || href.startsWith('mailto:')) continue
      const [pathPart, hashPart] = href.split('#')
      const targetFolder = pathPart
        ? new URL(pathPart, 'https://example.com/' + folder).pathname.slice(1)
        : folder
      const targetFile = targetFolder.endsWith('.md')
        ? 'docs/' + targetFolder
        : 'docs/' + targetFolder + 'index.html'
      assert.ok(existsSync(targetFile), `${folder} missing target page for ${href}`)
      if (!hashPart) continue
      const targetHtml = read(targetFile)
      const decodedHash = decodeURIComponent(hashPart)
      assert.ok(
        targetHtml.includes(`id="${decodedHash}"`) || targetHtml.includes(`id="${hashPart}"`),
        `${folder} broken anchor ${href} in ${targetFile}`
      )
    }
  }
})

test('官网所需静态资源与脚本文件完整存在', () => {
  for (const file of [
    'base.css',
    'theme.css',
    'ui.js',
    'motion.js',
    'inter.woff2',
    'stack.svg',
    'third_party/gsap.min.js',
    'third_party/ScrollTrigger.min.js'
  ]) {
    assert.ok(existsSync('docs/site/' + file), 'missing docs/site/' + file)
  }
})

test('首页在 ScrollTrigger 测量前把根滚动切到即时并刷新样式', () => {
  // 刷新页面后浏览器会恢复滚动位置。ScrollTrigger 测量前滚回顶部却读取缓存的滚动量，Chrome 只有在样式
  // 已刷新时才同步应用这次滚动，否则每个触发区间的起止点都会偏移一个恢复的滚动量。
  const motion = read('docs/site/motion.js')
  const refreshInit = motion.indexOf("addEventListener('refreshInit'")
  assert.ok(refreshInit > -1, 'motion.js 未监听 refreshInit')
  const setInstant = motion.indexOf("style.scrollBehavior = 'auto'", refreshInit)
  const flush = motion.indexOf('getComputedStyle(root).scrollBehavior', refreshInit)
  assert.ok(setInstant > refreshInit, '应在 refreshInit 里把 scroll-behavior 切为 auto')
  assert.ok(flush > setInstant, '切换后应读取一次计算样式')
})

// 与 scripts/site/build.mjs 的 escape 同款：HTML 里的问题原文带实体转义。
const escapeHtml = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

// 01-B1：内容级断言。之前只查 URL 集合与结构标记，改了 topics.json 的正文却忘记重跑
// 生成器时（sitemap 不变）全部测试仍然通过，旧内容会照常上线。每个专题页必须出现
// topics.json 里对应语言的首个问题原文。
test('每个专题页出现对应语言 topics.json 首个问题的原文', () => {
  const langs = [
    ['en', ''],
    ['zh-CN', 'zh-CN/'],
    ['zh-TW', 'zh-TW/']
  ]
  for (const topic of topics) {
    for (const [lang, base] of langs) {
      const question = topic[lang].questions[0].q
      assert.ok(question, `${topic.slug} 的 ${lang} topics.json 没有问题条目`)
      const html = read(`docs/${base}${topic.slug}/index.html`)
      assert.ok(
        html.includes(escapeHtml(question)),
        `${base}${topic.slug}/index.html 缺少 ${lang} 的首个问题原文——topics.json 改动后忘了跑 npm run build:site？`
      )
    }
  }
})

test('每个规范网址的语言链接双向对应，站点地图与页面修改日期一致', () => {
  const dates = new Map(
    [...read('docs/sitemap.xml').matchAll(/<loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g)].map(
      ([, url, date]) => [url, date]
    )
  )
  const languages = { en: '', 'zh-CN': 'zh-CN/', 'zh-TW': 'zh-TW/', 'x-default': '' }
  for (const folder of folders) {
    const source = read('docs/' + folder + 'index.html')
    const head = source.split('</head>')[0].replace(/\s+/g, ' ')
    const path = folder.replace(/^zh-(CN|TW)\//, '')
    assert.equal(source.match(/<h1\b/g)?.length, 1, folder)
    assert.equal(head.match(/rel="canonical"/g)?.length, 1, folder)
    assert.equal(head.match(/hreflang=/g)?.length, 4, folder)
    for (const [lang, dir] of Object.entries(languages)) {
      assert.ok(
        head.includes(`rel="alternate" hreflang="${lang}" href="${homepage}${dir}${path}"`),
        folder + lang
      )
    }
    const entity = readJsonLd(source, folder)['@graph'][0]
    assert.match(dates.get(homepage + folder), /^\d{4}-\d{2}-\d{2}$/, folder)
    assert.equal(entity.dateModified, dates.get(homepage + folder), folder)
    const kit = entity.about ?? entity
    assert.equal(kit['@id'], homepage + '#kit', folder)
    assert.deepEqual(kit.alternateName, [name, 'ERK'], folder)
  }
})

test('首页、README 和自动更新专题三语互通，HTML 和 Markdown 提供主进程示例', () => {
  const index = read('docs/llms.txt')
  assert.ok(read('docs/index.html').includes('name="google-site-verification"'))
  for (const base of homeFolders) {
    const home = read('docs/' + base + 'index.html').replace(/\s+/g, ' ')
    const guide = base + 'electron-auto-update/'
    const readme = read(base ? 'README.' + base.slice(0, -1) + '.md' : 'README.md')
    assert.match(home, /<title>[^<]*ERK/, base)
    assert.match(home, /<section class="hero">.*?<p>[^<]*ERK/, base)
    assert.match(home, /<details id="erk">.*?href="electron-auto-update\/"/, base)
    assert.ok(readme.includes(homepage + guide), base)
    assert.ok(index.includes(homepage + guide + 'guide.md'), base)
    const html = read('docs/' + guide + 'index.html').split('<body')[1]
    const md = read('docs/' + guide + 'guide.md')
    for (const value of [
      'initSparkle()',
      'autoUpdater.checkForUpdates()',
      'appcast-arm64.xml',
      'latest-linux-arm64.yml',
      'ERK'
    ]) {
      assert.ok(html.includes(value) && md.includes(value), guide + value)
    }
  }
})

test('三语发版入口与 GitHub 发布示例可从首页、README 和 Markdown 找到', () => {
  for (const base of homeFolders) {
    const url = homepage + base + 'electron-release/'
    const dir = 'docs/' + base
    const readme = read(base ? 'README.' + base.slice(0, -1) + '.md' : 'README.md')
    assert.ok(readme.includes(url), base)
    assert.ok(read(dir + 'index.html').includes('href="electron-release/"'), base)
    assert.ok(read('docs/llms.txt').includes(url + 'guide.md'), base)
    const html = read(dir + 'electron-release/index.html')
    const md = read(dir + 'electron-release/guide.md')
    assert.match(html, /<title>Electron Release\b/i, base)
    for (const value of [
      'gh release view v1.0.1',
      'npx erk prepare-release --print',
      'SHA256SUMS.txt'
    ]) {
      assert.ok(html.includes(value) && md.includes(value), base + value)
    }
    const article = html.split('<article class="article">')[1]
    for (const slug of [
      'electron-github-actions',
      'electron-builder-release',
      'electron-cross-platform-build',
      'electron-auto-update'
    ]) {
      assert.ok(article.includes('href="../' + slug + '/"'), base + slug)
      assert.ok(md.includes(homepage + base + slug + '/'), base + slug)
    }
    const builder = read(dir + 'electron-builder-release/guide.md')
    assert.ok(builder.includes('```yaml\npublish:\n  provider: github'), base)
  }
})

test('第三轮 SEO 与 GEO 守卫：llms-full、404、方形图标、图片尺寸、FAQ 回答完整与排障专题', () => {
  const llms = read('docs/llms.txt')
  assert.ok(llms.includes('## Optional'), 'docs/llms.txt missing ## Optional')
  assert.ok(llms.includes(homepage + 'llms-full.txt'), 'docs/llms.txt missing llms-full.txt')
  assert.ok(llms.includes(': '), 'docs/llms.txt missing link descriptions')

  const llmsFull = read('docs/llms-full.txt')
  for (const needle of [
    `v${version}`,
    'electron-release-kit/main',
    `uses: PZRvm/electron-release-kit/.github/workflows/release.yml@v${version}`,
    'Could not get code signature for running application'
  ]) {
    assert.ok(llmsFull.includes(needle), 'docs/llms-full.txt missing ' + needle)
  }

  const notFound = read('docs/404.html')
  for (const target of [homepage, `${homepage}zh-CN/`, `${homepage}zh-TW/`]) {
    assert.ok(notFound.includes(`href="${target}"`), 'docs/404.html missing ' + target)
  }

  const favicon = read('docs/site/favicon.svg')
  const vb = favicon.match(/viewBox="0 0 (\d+) (\d+)"/)
  assert.ok(vb && vb[1] === vb[2], 'docs/site/favicon.svg must have a 1:1 square viewBox')

  const topicRegex = new RegExp(`href="\\.\\./(?:${topics.map((t) => t.slug).join('|')})/"`)
  for (const folder of docFolders) {
    const html = read('docs/' + folder + 'index.html')
    const articleHtml = html.match(/<article class="article">[\s\S]*?<\/article>/)?.[0] || ''
    assert.ok(topicRegex.test(articleHtml), folder + ' must link directly to at least one topic')
    for (const [imgTag] of articleHtml.matchAll(/<img\b[^>]*>/g)) {
      assert.ok(
        /\bwidth="\d+"/.test(imgTag) && /\bheight="\d+"/.test(imgTag),
        `${folder} image missing width/height: ${imgTag}`
      )
    }
    if (folder.endsWith('faq/')) {
      const faq = readJsonLd(html, folder)['@graph'].find((n) => n['@type'] === 'FAQPage')
      for (const entry of faq.mainEntity) {
        assert.doesNotMatch(
          entry.acceptedAnswer.text.trim(),
          /[:：]$/,
          `${folder} truncated FAQ JSON-LD answer: ${entry.name}`
        )
      }
    }
  }

  for (const readmeName of ['README.md', 'README.zh-CN.md', 'README.zh-TW.md']) {
    const md = read(readmeName)
    assert.ok(
      md.includes(`@v${version}`),
      `${readmeName} workflow example must match package version @v${version}`
    )
    assert.doesNotMatch(md, /\]\(\.\/docs\//, `${readmeName} must not use relative ./docs/ links`)
  }

  for (const base of homeFolders) {
    const dir = 'docs/' + base + 'electron-auto-update-troubleshooting/'
    const html = read(dir + 'index.html')
    const md = read(dir + 'guide.md')
    for (const needle of ['Could not get code signature for running application', 'xattr -cr']) {
      assert.ok(html.includes(needle) && md.includes(needle), dir + ' missing ' + needle)
    }
  }
})
