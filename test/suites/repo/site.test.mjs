import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => readFileSync(path, 'utf8')
const { homepage, name, version } = JSON.parse(read('package.json'))
const topics = JSON.parse(read('scripts/site/topics.json'))
const homeFolders = ['', 'zh-CN/', 'zh-TW/']
const topicFolders = homeFolders.flatMap((base) => topics.map(({ slug }) => base + slug + '/'))
const folders = [...homeFolders, ...topicFolders]

function readJsonLd(html, label) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
  assert.ok(match, label + ' missing JSON-LD')
  return JSON.parse(match[1])
}

// 与 scripts/site/build.mjs 的 escape 同款：HTML 里的问题原文带实体转义。
const escapeHtml = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

test('官网两份站点地图与 robots.txt 覆盖所有语言和专题，网址无重复', () => {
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

test('官网静态页面的包名、规范地址和结构化数据与 npm 元数据一致', () => {
  for (const folder of folders) {
    const rawHtml = read('docs/' + folder + 'index.html')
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
    const faq = ld['@graph'].find((node) => node['@type'] === 'FAQPage')
    assert.ok(faq, folder + ' missing FAQPage')

    if (homeFolders.includes(folder)) {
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
    } else {
      assert.ok(title.length <= 75, `${folder} title too long (${title.length}): ${title}`)
      assert.ok(html.includes('<table>'), folder + ' missing comparison table')
      const article = ld['@graph'].find((node) => node['@type'] === 'TechArticle')
      assert.ok(article, folder + ' missing TechArticle')
      assert.equal(article.url, expectedUrl, folder + ' TechArticle.url')
      assert.ok(article.dateModified, folder + ' TechArticle.dateModified')
      assert.ok(faq.mainEntity.length >= 4, folder + ' FAQPage.mainEntity')
      const md = read('docs/' + folder + 'guide.md')
      assert.ok(md.includes('| ---'), folder + 'guide.md missing Markdown table')
    }
  }
})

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
