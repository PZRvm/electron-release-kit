import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import {
  CONFIG_FILES,
  TARGETS,
  defaultConfig,
  fill,
  hasCustomUpdateSource,
  loadKitConfig,
  resolveDownloadBase,
  resolveFeedUrl,
  resolveRepository,
  resolveTargets
} from '../../../src/lib/config/config.mjs'
import { json, tempDir, write } from '../../helpers.mjs'

const repository = { owner: 'octo', repo: 'app' }
const DEFAULT_IDS = ['mac-arm64', 'mac-x64', 'win-x64']

function configDir(name, value) {
  const dir = tempDir('erk-config-')
  if (name.endsWith('.json')) json(join(dir, name), value)
  else write(join(dir, name), `export default ${JSON.stringify(value)}`)
  return dir
}

test('没有配置文件时全部使用默认值', async () => {
  const dir = tempDir('erk-config-')
  assert.deepEqual(await loadKitConfig(dir), { config: defaultConfig(), file: null })
  assert.deepEqual(CONFIG_FILES, [
    'release-kit.config.mjs',
    'release-kit.config.cjs',
    'release-kit.config.json'
  ])
})

test('JSON 配置与默认值合并', async () => {
  const dir = configDir('release-kit.config.json', {
    releaseNotes: { strict: false },
    artifacts: { baseName: 'my-app' },
    sparkle: { localizedDisplayNames: { zh_CN: '示例应用' } }
  })
  const { config, file } = await loadKitConfig(dir)
  assert.equal(config.releaseNotes.strict, false)
  assert.equal(config.releaseNotes.file, defaultConfig().releaseNotes.file)
  assert.equal(config.artifacts.baseName, 'my-app')
  assert.deepEqual(config.sparkle.localizedDisplayNames, { zh_CN: '示例应用' })
  assert.ok(file.endsWith('release-kit.config.json'))
})

test('未知键、类型错误、保留键和缺失的 SHA-256 都会报错', async () => {
  const cases = [
    [{ sparkle: { headerz: 'kit' } }, /不是可识别的配置项/],
    [{ releaseNotes: { strict: 'no' } }, /应为布尔值/],
    [{ releaseInputs: { ignore: 'docs' } }, /应为数组/],
    [{ releaseNotes: { file: 'notes.md' } }, /<version>/],
    [{ sparkle: { infoPlist: { SUFeedURL: 'x' } } }, /保留键/],
    [{ sparkle: { headers: { version: '33.0.0' } } }, /sha256 必填/],
    [{ sparkle: { loadSmoke: 'maybe' } }, /loadSmoke/],
    [{ artifacts: { baseName: '@scope/app' } }, /baseName/],
    [{ artifacts: { allowVersionOverride: 'yes' } }, /应为布尔值/],
    [{ sparkle: { bridge: 'native/missing.m' } }, /sparkle\.bridge/],
    [{ sparkle: { bridge: 'package.json' } }, /sparkle\.bridge/],
    [{ targets: 'mac-arm64' }, /targets 应为数组/],
    [{ targets: ['mac-arm64', 'freebsd-x64', 'win-x64'] }, /targets 只能是/],
    [{ targets: ['mac-arm64', 'mac-arm64', 'win-x64'] }, /不能重复/],
    [{ targets: [] }, /targets 不能为空/]
  ]
  for (const [value, message] of cases) {
    const dir = configDir('release-kit.config.json', value)
    await assert.rejects(loadKitConfig(dir), message)
  }
})

// 06-B3：写 InfoPlist.strings 时不转义反斜杠，名字带 `\` 会写出引号配对被破坏、不可解析的 .strings。
// 校验把它与双引号同待遇排除。
test('localizedDisplayNames 的名字排除反斜杠', async () => {
  for (const name of ['示例\\应用', 'a\\']) {
    const dir = configDir('release-kit.config.json', {
      sparkle: { localizedDisplayNames: { zh_CN: name } }
    })
    await assert.rejects(loadKitConfig(dir), /localizedDisplayNames 配置无效/)
  }
  // 引号与换行之外的一般字符照常。
  const ok = configDir('release-kit.config.json', {
    sparkle: { localizedDisplayNames: { zh_CN: '示例应用' } }
  })
  await loadKitConfig(ok)
})

