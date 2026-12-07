// 停发架构与提高最低系统版本的过渡（T8b）：带进来、没带进来、摘要不一致、计划记录。
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  carriedExpectationOf,
  carriedItemOf,
  carryoverForValidation,
  prepareCarryover
} from '../src/lib/release/carryover.mjs'
import { parseReleasePlan, writeReleasePlan } from '../src/lib/release/release-plan.mjs'
import { renderAppcast, validateAppcast } from '../src/lib/update/appcast.mjs'
import { makeKeys, signEd25519, tempDir, write } from './helpers.mjs'

const repository = { owner: 'octo', repo: 'app' }
const NAME = 'demo-app'
const DATE = 'Fri, 04 Dec 2026 00:00:00 GMT'
const keys = makeKeys()

// 造一个上一版（单条目规范 appcast + ZIP + exe + 更新清单）。
function previousFixture(version) {
  const zip = randomBytes(2048)
  const exe = randomBytes(1024)
  const notes = '# 上一版说明\n'
  const names = {
    zip: `${NAME}-${version}-mac-arm64.zip`,
    exe: `${NAME}-${version}-win-x64-setup.exe`,
    appcast: 'appcast-arm64.xml',
    latest: 'latest.yml'
  }
  const appcast = renderAppcast({
    baseName: NAME,
    productName: 'Demo App',
    version,
    arch: 'arm64',
    length: zip.length,
    signature: signEd25519(keys.privateKey, zip),
    date: DATE,
    repository,
    minimumSystemVersion: '13.0'
  })
  const latest = [
    'version: ' + version,
    'path: ' + names.exe,
    'releaseNotes: 上一版说明',
    'files:',
    '  - url: ' + names.exe,
    '    sha512: ' + createHash('sha512').update(exe).digest('base64'),
    '    size: ' + exe.length,
    '    path: ' + names.exe
  ].join('\n')
  return { version, zip, exe, notes, names, appcast, latest }
}

const PREVIOUS = '1.0.0'
const plan = {
  baseName: NAME,
  productName: 'Demo App',
  version: '2.0.0',
  repository
}
const compatibility = {
  previous: PREVIOUS,
  dropped: ['mac-arm64'],
  raised: [],
  previousRelease: {
    tag_name: 'v1.0.0',
    assets: [
      { name: 'appcast-arm64.xml', size: 1234 },
      { name: `${NAME}-1.0.0-mac-arm64.zip`, size: 2048 },
      { name: `${NAME}-1.0.0-win-x64-setup.exe`, size: 1024 },
      { name: 'latest.yml', size: 100 }
    ]
  }
}

function fakeApi() {
  return {
    asset(path) {
      if (path.endsWith('appcast-arm64.xml')) return fixture.appcast
      if (path.endsWith('latest.yml')) return fixture.latest
      throw new Error('伪 api 没有这个文本附件：' + path)
    }
  }
}

function fakeRun() {
  return (command, args) => {
    const pattern = args[args.indexOf('--pattern') + 1]
    const dir = args[args.indexOf('--dir') + 1]
    writeFileSync(join(dir, pattern), pattern.endsWith('.zip') ? fixture.zip : fixture.exe)
    return { status: 0, stderr: '' }
  }
}

const fixture = previousFixture(PREVIOUS)

test('带进来：mac 架构停发放行后，上一版 appcast 与更新 ZIP 原样进暂存目录，公钥验签通过', async () => {
  process.env.SPARKLE_PUBLIC_ED_KEY = keys.publicKey
  const staging = tempDir('erk-carry-')
  const result = await prepareCarryover({
    api: fakeApi(),
    repository,
    compatibility,
    targets: [{ id: 'linux-x64', platform: 'linux', arch: 'x64' }],
    plan,
    output: staging,
    staging,
    run: fakeRun()
  })
  assert.equal(result.carried.length, 2)
  assert.deepEqual(
    result.carried.map((entry) => entry.name),
    ['appcast-arm64.xml', `${NAME}-1.0.0-mac-arm64.zip`]
  )
  const stagedAppcast = readFileSync(join(staging, 'appcast-arm64.xml'), 'utf8')
  assert.equal(stagedAppcast, fixture.appcast)
  assert.equal(readFileSync(join(staging, `${NAME}-1.0.0-mac-arm64.zip`)).equals(fixture.zip), true)
  assert.equal(result.carried[0].from, PREVIOUS)
  assert.ok(/^[0-9a-f]{64}$/.test(result.carried[0].sha256))
})

test('摘要不一致：带进来的更新 ZIP 与上一版附件大小不符时拒绝', async () => {
  const broken = {
    ...compatibility,
    previousRelease: {
      ...compatibility.previousRelease,
      assets: [
        { name: 'appcast-arm64.xml', size: 1234 },
        { name: `${NAME}-1.0.0-mac-arm64.zip`, size: 999999 }
      ]
    }
  }
  const staging = tempDir('erk-carry2-')
  await assert.rejects(
    prepareCarryover({
      api: fakeApi(),
      repository,
      compatibility: broken,
      targets: [{ id: 'linux-x64', platform: 'linux', arch: 'x64' }],
      plan,
      output: staging,
      staging,
      run: fakeRun()
    }),
    /大小不符/
  )
})

