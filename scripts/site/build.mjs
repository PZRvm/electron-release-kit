// Run node scripts/site/build.mjs from the repository root after editing topics.json.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { format, resolveConfig } from 'prettier'

const { name, version, homepage } = JSON.parse(readFileSync('package.json', 'utf8'))
const topics = JSON.parse(readFileSync(new URL('./topics.json', import.meta.url), 'utf8'))
const config = await resolveConfig('docs/index.html')
const site = homepage
const repo = 'https://github.com/PZRvm/electron-release-kit'
const demo = repo + '-demo'
// 页面里 JSON-LD 的日期取生成时最近一次提交的日期：内容更新后重跑生成器，日期跟着走。
const UPDATED = execFileSync('git', ['log', '-1', '--format=%cs']).toString().trim()
const AUTHOR = { '@type': 'Person', name: 'Zerui Pang', url: 'https://github.com/PZRvm' }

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
  `# Electron Release Kit (${name})`,
  '> Release automation for electron-builder apps using GitHub Actions. Sparkle on macOS, NSIS on Windows and AppImage on Linux.',
  `- [Source](${repo})\n- [npm](https://www.npmjs.com/package/${name})\n- [Demo](${demo}/releases)`
]

const escape = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

const unescape = (s) =>
  s
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&')

const cleanText = (s) =>
  unescape(
    s
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )

const link = ([label, url]) => `<a href="${url}">${escape(label)}</a>`
const markdown = ([label, url]) => `[${label}](${url})`