test('targets 默认是原有三项；可选目标要显式声明，解析结果按固定顺序', async () => {
  assert.deepEqual(defaultConfig().targets, ['mac-arm64', 'mac-x64', 'win-x64'])
  const dir = configDir('release-kit.config.json', { targets: ['win-x64', 'mac-arm64'] })
  const { config } = await loadKitConfig(dir)
  assert.deepEqual(resolveTargets(config), [
    { id: 'mac-arm64', platform: 'darwin', arch: 'arm64' },
    { id: 'win-x64', platform: 'win32', arch: 'x64' }
  ])
  assert.deepEqual(
    resolveTargets(defaultConfig()).map((target) => target.id),
    ['mac-arm64', 'mac-x64', 'win-x64']
  )

  // Windows arm64 与 Linux 是可选目标，声明顺序不影响解析结果。
  const extra = configDir('release-kit.config.json', {
    targets: ['linux-arm64', 'mac-arm64', 'win-arm64', 'linux-x64', 'win-x64']
  })
  const { config: full } = await loadKitConfig(extra)
  assert.deepEqual(
    resolveTargets(full),
    TARGETS.filter((target) => target.id !== 'mac-x64')
  )
})

test('只发 macOS、只发 Windows、只发 Linux 或任意组合都可以，唯一的硬约束是不能为空', async () => {
  // 六个目标的全部 63 种非空组合都要能通过校验：只发一个平台（甚至一个架构）也是合法的发布。
  const ids = TARGETS.map((target) => target.id)
  let combinations = 0
  for (let mask = 1; mask < 1 << ids.length; mask++) {
    const picked = ids.filter((_, index) => mask & (1 << index))
    // 故意倒着写：解析结果仍按 TARGETS 的固定顺序给出。
    const dir = configDir('release-kit.config.json', { targets: [...picked].reverse() })
    const { config } = await loadKitConfig(dir)
    assert.deepEqual(
      resolveTargets(config).map((target) => target.id),
      picked
    )
    combinations++
  }
  assert.equal(combinations, 63)
  // 不写 targets 仍然是原有的三个目标。
  assert.deepEqual((await loadKitConfig(tempDir('erk-config-'))).config.targets, DEFAULT_IDS)
})

test('sparkle.bridge 指向项目自己的桥源码，路径相对于应用目录', async () => {
  const dir = configDir('release-kit.config.json', {
    sparkle: { bridge: './native/sparkle/bridge.m' }
  })
  write(join(dir, 'native/sparkle/bridge.m'), '// bridge\n')
  const { config } = await loadKitConfig(dir)
  assert.equal(config.sparkle.bridge, './native/sparkle/bridge.m')
})

test('ERK_KIT_CONFIG 指定另一份配置文件，用于本地试用构建', async (t) => {
  const previous = process.env.ERK_KIT_CONFIG
  t.after(() => {
    if (previous === undefined) delete process.env.ERK_KIT_CONFIG
    else process.env.ERK_KIT_CONFIG = previous
  })
  const dir = configDir('release-kit.config.json', { releaseNotes: { strict: true } })
  const trial = join(tempDir('erk-config-'), 'trial.json')
  json(trial, { artifacts: { allowVersionOverride: true }, sparkle: { allowInsecureFeed: true } })

  process.env.ERK_KIT_CONFIG = trial
  const { config, file } = await loadKitConfig(dir)
  assert.equal(file, trial)
  assert.equal(config.artifacts.allowVersionOverride, true)
  assert.equal(config.sparkle.allowInsecureFeed, true)
  assert.equal(config.releaseNotes.strict, true)

  process.env.ERK_KIT_CONFIG = join(dir, 'nowhere.json')
  await assert.rejects(loadKitConfig(dir), /ERK_KIT_CONFIG/)
  delete process.env.ERK_KIT_CONFIG
  assert.equal((await loadKitConfig(dir)).file, join(dir, 'release-kit.config.json'))
})

