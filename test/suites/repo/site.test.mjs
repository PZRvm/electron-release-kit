import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => readFileSync(path, 'utf8')
const { homepage, name } = JSON.parse(read('package.json'))
const topics = JSON.parse(read('scripts/site/topics.json'))
const folders = ['', 'zh-CN/', 'zh-TW/'].flatMap((base) => [
  base,
  ...topics.map(({ slug }) => base + slug + '/')
])

test('官网两份站点地图覆盖所有语言和专题，网址无重复', () => {
  const expected = folders.map((folder) => homepage + folder).sort()
  assert.equal(new Set(expected).size, expected.length)
  const xml = [...read('docs/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1])
  assert.deepEqual(xml.sort(), expected)
  assert.deepEqual(read('docs/sitemap.txt').trim().split(/\r?\n/).sort(), expected)
})

test('官网静态页面的包名和规范地址与 npm 元数据一致', () => {
  for (const folder of folders) {
    const html = read('docs/' + folder + 'index.html').replace(/\s+/g, ' ')
    const title = html.match(/<title>(.*?)<\/title>/s)?.[1]
    assert.ok(title?.includes(name), folder + 'index.html')
    assert.ok(html.includes('rel="canonical" href="' + homepage + folder + '"'), folder)
    if (html.includes('class="hero"')) {
      assert.ok(
        html.includes('href="https://www.npmjs.com/package/' + name + '">' + name + '</a>'),
        folder
      )
    }
  }
})