const renderTableHtml = ({ heading, headers, rows }) =>
  `<h2>${escape(heading)}</h2><div class="table-wrap"><table><thead><tr>${headers.map((h) => `<th>${escape(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`

const renderTableMarkdown = ({ heading, headers, rows }) => {
  const escCell = (c) => c.replaceAll('|', '\\|')
  const headerLine = `| ${headers.map(escCell).join(' | ')} |`
  const sepLine = `| ${headers.map(() => '---').join(' | ')} |`
  const bodyLines = rows.map((row) => `| ${row.map(escCell).join(' | ')} |`)
  return [`## ${heading}`, [headerLine, sepLine, ...bodyLines].join('\n')]
}

const renderChecklistHtml = ({ heading, items }) =>
  `<h2>${escape(heading)}</h2><ul class="checklist">${items.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>`

const renderChecklistMarkdown = ({ heading, items }) => [
  `## ${heading}`,
  items.map((item) => `- ${item}`).join('\n')
]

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

const extractHomepageFaq = (html) => {
  const faqSection = html.match(/<section id="faq">([\s\S]*?)<\/section>/)?.[1]
  if (!faqSection) throw Error('Missing #faq section')
  const articles = [...faqSection.matchAll(/<article[^>]*>([\s\S]*?)<\/article>/g)]
  return articles.map(([, block]) => {
    const q = cleanText(block.match(/<h3>([\s\S]*?)<\/h3>/)?.[1] || '')
    const a = cleanText(block.match(/<p>([\s\S]*?)<\/p>/)?.[1] || '')
    if (!q || !a) throw Error('Invalid FAQ article structure')
    return { q, a }
  })
}

async function write(filepath, body) {
  writeFileSync(filepath, await format(body, { ...config, filepath }))
}

for (const {
  lang,
  dir,
  docs,
  name: localeName,
  heading,
  source,
  related,
  example,
  run,
  home
} of locales) {
  const base = site + dir
  const root = 'docs/' + dir
  const assets = dir ? '../../site/' : '../site/'
  urls.push(base)
  const lists = topics.map((t) => [t[lang].title, t.slug + '/'])
  const catalog = `<section id="guides"><h2>${heading}</h2><ul>${lists.map((item) => '<li>' + link(item) + '</li>').join('')}</ul></section>`
  const filename = root + 'index.html'
  const html = readFileSync(filename, 'utf8')
  const description = cleanText(
    html.match(/<meta\s+name="description"\s+content="([\s\S]*?)"/)?.[1] || ''
  )
  const homeFaq = extractHomepageFaq(html)
  const homeSchema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'SoftwareSourceCode',
        '@id': `${site}#kit`,
        name: 'Electron Release Kit',
        alternateName: name,
        url: base,
        inLanguage: lang,
        softwareVersion: version,
        dateModified: UPDATED,
        author: AUTHOR,
        description,
        codeRepository: repo,
        license: `${repo}/blob/main/LICENSE`,
        programmingLanguage: 'JavaScript',
        sameAs: [`https://www.npmjs.com/package/${name}`],
        image: `${site}site/share-${lang}.png`
      },
      faqSchema(base, lang, homeFaq)
    ]
  }
  const updated = html
    .replace(/<section id="guides">[\s\S]*?<\/section>\s*/, '')
    .replace('<section id="faq">', catalog + '<section id="faq">')
    .replace(
      /<script type="application\/ld\+json">[\s\S]*?<\/script>/,
      `<script type="application/ld+json">${JSON.stringify(homeSchema).replaceAll('<', '\\u003c')}</script>`
    )
  if (!updated.includes(catalog)) throw Error('Missing FAQ in ' + filename)
  await write(filename, updated)
  index.push(
    '## ' + localeName,
    `- [${home}](${base})\n` +
      lists.map(([title, path]) => '- ' + markdown([title, base + path + 'guide.md'])).join('\n')
  )
  for (const topic of topics) {
    const { slug, syntax, code, doc, next } = topic
    const { title, seoTitle, summary, overview, table, step, instructions, checklist, questions } =
      topic[lang]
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
    if (slug === 'electron-release')
      refs.push(['v1.0.1 · release.yml', demo + '/blob/v1.0.1/.github/workflows/release.yml'])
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
      '@graph': [
        {
          '@type': 'TechArticle',
          '@id': `${url}#article`,
          headline: title,
          description: summary,
          inLanguage: lang,
          url,
          image,
          datePublished: UPDATED,
          dateModified: UPDATED,
          author: AUTHOR,
          publisher: {
            '@type': 'Organization',
            name: 'Electron Release Kit',
            url: site
          },
          about: {
            '@type': 'SoftwareSourceCode',
            '@id': `${site}#kit`,
            name: 'Electron Release Kit',
            alternateName: name,
            codeRepository: repo,
            sameAs: [`https://www.npmjs.com/package/${name}`]
          },
          citation: refs.map(([, href]) => href)
        },
        faqSchema(url, lang, questions),
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: home, item: base },
            { '@type': 'ListItem', position: 2, name: heading, item: `${base}#guides` },
            { '@type': 'ListItem', position: 3, name: title, item: url }
          ]
        }
      ]
    }
    const pageTitle = escape(seoTitle || title) + ' | ' + name
    mkdirSync(root + path, { recursive: true })
    await write(
      root + path + 'index.html',
      `<!doctype html>
  <html lang="${lang}"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${pageTitle}</title><meta name="description" content="${escape(summary)}">
  <link rel="canonical" href="${url}">
  ${[...locales, { lang: 'x-default', dir: '' }].map((l) => `<link rel="alternate" hreflang="${l.lang}" href="${site + l.dir + path}">`).join('')}
  <link rel="alternate" type="text/markdown" href="${url}guide.md">
  <meta property="og:type" content="article"><meta property="og:title" content="${pageTitle}">
  <meta property="og:description" content="${escape(summary)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${image}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="${assets}stack.svg"><link rel="stylesheet" href="${assets}style.css">
  <script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>
  </head><body><header><a class="brand" href="../"><img src="${assets}stack.svg" width="45" height="42" alt="">Electron Release Kit</a>
  <nav>${locales.map((l) => `<a hreflang="${l.lang}" lang="${l.lang}" href="${site + l.dir + path}" ${lang === l.lang ? 'aria-current="page"' : ''}>${l.name}</a>`).join('')}<a class="git" href="${repo}">GitHub ↗</a></nav></header>
  <main class="guide"><a href="../#guides">← ${heading}</a>
  <h1>${escape(title)}</h1><p>${escape(summary)}</p><p>${escape(overview)}</p>
  ${renderTableHtml(table)}
  <h2>${escape(step)}</h2><p>${escape(instructions)}</p>
  <pre><code class="language-${syntax}">${escape(code)}</code></pre>
  ${renderChecklistHtml(checklist)}
  ${questions.map(({ q, a }) => `<h2>${escape(q)}</h2><p>${escape(a)}</p>`).join('')}
  <ul class="refs">${refs.map((ref) => '<li>' + link(ref) + '</li>').join('')}</ul>
  <h2>${related}</h2>${link(relatedLink)}</main>
  <footer><strong>Electron Release Kit · MIT</strong><nav><a href="guide.md">Markdown</a><a href="../#start">${home}</a></nav></footer>
  </body></html>`
    )
    await write(
      root + path + 'guide.md',
      [
        '# ' + title,
        summary,
        overview,
        ...renderTableMarkdown(table),
        '## ' + step,
        instructions,
        '```' + syntax + '\n' + code + '\n```',
        ...renderChecklistMarkdown(checklist),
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
writeFileSync('docs/robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${site}sitemap.xml\n`)