test('mjs 与 cjs 配置都能加载', async () => {
  const mjs = tempDir('erk-config-')
  write(join(mjs, 'release-kit.config.mjs'), 'export default { releaseNotes: { strict: false } }\n')
  assert.equal((await loadKitConfig(mjs)).config.releaseNotes.strict, false)
  const cjs = tempDir('erk-config-')
  write(
    join(cjs, 'release-kit.config.cjs'),
    'module.exports = { releaseNotes: { strict: false } }\n'
  )
  assert.equal((await loadKitConfig(cjs)).config.releaseNotes.strict, false)
})

test('resolveRepository：publish 优先，其次 package.json，最后 GITHUB_REPOSITORY', () => {
  const publish = { provider: 'github', owner: 'a', repo: 'b' }
  assert.equal(resolveRepository({ publish, pkg: { repository: 'github:c/d' }, env: {} }).repo, 'b')
  assert.equal(
    resolveRepository({ publish: [{ provider: 'github', owner: 'a', repo: 'b' }], env: {} }).repo,
    'b'
  )
  assert.equal(
    resolveRepository({ publish: 'github', pkg: { repository: 'github:c/d' }, env: {} }).repo,
    'd'
  )
  assert.equal(
    resolveRepository({ pkg: { repository: { url: 'git+https://github.com/c/d.git' } }, env: {} })
      .owner,
    'c'
  )
  assert.equal(resolveRepository({ env: { GITHUB_REPOSITORY: 'e/f' } }).source, 'GITHUB_REPOSITORY')
  assert.throws(() => resolveRepository({ env: {} }), /无法确定 GitHub 仓库/)
})

// 02-B4：ssh 形式的 repository 只是文本解析出 owner/repo，发布仍走 gh 与令牌，不需要 ssh 密钥。
test('resolveRepository：git+ssh:// 与 ssh:// 的 GitHub 地址被识别，非 GitHub 的 ssh 地址照旧拒绝', () => {
  assert.deepEqual(
    resolveRepository({ pkg: { repository: 'git+ssh://git@github.com/octo/app.git' }, env: {} }),
    { owner: 'octo', repo: 'app', source: 'package.json#repository' }
  )
  assert.deepEqual(
    resolveRepository({
      pkg: { repository: { url: 'ssh://git@github.com/octo/app.git' } },
      env: {}
    }),
    { owner: 'octo', repo: 'app', source: 'package.json#repository' }
  )
  // 别的 host 依旧不认：回退 GITHUB_REPOSITORY，也没有时照旧报「无法确定 GitHub 仓库」。
  assert.throws(
    () =>
      resolveRepository({
        pkg: { repository: 'ssh://git@gitlab.com/octo/app.git' },
        env: {}
      }),
    /无法确定 GitHub 仓库/
  )
})

test('resolveFeedUrl：默认指向 Latest Release，构建期可覆盖，非 HTTPS 需显式允许', () => {
  const config = defaultConfig()
  const feed = resolveFeedUrl({ arch: 'arm64', repository, config, env: {} })
  assert.equal(feed.url, 'https://github.com/octo/app/releases/latest/download/appcast-arm64.xml')
  assert.equal(feed.overridden, false)
  const overridden = resolveFeedUrl({
    arch: 'x64',
    repository,
    config,
    env: { SPARKLE_FEED_URL: 'https://example.com/<arch>.xml' }
  })
  assert.equal(overridden.url, 'https://example.com/x64.xml')
  assert.equal(overridden.overridden, true)
  const local = { SPARKLE_FEED_URL: 'http://127.0.0.1:7000/appcast-<arch>.xml' }
  assert.throws(
    () => resolveFeedUrl({ arch: 'x64', repository, config, env: local }),
    /allowInsecureFeed/
  )
  const allowed = resolveFeedUrl({
    arch: 'x64',
    repository,
    config: { ...config, sparkle: { ...config.sparkle, allowInsecureFeed: true } },
    env: local
  })
  assert.equal(allowed.insecure, true)
})

