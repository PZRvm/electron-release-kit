// plist 读取器的测试。它的结果用在安全核对上（归档校验、汇总时清单与 ZIP 的比对），
// 所以分两层：各平台都跑的手写期望与拒绝清单；macOS 上与 Apple 自己的 plutil 逐键对照的差分测试。
// 下面的期望值都来自对 plutil 的实测（三批边界实验），不是凭 XML 规范猜的。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { COMPOSITE, readPlistDict, sameScalar } from '../../../src/lib/macos/plist.mjs'

const mac = process.platform === 'darwin' ? test : test.skip

const document = (value) => Buffer.from(`<plist><dict><key>A</key>${value}</dict></plist>`)
const readA = (value) => readPlistDict(document(value)).get('A')

test('读出顶层字典里的标量，带类型', () => {
  const entries = readPlistDict(
    Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<!-- 元素之间的注释被忽略 -->
<dict>
\t<key>CFBundleIdentifier</key>
\t<string>com.octo.demo &amp; &lt;x&gt; 中文</string>
\t<key>LSMinimumSystemVersion</key><string>13.0</string>
\t<key>SUEnableAutomaticChecks</key><false/>
\t<key>SUShowReleaseNotes</key><true></true>
\t<key>Count</key><integer>007</integer>
\t<key>Negative</key><integer>-5</integer>
\t<key>Ratio</key><real>1.50</real>
\t<key>Large</key><real>1e3</real>
\t<key>Padded</key><string>  keep me  </string>
\t<key>Controls</key><string>a&#1;&#13;b</string>
\t<key>Newline</key><string>a&#10;b</string>
\t<key>Empty</key><string/>
\t<key>NSAppTransportSecurity</key>
\t<dict>
\t\t<key>NSAllowsLocalNetworking</key>
\t\t<true/>
\t</dict>
\t<key>CFBundleLocalizations</key>
\t<array>
\t\t<string>en</string>
\t\t<string>zh-Hans</string>
\t</array>
\t<key>Icon</key><data>AAAA</data>
</dict>
</plist>
`)
  )
  assert.deepEqual(entries.get('CFBundleIdentifier'), {
    type: 'string',
    value: 'com.octo.demo & <x> 中文'
  })
  assert.deepEqual(entries.get('LSMinimumSystemVersion'), { type: 'string', value: '13.0' })
  assert.deepEqual(entries.get('SUEnableAutomaticChecks'), { type: 'boolean', value: false })
  assert.deepEqual(entries.get('SUShowReleaseNotes'), { type: 'boolean', value: true })
  assert.deepEqual(entries.get('Count'), { type: 'integer', value: '7' })
  assert.deepEqual(entries.get('Negative'), { type: 'integer', value: '-5' })
  assert.deepEqual(entries.get('Ratio'), { type: 'real', value: 1.5 })
  assert.deepEqual(entries.get('Large'), { type: 'real', value: 1000 })
  // 首尾空白是值的一部分，不去掉。
  assert.deepEqual(entries.get('Padded'), { type: 'string', value: '  keep me  ' })
  // 解码出来的内容原样保留：控制字符与回车都留着，也不做换行规范化。
  assert.deepEqual(entries.get('Controls'), { type: 'string', value: 'a\u0001\rb' })
  assert.deepEqual(readA('<string>a\r\nb</string>'), { type: 'string', value: 'a\r\nb' })
  assert.deepEqual(readA('<string>a\u0001b</string>'), { type: 'string', value: 'a\u0001b' })
  assert.deepEqual(readA('<string>a&#0;b</string>'), { type: 'string', value: 'a\u0000b' })
  // 内容开头的一个 U+FEFF 会被 Apple 吞掉，只吞一个；键名也一样。
  assert.deepEqual(readA('<string>&#xFEFF;x</string>'), { type: 'string', value: 'x' })
  assert.deepEqual(readA('<string>&#xFEFF;&#xFEFF;x</string>'), {
    type: 'string',
    value: '\uFEFFx'
  })
  assert.deepEqual(readA('<string> &#xFEFF;x</string>'), { type: 'string', value: ' \uFEFFx' })
  assert.deepEqual(entries.get('Newline'), { type: 'string', value: 'a\nb' })
  assert.deepEqual(entries.get('Empty'), { type: 'string', value: '' })
  for (const key of ['NSAppTransportSecurity', 'CFBundleLocalizations', 'Icon']) {
    assert.equal(entries.get(key), COMPOSITE, key)
  }
  // 嵌套结构里的键读不到。
  assert.equal(entries.has('NSAllowsLocalNetworking'), false)
  // 开头的 BOM 与结尾的换行都接受。
  const bom = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from(document('<string>x</string>\n'))
  ])
  assert.equal(readPlistDict(bom).get('A').value, 'x')
})

test('与期望值比对时类型必须相同：字符串 "false" 不是布尔 false', () => {
  const string = (value) => readA(`<string>${value}</string>`)
  const bool = (value) => readA(`<${value}/>`)
  assert.equal(sameScalar(string('false'), false), false)
  assert.equal(sameScalar(string('false'), 'false'), true)
  assert.equal(sameScalar(bool('false'), false), true)
  assert.equal(sameScalar(bool('false'), 'false'), false)
  assert.equal(sameScalar(string('13'), 13), false)
  assert.equal(sameScalar(readA('<integer>13</integer>'), 13), true)
  assert.equal(sameScalar(readA('<real>13.0</real>'), 13), true)
  assert.equal(sameScalar(readA('<real>1.50</real>'), 1.5), true)
  assert.equal(sameScalar(readA('<real>1.50</real>'), '1.5'), false)
  assert.equal(sameScalar(undefined, 'x'), false)
  assert.equal(sameScalar(COMPOSITE, 'x'), false)
})

test('Apple 拒绝的写法这里一律拒绝；三种 Apple 接受但含糊的写法这里更严', () => {
  const raw = (source) => Buffer.from(source)
  const cases = [
    // 以下 Apple 也拒绝（plutil 实测）。
    ['字符串内部的注释', document('<string>x<!-- c -->y</string>')],
    ['CDATA', document('<string><![CDATA[x]]></string>')],
    ['代理区的字符引用', document('<string>a&#xD800;b</string>')],
    ['超出 Unicode 的字符引用', document('<string>a&#x110000;b</string>')],
    ['未知的实体', document('<string>a&foo;b</string>')],
    ['不是实体的 &', document('<string>a & b</string>')],
    ['整数里写小数', document('<integer>1.5</integer>')],
    ['整数两侧有空白', document('<integer> 7 </integer>')],
    ['整数超出 64 位', document('<integer>99999999999999999999</integer>')],
    ['大写的元素名', raw('<plist><dict><key>A</key><STRING>x</STRING></dict></plist>')],
    ['字典里的裸文本', raw('<plist><dict><key>A</key><string>x</string>text</dict></plist>')],
    [
      '声明了 UTF-16 编码',
      raw(
        '<?xml version="1.0" encoding="UTF-16"?><plist><dict><key>A</key><string>x</string></dict></plist>'
      )
    ],
    [
      'DOCTYPE 带内部子集',
      raw(
        '<?xml version="1.0"?><!DOCTYPE plist [<!ENTITY e "x">]><plist><dict><key>A</key><string>&e;</string></dict></plist>'
      )
    ],
    ['嵌套结构不配对', document('<array><dict></array>')],
    ['嵌套结构没有结束', document('<array><string>x</string>')],
    [
      '非法的 UTF-8',
      Buffer.concat([document('<string>a'), Buffer.from([0xff]), Buffer.from('b</string>')])
    ],
    // 以下 Apple 接受，但读法含糊：这里宁可拒绝，也不去猜系统读到的是哪一个。
    [
      '重复的键（Apple 取最后一个）',
      raw(
        '<plist><dict><key>A</key><string>x</string><key>A</key><string>y</string></dict></plist>'
      )
    ],
    ['顶层不是字典', raw('<plist><array><string>x</string></array></plist>')],
    ['没有 plist 外层', raw('<dict><key>A</key><string>x</string></dict>')],
    ['结束标记之后还有文本', raw('<plist><dict><key>A</key><string>x</string></dict></plist>extra')]
  ]
  for (const [name, source] of cases) {
    assert.throws(() => readPlistDict(source), undefined, name)
  }
})

// ---------------------------------------------------------------------------
// 与 Apple 自己的解析器对照（只能在 macOS 上跑）。期望值不是算出来的，是 plutil 读出来的。
// ---------------------------------------------------------------------------

/**
 * plutil 读出的一个键：类型取自 xml1 输出的元素名（值的元素夹在 <plist> 与 </plist> 之间），
 * 值取自 raw 输出——原样给出，只在末尾多一个换行。对照必须看 raw：控制字符在别的输出形式里是看不见的。
 */
function plutilEntry(bytes, key) {
  const run = (format) =>
    execFileSync('/usr/bin/plutil', ['-extract', key, format, '-o', '-', '-'], {
      input: bytes,
      encoding: 'utf8'
    })
  const xml = run('xml1')
  const opening = '<plist version="1.0">\n'
  const element = xml.slice(xml.indexOf(opening) + opening.length, xml.lastIndexOf('\n</plist>'))
  return { tag: /^<(\w+)/.exec(element)[1], raw: run('raw').slice(0, -1) }
}

/** 读取器读出的一个键，必须与 plutil 读出的同一个键一致（值与类型）。 */
function assertSameAsPlutil(bytes, entries, key, context) {
  const { tag, raw } = plutilEntry(bytes, key)
  const entry = entries.get(key)
  const label = `${context}：${key}（plutil 读出 <${tag}> ${JSON.stringify(raw)}）`
  if (tag === 'string') {
    assert.equal(entry?.type, 'string', label)
    assert.equal(entry.value, raw, label)
  } else if (tag === 'integer') {
    assert.equal(entry?.type, 'integer', label)
    assert.equal(entry.value, raw, label)
  } else if (tag === 'real') {
    assert.equal(entry?.type, 'real', label)
    // plutil 把浮点数印成六位小数，按数值比较。
    assert.equal(entry.value, Number(raw), label)
  } else if (tag === 'true' || tag === 'false') {
    assert.equal(entry?.type, 'boolean', label)
    assert.equal(entry.value, tag === 'true', label)
  } else {
    assert.equal(entry, COMPOSITE, label)
  }
}

/** 确定性随机数（mulberry32）：失败时用同一个种子可以原样重跑。 */
function prng(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// 都是合法 XML 的片段：原始的控制字符、回车、裸 & 不在其中（Apple 对它们的处理另有手写用例）。
const PIECES = [
  'a',
  'Z',
  '0',
  ' ',
  '  ',
  '\t',
  '\n',
  '\t\n ',
  '中文',
  'é',
  '😀',
  '日本語',
  '&amp;',
  '&lt;',
  '&gt;',
  '&quot;',
  '&apos;',
  '&#65;',
  '&#x42;',
  '&#065;',
  '&#x1F600;',
  '&#x10FFFF;',
  '&#xFFFE;',
  '&#xFEFF;',
  '&#1;',
  '&#13;',
  '&#11;',
  '&amp;amp;',
  '&lt;key&gt;',
  '1.5',
  'false',
  '007',
  'K_1',
  ']]>',
  "'",
  '"',
  '\\'
]

/** 随机生成一份 plist，返回文本与顶层键。结构、空白、注释、各类取值都随机。 */
function generateDocument(random) {
  const pick = (list) => list[Math.floor(random() * list.length)]
  const lines = []
  if (random() < 0.7) lines.push('<?xml version="1.0" encoding="UTF-8"?>')
  if (random() < 0.5) {
    lines.push(
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    )
  }
  lines.push('<plist version="1.0">', '<dict>')
  const space = () => pick(['\n', '\n  ', '\n\t\t', ' '])
  const digits = (length) =>
    Array.from({ length }, () => String(Math.floor(random() * 10))).join('')
  const keys = []
  const count = 6 + Math.floor(random() * 5)
  for (let index = 0; index < count; index++) {
    if (random() < 0.3) lines.push('\n<!-- 元素之间的注释 -->')
    const key = `K_${index}`
    keys.push(key)
    const head = `${space()}<key>${key}</key>${space()}`
    const kind = pick([
      'string',
      'string',
      'string',
      'integer',
      'real',
      'boolean',
      'dict',
      'array',
      'data',
      'date'
    ])
    if (kind === 'string') {
      const text = Array.from({ length: Math.floor(random() * 9) }, () => pick(PIECES)).join('')
      lines.push(`${head}<string>${text}</string>`)
    } else if (kind === 'integer') {
      // 不产生 -0 与超出 64 位的值（Apple 拒绝它们）；前导零是允许的。
      let text = ''
      do {
        text = digits(1 + Math.floor(random() * 19))
      } while (BigInt(text) > 9223372036854775807n)
      if (random() < 0.3) text = `0${text}`
      const negative = BigInt(text) !== 0n && random() < 0.3
      lines.push(`${head}<integer>${negative ? '-' : ''}${text}</integer>`)
    } else if (kind === 'real') {
      // plutil 的 raw 输出把浮点数印成六位小数，极小或位数过多的值印不精确，没法当参照；
      // 所以只生成结果不超过六位小数、有效数字不超过 15 位的值（正指数只会减少小数位）。
      const exponent = random() < 0.3 ? `e+${1 + Math.floor(random() * 3)}` : ''
      const mantissa = `${digits(1 + Math.floor(random() * 9))}${
        random() < 0.7 ? `.${digits(Math.floor(random() * 7))}` : ''
      }`
      lines.push(`${head}<real>${random() < 0.3 ? '-' : ''}${mantissa}${exponent}</real>`)
    } else if (kind === 'boolean') {
      lines.push(`${head}<${pick(['true', 'false'])}/>`)
    } else if (kind === 'dict') {
      lines.push(`${head}<dict>\n\t<key>inner</key>\n\t<string>x&amp;y</string>\n</dict>`)
    } else if (kind === 'array') {
      lines.push(`${head}<array><string>a</string><integer>1</integer><dict/><array/></array>`)
    } else if (kind === 'data') {
      lines.push(`${head}<data>AAAA</data>`)
    } else {
      lines.push(`${head}<date>2026-12-07T00:00:00Z</date>`)
    }
  }
  lines.push('</dict>', '</plist>', '')
  return { text: lines.join(''), keys }
}

mac('随机生成的 plist：每个顶层键读出来的值与类型都与 plutil 相同', () => {
  const seed = Number(process.env.ERK_PLIST_SEED || 20261207)
  const random = prng(seed)
  let compared = 0
  for (let round = 0; round < 40; round++) {
    const { text, keys } = generateDocument(random)
    const bytes = Buffer.from(text)
    const entries = readPlistDict(bytes)
    for (const key of keys) {
      assertSameAsPlutil(bytes, entries, key, `种子 ${seed} 第 ${round} 份\n${text}`)
      compared++
    }
  }
  assert.ok(compared > 200, `只对照了 ${compared} 个键`)
})

mac(
  'kit 用 PlistBuddy 写进 Info.plist 的值，这里读出来的与 plutil 读出来的一致，也与写进去的一致',
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'erk-plistbuddy-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'Info.plist')
    writeFileSync(
      file,
      '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n</dict>\n</plist>\n'
    )
    // 与 kit（src/lib/build/mac-app.mjs 的 escapePlist）相同的写法：值加引号，反斜杠与引号前面再加一个反斜杠。
    const quote = (value) => `"${String(value).replace(/[\\"]/g, (character) => `\\${character}`)}"`
    const values = [
      ['S1', 'string', 'com.octo.demo'],
      ['S2', 'string', 'Demo App & <x> "q" \\b 中文'],
      ['S3', 'string', '  padded  '],
      ['S4', 'string', 'https://github.com/octo/app/releases/latest/download/appcast-arm64.xml'],
      ['S5', 'string', '1.5'],
      ['B1', 'bool', true],
      ['B2', 'bool', false],
      ['N1', 'integer', 13],
      ['N2', 'integer', -7],
      ['N3', 'integer', '9223372036854775807'],
      ['R1', 'real', 1.5],
      ['R2', 'real', 1000]
    ]
    for (const [key, type, value] of values) {
      const argument = type === 'string' ? quote(value) : String(value)
      execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${key} ${type} ${argument}`, file], {
        stdio: ['ignore', 'pipe', 'pipe']
      })
    }
    const bytes = readFileSync(file)
    const entries = readPlistDict(bytes)
    for (const [key] of values) assertSameAsPlutil(bytes, entries, key, 'PlistBuddy 写入')
    // 写进去的值原样读回来：类型也对，写成字符串的 "1.5" 仍是字符串。
    assert.deepEqual(Object.fromEntries([...entries].map(([key, entry]) => [key, entry.value])), {
      S1: 'com.octo.demo',
      S2: 'Demo App & <x> "q" \\b 中文',
      S3: '  padded  ',
      S4: 'https://github.com/octo/app/releases/latest/download/appcast-arm64.xml',
      S5: '1.5',
      B1: true,
      B2: false,
      N1: '13',
      N2: '-7',
      N3: '9223372036854775807',
      R1: 1.5,
      R2: 1000
    })
    assert.equal(entries.get('S5').type, 'string')
    assert.equal(entries.get('R1').type, 'real')
  }
)