test('摘要不一致：带进来的安装包与上一版清单里的 SHA-512 不符时拒绝', async () => {
  const staging = tempDir('erk-carry3-')
  const tampered = previousFixture(PREVIOUS)
  tampered.exe = randomBytes(900)
  const api = {
    asset(path) {
      if (path.endsWith('latest.yml')) return fixture.latest
      throw new Error('伪 api 没有这个文本附件：' + path)
    }
  }
  await assert.rejects(
    prepareCarryover({
      api,
      repository,
      compatibility: {
        previous: PREVIOUS,
        dropped: ['win-x64'],
        raised: [],
        previousRelease: {
          tag_name: 'v1.0.0',
          assets: [
            { name: `${NAME}-1.0.0-win-x64-setup.exe`, size: tampered.exe.length },
            { name: 'latest.yml', size: 100 }
          ]
        }
      },
      targets: [{ id: 'linux-x64', platform: 'linux', arch: 'x64' }],
      plan,
      output: staging,
      staging,
      run: () => {
        writeFileSync(join(staging, `${NAME}-1.0.0-win-x64-setup.exe`), tampered.exe)
        return { status: 0, stderr: '' }
      }
    }),
    /SHA-512 不符/
  )
})

test('上一版条目原样进 appcast；校验用的最小信息（条目与名单）不需要下载', async () => {
  const item = carriedItemOf(fixture.appcast)
  assert.ok(item.startsWith('    <item>'))
  assert.ok(item.includes(`<title>${PREVIOUS}</title>`))
  const expectation = carriedExpectationOf(fixture.appcast, { baseName: NAME, arch: 'arm64' })
  assert.equal(expectation.version, PREVIOUS)
  assert.equal(expectation.minimumSystemVersion, '13.0')
  // 最小校验信息：mac 停发 → appcast + zip 名单；提高 → 上一版条目（走伪 api 拿文本）。
  const carried = await carryoverForValidation({
    api: fakeApi(),
    repository,
    compatibility,
    plan
  })
  assert.deepEqual(carried.items, {})
  assert.deepEqual(
    carried.carried.map((entry) => entry.name),
    ['appcast-arm64.xml', `${NAME}-1.0.0-mac-arm64.zip`]
  )
  const raised = await carryoverForValidation({
    api: fakeApi(),
    repository,
    compatibility: {
      previous: PREVIOUS,
      dropped: [],
      raised: [{ target: 'mac-arm64', from: '13.0', to: '14.0' }],
      previousRelease: compatibility.previousRelease
    },
    plan
  })
  assert.equal(raised.items.arm64, item)
})

test('带进来的条目进 appcast 后仍通过 validateAppcast（逐字重建 + 验签）', async () => {
  process.env.SPARKLE_PUBLIC_ED_KEY = keys.publicKey
  const dir = tempDir('erk-carry4-')
  // 这次发布（2.0.0）的 appcast + ZIP。
  const zip = randomBytes(1024)
  write(join(dir, 'demo-app-2.0.0-mac-arm64.zip'), zip)
  write(
    join(dir, 'appcast-arm64.xml'),
    renderAppcast({
      baseName: NAME,
      productName: 'Demo App',
      version: '2.0.0',
      arch: 'arm64',
      length: zip.length,
      signature: signEd25519(keys.privateKey, zip),
      date: DATE,
      repository,
      minimumSystemVersion: '14.0'
    })
  )
  // 汇总时插入上一版条目（update-assets 的做法）。
  const item = carriedItemOf(fixture.appcast)
  const path = join(dir, 'appcast-arm64.xml')
  writeFileSync(
    path,
    readFileSync(path, 'utf8').replace('\n  </channel>', `\n${item}\n  </channel>`)
  )
  validateAppcast(dir, {
    baseName: NAME,
    productName: 'Demo App',
    version: '2.0.0',
    arch: 'arm64',
    repository,
    minimumSystemVersion: '14.0',
    date: DATE,
    carriedItem: item
  })
  // 条目被改动时拒绝。
  writeFileSync(path, readFileSync(path, 'utf8').replace(PREVIOUS, '9.9.9'))
  assert.throws(
    () =>
      validateAppcast(dir, {
        baseName: NAME,
        productName: 'Demo App',
        version: '2.0.0',
        arch: 'arm64',
        repository,
        minimumSystemVersion: '14.0',
        date: DATE,
        carriedItem: item
      }),
    /appcast 格式、版本或 URL 不符/
  )
})

test('发布计划记录带进来的旧产物；格式不对时拒绝', async () => {
  const directory = tempDir('erk-carry5-')
  write(join(directory, 'demo-app-2.0.0-mac-arm64.zip'), fixture.zip)
  const carried = [
    {
      name: `${NAME}-1.0.0-mac-arm64.zip`,
      from: PREVIOUS,
      size: fixture.zip.length,
      sha256: 'a'.repeat(64)
    }
  ]
  const file = join(directory, 'plan.json')
  const record = {
    kitVersion: '1.4.0',
    repository,
    version: '2.0.0',
    baseName: NAME,
    productName: 'Demo App',
    commit: 'a'.repeat(40),
    body: 'body',
    targets: ['mac-arm64'],
    files: [`${NAME}-2.0.0-mac-arm64.zip`]
  }
  const planFile = await writeReleasePlan(file, { ...record, carried, directory })
  assert.equal(planFile.carried.length, 1)
  assert.equal(parseReleasePlan(readFileSync(file, 'utf8')).carried[0].from, PREVIOUS)
  const bad = {
    ...record,
    carried: [{ name: '../escape', from: PREVIOUS, size: 1, sha256: 'a'.repeat(64) }],
    directory
  }
  await assert.rejects(writeReleasePlan(join(directory, 'bad.json'), bad), /过渡记录无效/)
})