// 隐患 9：electron-builder 把 publish 的第一个 provider 写进应用（app-update.yml），应用以后就去那里查更新。
test('resolveRepository：publish 的第一个 provider 必须是 GitHub；配置里的凭证会被打进安装包，直接拒绝', () => {
  const generic = { provider: 'generic', url: 'https://mirror.example' }
  const github = { provider: 'github', owner: 'a', repo: 'b' }
  // kit 会把附件发到 a/b，应用却会去 mirror.example 查更新。
  assert.throws(
    () => resolveRepository({ publish: [generic, github], env: {} }),
    /第一个 provider（generic）写进应用.*github 放在 publish 的第一项/
  )
  assert.throws(
    () => resolveRepository({ publish: { provider: 's3', bucket: 'x' }, env: {} }),
    /第一个 provider（s3）/
  )
  // token / password 会随 provider 配置写进应用内的 app-update.yml。
  assert.throws(
    () => resolveRepository({ publish: { ...github, token: 'ghp_secret' }, env: {} }),
    /不能写 token.*随安装包分发/
  )
  assert.throws(
    () => resolveRepository({ publish: [{ ...generic, password: 'secret' }, github], env: {} }),
    /不能写 password/
  )
  // github 在第一位时照常；"github" 不带 owner / repo 时回退到 package.json 的 repository，与 electron-builder 一致。
  assert.deepEqual(resolveRepository({ publish: [github, generic], env: {} }), {
    owner: 'a',
    repo: 'b',
    source: 'publish'
  })
  assert.equal(
    resolveRepository({
      publish: { provider: 'github' },
      pkg: { repository: 'github:c/d' },
      env: {}
    }).repo,
    'd'
  )
})

// 隐患 30：SURequireSignedFeed 现在由 sparkle.signedFeed 托管（T9b 起 kit 会签发更新源并写这个键），
// 用户手设既多余又会跟 kit 写入的值打架，无论真假都拒绝。
test('sparkle.infoPlist 不能设置 SURequireSignedFeed（由 sparkle.signedFeed 托管）', async () => {
  const dir = configDir('release-kit.config.json', {
    sparkle: { infoPlist: { SURequireSignedFeed: true } }
  })
  await assert.rejects(loadKitConfig(dir), /SURequireSignedFeed.*sparkle\.signedFeed/)
  const off = configDir('release-kit.config.json', {
    sparkle: { infoPlist: { SURequireSignedFeed: false } }
  })
  await assert.rejects(loadKitConfig(off), /SURequireSignedFeed/)
})

test('兼容性开关默认关闭，只接受布尔值', async () => {
  assert.deepEqual(defaultConfig().release, {
    bodyFooter: '',
    displayName: '',
    allowDroppedTargets: false,
    allowRaisedMinimumSystemVersion: false
  })
  const dir = configDir('release-kit.config.json', { release: { allowDroppedTargets: true } })
  assert.equal((await loadKitConfig(dir)).config.release.allowDroppedTargets, true)
  const wrong = configDir('release-kit.config.json', { release: { allowDroppedTargets: 'yes' } })
  await assert.rejects(loadKitConfig(wrong), /应为布尔值/)
})

