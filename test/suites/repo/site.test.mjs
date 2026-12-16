import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => readFileSync(path, 'utf8')
const { homepage, name, version } = JSON.parse(read('package.json'))
const topics = JSON.parse(read('scripts/site/topics.json'))
const homeFolders = ['', 'zh-CN/', 'zh-TW/']
const quickstartFolders = homeFolders.map((base) => base + 'quickstart/')
const topicFolders = homeFolders.flatMap((base) => topics.map(({ slug }) => base + slug + '/'))
const folders = [...homeFolders, ...quickstartFolders, ...topicFolders]

function readJsonLd(html, label) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)
  assert.ok(match, label + ' missing JSON-LD')
  return JSON.parse(match[1])
}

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
