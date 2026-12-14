// Run node scripts/site/build.mjs from the repository root after editing topics.json.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { format, resolveConfig } from 'prettier'
const topics = JSON.parse(readFileSync(new URL('./topics.json', import.meta.url), 'utf8'))
const config = await resolveConfig('docs/index.html')
const site = 'https://pzrvm.github.io/electron-release-kit/'
const repo = 'https://github.com/PZRvm/electron-release-kit'
const demo = repo + '-demo'
const locales = [
  {
    lang: 'en',
    dir: '',
    docs: 'en/',
    name: 'English',
    heading: 'Release guides',
    source: 'Project documentation',
    related: 'Related guide',
    example: 'Demo releases',
    run: 'Successful build',
    home: 'Quickstart'
  },
  {
    lang: 'zh-CN',
    dir: 'zh-CN/',
    docs: '',
    name: '简体中文',
    heading: '发版指南',
    source: '项目文档',
    related: '相关指南',
    example: '示例应用版本',
    run: '发布记录',
    home: '快速接入'
  },
  {
    lang: 'zh-TW',
    dir: 'zh-TW/',
    docs: 'zh-TW/',
    name: '繁體中文',
    heading: '發布指南',
    source: '專案文件',
    related: '相關指南',
    example: '範例應用程式版本',
    run: '發布紀錄',
    home: '快速接入'
  }
]
const urls = []
const index = [
  '# Electron Release Kit (electron-release-kit)',
  '> Release automation for electron-builder apps using GitHub Actions. Sparkle on macOS, NSIS on Windows and AppImage on Linux.',
  `- [Source](${repo})\n- [npm](https://www.npmjs.com/package/electron-release-kit)\n- [Demo](${demo}/releases)`
]
const escape = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const link = ([name, url]) => `<a href="${url}">${escape(name)}</a>`
const markdown = ([name, url]) => `[${name}](${url})`
async function write(filepath, body) {
  writeFileSync(filepath, await format(body, { ...config, filepath }))
}
for (const { lang, dir, docs, name, heading, source, related, example, run, home } of locales) {
  const base = site + dir
  const root = 'docs/' + dir
  const assets = dir ? '../../site/' : '../site/'
  urls.push(base)
  const lists = topics.map((t) => [t[lang].title, t.slug + '/'])
  const catalog = `<section id="guides"><h2>${heading}</h2><ul>${lists.map((item) => '<li>' + link(item) + '</li>').join('')}</ul></section>`
  const filename = root + 'index.html'
  const html = readFileSync(filename, 'utf8')
  const updated = html
    .replace(/<section id="guides">[\s\S]*?<\/section>\s*/, '')
    .replace('<section id="faq">', catalog + '<section id="faq">')
  if (!updated.includes(catalog)) throw Error('Missing FAQ in ' + filename)
  await write(filename, updated)
  index.push(
    '## ' + name,
    `- [${home}](${base})\n` +
      lists.map(([title, path]) => '- ' + markdown([title, base + path + 'guide.md'])).join('\n')
  )
  for (const topic of topics) {
    const { slug, syntax, code, doc, next } = topic
    const { title, summary, step, instructions, questions } = topic[lang]
    const path = slug + '/'
    const url = base + path
    urls.push(url)
    const refs = [
      [source, repo + '/blob/main/docs/' + docs + doc + '.md'],
      [home, base + '#start']
    ]
    if (
      [
        'electron-release',
        'electron-auto-update',
        'electron-sparkle',
        'macos-auto-update-without-certificate'
      ].includes(slug)
    ) {
      refs.push(
        [example + ' v1.0.0', demo + '/releases/tag/v1.0.0'],
        [example + ' v1.0.1', demo + '/releases/tag/v1.0.1'],
        [run, demo + '/actions/runs/48626829485']
      )
    }
    if (slug === 'electron-updater-alternatives')
      refs.push(
        ['electron-updater', 'https://www.electron.build/docs/features/auto-update/'],
        ['Sparkle', 'https://sparkle-project.org/documentation/']
      )
    const other = topics.find((t) => t.slug === next)[lang]
    const relatedLink = [other.title, base + next + '/']
    const image = site + 'site/share-' + lang + '.png'
    const schema = {
      '@context': 'https://schema.org',
      '@type': 'TechArticle',
      headline: title,
      description: summary,
      inLanguage: lang,
      url,
      image,
      about: {
        '@type': 'SoftwareSourceCode',
        name: 'Electron Release Kit',
        alternateName: 'electron-release-kit',
        codeRepository: repo
      },
      citation: refs.map(([, href]) => href)
    }
    const fullTitle = escape(title) + ' | electron-release-kit'
    mkdirSync(root + path, { recursive: true })
    await write(
      root + path + 'index.html',
      `<!doctype html>
  <html lang="${lang}"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${fullTitle}</title><meta name="description" content="${escape(summary)}">
  <link rel="canonical" href="${url}">
  ${[...locales, { lang: 'x-default', dir: '' }].map((l) => `<link rel="alternate" hreflang="${l.lang}" href="${site + l.dir + path}">`).join('')}
  <link rel="alternate" type="text/markdown" href="${url}guide.md">
  <meta property="og:type" content="article"><meta property="og:title" content="${fullTitle}">
  <meta property="og:description" content="${escape(summary)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${image}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="${assets}stack.svg"><link rel="stylesheet" href="${assets}style.css">
  <script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>
  </head><body><header><a class="brand" href="../"><img src="${assets}stack.svg" width="45" height="42" alt="">Electron Release Kit</a>
  <nav>${locales.map((l) => `<a hreflang="${l.lang}" lang="${l.lang}" href="${site + l.dir + path}" ${lang === l.lang ? 'aria-current="page"' : ''}>${l.name}</a>`).join('')}<a class="git" href="${repo}">GitHub ↗</a></nav></header>
  <main class="guide"><a href="../#guides">← ${heading}</a>
  <h1>${escape(title)}</h1><p>${escape(summary)}</p>
  <h2>${escape(step)}</h2><p>${escape(instructions)}</p>
  <pre><code class="language-${syntax}">${escape(code)}</code></pre>
  ${questions.map(({ q, a }) => `<h2>${escape(q)}</h2><p>${escape(a)}</p>`).join('')}
  <ul>${refs.map((ref) => '<li>' + link(ref) + '</li>').join('')}</ul>
  <h2>${related}</h2>${link(relatedLink)}</main>
  <footer><strong>Electron Release Kit · MIT</strong><nav><a href="guide.md">Markdown</a><a href="../#start">${home}</a></nav></footer>
  </body></html>`
    )
    await write(
      root + path + 'guide.md',
      [
        '# ' + title,
        summary,
        '## ' + step,
        instructions,
        '```' + syntax + '\n' + code + '\n```',
        ...questions.flatMap(({ q, a }) => ['## ' + q, a]),
        refs.map((ref) => '- ' + markdown(ref)).join('\n'),
        '## ' + related,
        markdown(relatedLink),
        markdown(['HTML', url])
      ].join('\n\n')
    )
  }
}
writeFileSync('docs/llms.txt', index.join('\n\n') + '\n')
writeFileSync('docs/sitemap.txt', urls.join('\n') + '\n')
writeFileSync(
  'docs/sitemap.xml',
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map((url) => '  <url><loc>' + url + '</loc></url>').join('\n') +
    '\n</urlset>\n'
)
