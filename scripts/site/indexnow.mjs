// Run after Pages deployment. Only --submit sends a notification.
import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
const { homepage } = JSON.parse(read('package.json'))
const key = '898f82bd0e68061f7ecb3588ca27c022'
const keyLocation = homepage + key + '.txt'
const pages = new Set(read('docs/sitemap.txt').trim().split(/\r?\n/))

export async function indexNow(args, request = fetch) {
  const { values, positionals } = parseArgs({
    args,
    options: { check: { type: 'boolean' }, submit: { type: 'boolean' } },
    allowPositionals: true
  })
  if (values.check && values.submit) throw Error('Choose either --check or --submit.')
  if (!positionals.length)
    throw Error('Specify changed page paths, e.g. ./ zh-CN/electron-auto-update/')
  const urlList = [
    ...new Set(
      positionals.map((path) => {
        const url = new URL(path, homepage).href
        if (!url.startsWith(homepage) || !pages.has(url)) throw Error('Not a site page: ' + path)
        return url
      })
    )
  ]
  const payload = { host: new URL(homepage).host, key, keyLocation, urlList }
  if (!values.submit && !values.check) return { mode: 'preview', ...payload }

  async function live(url) {
    const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
    if (response.status !== 200) throw Error(url + ' returned HTTP ' + response.status)
    return response.text()
  }
  if ((await live(keyLocation)).trim() !== key) throw Error('IndexNow key mismatch: ' + keyLocation)
  for (const url of urlList) {
    const local = read('docs/' + url.slice(homepage.length) + 'index.html')
    const html = await live(url)
    if (html.replaceAll('\r\n', '\n') !== local.replaceAll('\r\n', '\n')) {
      throw Error('Live page differs from local build: ' + url)
    }
  }
  if (values.check) return { mode: 'checked', urlList }

  const response = await request('https://api.indexnow.org/indexnow', {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  })
  const { status } = response
  if (![200, 202].includes(status)) throw Error('IndexNow returned HTTP ' + status)
  return { status, result: status === 202 ? 'Key verification pending' : 'Received', urlList }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    console.log(JSON.stringify(await indexNow(process.argv.slice(2)), null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