test('resolveDownloadBase：本地联调时 appcast 的附件地址跟着指向本地服务', () => {
  const config = defaultConfig()
  assert.equal(resolveDownloadBase({ config, env: {} }), undefined)
  assert.equal(
    resolveDownloadBase({ config, env: { SPARKLE_DOWNLOAD_URL: 'https://cdn.example/releases/' } }),
    'https://cdn.example/releases'
  )
  assert.throws(
    () => resolveDownloadBase({ config, env: { SPARKLE_DOWNLOAD_URL: 'http://127.0.0.1:8787' } }),
    /不是 HTTPS.*allowInsecureFeed/
  )
  assert.equal(
    resolveDownloadBase({
      config: { ...config, sparkle: { ...config.sparkle, allowInsecureFeed: true } },
      env: { SPARKLE_DOWNLOAD_URL: 'http://127.0.0.1:8787' }
    }),
    'http://127.0.0.1:8787'
  )
  assert.throws(
    () => resolveDownloadBase({ config, env: { SPARKLE_DOWNLOAD_URL: 'cdn.example' } }),
    /必须是 http\(s\) 地址/
  )
  assert.throws(
    () => resolveDownloadBase({ config, env: { SPARKLE_DOWNLOAD_URL: 'https://x/"<script>' } }),
    /必须是 http\(s\) 地址/
  )
})

test('fill 替换占位符并拒绝未知占位符', () => {
  assert.equal(fill('appcast-<arch>.xml', { arch: 'x64' }), 'appcast-x64.xml')
  assert.throws(() => fill('a-<bogus>', { arch: 'x64' }), /未知占位符/)
})

test('sparkleOnly 默认关闭，只接受布尔值', async () => {
  assert.equal(defaultConfig().sparkleOnly, false)
  const dir = configDir('release-kit.config.json', { sparkleOnly: 'yes' })
  await assert.rejects(loadKitConfig(dir), /sparkleOnly 应为布尔值/)
  json(join(dir, 'release-kit.config.json'), { sparkleOnly: true })
  assert.equal((await loadKitConfig(dir)).config.sparkleOnly, true)
})

test('hasCustomUpdateSource：更新源和下载基址都给出才算项目自带更新服务器', () => {
  const feed = 'https://update.example/appcast-<arch>.xml'
  const download = 'https://update.example/releases'
  assert.equal(hasCustomUpdateSource({}), false)
  // 只给更新源时，appcast 里的附件地址还要从仓库地址推出。
  assert.equal(hasCustomUpdateSource({ SPARKLE_FEED_URL: feed }), false)
  assert.equal(hasCustomUpdateSource({ SPARKLE_DOWNLOAD_URL: download }), false)
  assert.equal(
    hasCustomUpdateSource({ SPARKLE_FEED_URL: feed, SPARKLE_DOWNLOAD_URL: download }),
    true
  )
})

test('resolveRepository：optional 且项目自带更新服务器时，不要求 publish 是 GitHub，仓库地址也可以没有', () => {
  const generic = { provider: 'generic', url: 'https://update.example' }
  const selfHosted = {
    SPARKLE_FEED_URL: 'https://update.example/appcast-<arch>.xml',
    SPARKLE_DOWNLOAD_URL: 'https://update.example/releases'
  }
  assert.equal(resolveRepository({ publish: generic, env: selfHosted, optional: true }), null)
  // 不带 optional 的调用方（发布流程）行为不变。
  assert.throws(
    () => resolveRepository({ publish: generic, env: selfHosted }),
    /第一个 provider（generic）写进应用/
  )
  // 仓库地址给得出时照常取出：appcast 里指向 GitHub 发布页的链接用得上。
  assert.deepEqual(
    resolveRepository({
      publish: generic,
      env: { ...selfHosted, GITHUB_REPOSITORY: 'octo/app' },
      optional: true
    }),
    { owner: 'octo', repo: 'app', source: 'GITHUB_REPOSITORY' }
  )
  // 没给下载基址就不放开：附件地址得从仓库地址推出。
  assert.throws(
    () =>
      resolveRepository({
        publish: generic,
        env: { SPARKLE_FEED_URL: selfHosted.SPARKLE_FEED_URL },
        optional: true
      }),
    /第一个 provider（generic）写进应用/
  )
  // 凭证的拒绝与 kit 是否发布无关：它会被打进安装包。
  assert.throws(
    () =>
      resolveRepository({
        publish: { ...generic, password: 'secret' },
        env: selfHosted,
        optional: true
      }),
    /不能写 password/
  )
})
