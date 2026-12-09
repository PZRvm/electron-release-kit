// 只读的 XML plist 读取器：取出顶层字典里的各个键及其类型，只使用 Node 内置模块。
// 用来读应用包里的 Info.plist：macOS 收尾与 Linux 上的汇总用的是同一份读取结果。
//
// 规则照着 Apple 自己的解析器（plutil）的行为定，每一条都在 test/suites/macos/invariants-plist.test.mjs 里用 plutil 对照过：
//   - 元素之间的注释被忽略；字符串内部的注释、CDATA、DOCTYPE 的内部子集都被拒绝
//   - 实体引用照常解码；解码出来的内容原样保留：控制字符、回车都留着，也不做换行规范化；
//     只有内容开头的一个 U+FEFF 会被吞掉
//     （Apple 就是这样处理的；对照时必须看 raw 输出的转义形式，控制字符在终端里是看不见的）
//   - 整数必须在有符号 64 位范围内，数值两侧不能有空白
// 遇到不认识的结构一律报错，不猜测：读出来的值要用在安全核对上，
// 宁可让构建失败，也不能读出一个与系统所见不同的值。

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
/** XML 的空白：只有这四个字符可以出现在元素之间。 */
const isXmlWhitespace = (text) => /^[\t\n\r ]*$/.test(text)
/** plist 的元素名，区分大小写。遇到别的名字说明这不是一份 plist。 */
const ELEMENTS = new Set([
  'plist',
  'dict',
  'key',
  'string',
  'array',
  'integer',
  'real',
  'true',
  'false',
  'data',
  'date'
])
const INT64_MIN = -(2n ** 63n)
const INT64_MAX = 2n ** 63n - 1n

/** 顶层字典里值为字典、数组、data 或 date 的键。 */
export const COMPOSITE = Symbol('composite')

/** 解码一段文本：实体引用照常解码，不是实体的 &、无法表示的码点都报错；解码出来的内容原样保留。 */
function decode(raw) {
  let text = raw
  if (text.includes('&')) {
    text = text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);|&/g, (match, name) => {
      if (name === undefined) throw new Error('plist 里有不是实体的 &')
      if (name in ENTITIES) return ENTITIES[name]
      const hexadecimal = name[1] === 'x' || name[1] === 'X'
      const code = parseInt(name.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10)
      if (!(code >= 0) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        throw new Error(`plist 里有无法表示的字符引用：${match}`)
      }
      return String.fromCodePoint(code)
    })
  }
  return text
}

/**
 * 把 XML 切成标记：{ text } 是文本，{ tag, closing, selfClosing } 是元素，{ comment } 是注释。
 * XML 声明只接受不写编码或 UTF-8；DOCTYPE 只接受没有内部子集的那一行。
 */
function tokenize(source) {
  const tokens = []
  let position = 0
  // end 是结束分隔符的位置；找不到就报错，找得到就返回它之后的位置。
  const closed = (end, delimiter) => {
    if (end === -1) throw new Error(`plist 的 ${delimiter} 没有结束`)
    return end + delimiter.length
  }
  while (position < source.length) {
    const open = source.indexOf('<', position)
    if (open === -1) {
      if (source.slice(position)) tokens.push({ text: decode(source.slice(position)) })
      break
    }
    if (open > position) tokens.push({ text: decode(source.slice(position, open)) })
    if (source.startsWith('<?', open)) {
      const end = source.indexOf('?>', open)
      if (end === -1) throw new Error('plist 的 XML 声明没有结束')
      const encoding = /encoding\s*=\s*["']([^"']+)["']/.exec(source.slice(open + 2, end))?.[1]
      if (encoding && !/^utf-?8$/i.test(encoding)) {
        throw new Error(`plist 只支持 UTF-8，实际是 ${encoding}`)
      }
      position = closed(end, '?>')
      continue
    }
    if (source.startsWith('<!--', open)) {
      position = closed(source.indexOf('-->', open), '-->')
      tokens.push({ comment: true })
      continue
    }
    // Apple 的 plist 解析器不接受 CDATA，真实的 Info.plist 里不会有它。
    if (source.startsWith('<![', open))
      throw new Error('plist 里有 CDATA：Apple 的 plist 解析器不接受它')
    const end = source.indexOf('>', open)
    if (end === -1) throw new Error('plist 里有没有结束的标记')
    if (source[open + 1] === '!') {
      const declaration = source.slice(open + 2, end)
      if (!/^DOCTYPE\b/.test(declaration) || declaration.includes('[')) {
        throw new Error(`plist 里有不认识的声明：${declaration.slice(0, 40)}`)
      }
      position = end + 1
      continue
    }
    let tag = source.slice(open + 1, end)
    const selfClosing = tag.endsWith('/')
    if (selfClosing) tag = tag.slice(0, -1)
    const closing = tag.startsWith('/')
    if (closing) tag = tag.slice(1)
    const [name] = tag.trim().split(/\s+/)
    if (!ELEMENTS.has(name)) throw new Error(`plist 里有不认识的元素：${name}`)
    tokens.push({ tag: name, closing, selfClosing })
    position = end + 1
  }
  return tokens
}

/** plist 允许的整数写法，规范化成十进制文本；超出有符号 64 位范围的是 Apple 也拒绝的值。 */
function integerOf(text) {
  if (!/^[+-]?\d+$/.test(text)) throw new Error(`plist 的整数无效：${text}`)
  const value = BigInt(text)
  if (value < INT64_MIN || value > INT64_MAX) throw new Error(`plist 的整数超出 64 位范围：${text}`)
  return value.toString()
}

function realOf(text) {
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) {
    throw new Error(`plist 的浮点数无效：${text}`)
  }
  const value = Number(text)
  if (!Number.isFinite(value)) throw new Error(`plist 的浮点数无效：${text}`)
  return value
}

const describe = (token) => {
  if (token === undefined) return '（结束）'
  if (token.text !== undefined) return `文本 ${JSON.stringify(token.text)}`
  if (token.comment) return '注释'
  return `${token.closing ? '</' : '<'}${token.tag}>`
}

/**
 * 读出顶层字典里的各个键。标量的形式：
 *   { type: 'string', value }        原样，不去掉首尾空白
 *   { type: 'integer', value }       规范化后的十进制文本
 *   { type: 'real', value }          数值
 *   { type: 'boolean', value }       true / false
 * 嵌套的字典、数组以及 data、date 记为 COMPOSITE。
 */
export function readPlistDict(buffer) {
  // 非法的 UTF-8 序列报错：Apple 的解析器同样拒绝它。
  const source = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  const tokens = tokenize(source)
  let index = 0
  // 元素之间只允许 XML 空白与注释；别处出现的文本都是结构错误。
  const next = () => {
    while (
      tokens[index] &&
      (tokens[index].comment ||
        (tokens[index].text !== undefined && isXmlWhitespace(tokens[index].text)))
    ) {
      index++
    }
    return tokens[index++]
  }
  const open = (name) => {
    const token = next()
    if (token?.tag !== name || token.closing) {
      throw new Error(`plist 里应为 <${name}>，实际是 ${describe(token)}`)
    }
    return token
  }
  const close = (name) => {
    const token = next()
    if (token?.tag !== name || !token.closing) {
      throw new Error(`plist 里应为 </${name}>，实际是 ${describe(token)}`)
    }
  }
  /**
   * 标量元素的内容：开始与结束标记之间的全部文本，空白也是值的一部分。
   * 内容开头的一个 U+FEFF 会被 Apple 的解析器当作字节顺序标记吞掉，键名也一样，只吞一个；照它处理。
   */
  const content = (name, selfClosing) => {
    if (selfClosing) return ''
    let value = ''
    for (;;) {
      const token = tokens[index++]
      if (token?.text !== undefined) value += token.text
      else if (token?.tag === name && token.closing) return value.replace(/^\uFEFF/, '')
      else throw new Error(`plist 的 <${name}> 里有别的内容：${describe(token)}`)
    }
  }
  /**
   * 跳过嵌套的字典或数组，直到与它配对的结束标记。
   * 里面的键、标量与文本与核对无关；只有字典与数组需要配对，配不上就是 Apple 也会拒绝的结构。
   */
  const skipComposite = (name, selfClosing) => {
    const stack = selfClosing ? [] : [name]
    while (stack.length > 0) {
      const token = tokens[index++]
      if (token === undefined) throw new Error(`plist 的 <${name}> 没有结束`)
      if (token.text !== undefined || token.comment) continue
      if (token.tag !== 'dict' && token.tag !== 'array') continue
      if (token.closing) {
        if (stack.pop() !== token.tag) throw new Error('plist 的嵌套结构没有正确配对')
      } else if (!token.selfClosing) stack.push(token.tag)
    }
  }

  open('plist')
  open('dict')
  const entries = new Map()
  for (;;) {
    const token = next()
    if (token === undefined) throw new Error('plist 的字典没有结束')
    if (token.tag === 'dict' && token.closing) break
    if (token.tag !== 'key' || token.closing) {
      throw new Error(`plist 的字典里应为 <key>，实际是 ${describe(token)}`)
    }
    const key = content('key', token.selfClosing)
    // Apple 取最后一个值；重复的键在这里直接拒绝，不去猜哪一个才是系统读到的。
    if (entries.has(key)) throw new Error(`plist 的字典里有重复的键：${key}`)
    const value = next()
    if (value === undefined || value.closing || value.text !== undefined || value.comment) {
      throw new Error(`plist 的 ${key} 后面缺少值`)
    }
    const { tag, selfClosing } = value
    if (tag === 'string') entries.set(key, { type: 'string', value: content(tag, selfClosing) })
    else if (tag === 'integer') {
      entries.set(key, { type: 'integer', value: integerOf(content(tag, selfClosing)) })
    } else if (tag === 'real')
      entries.set(key, { type: 'real', value: realOf(content(tag, selfClosing)) })
    else if (tag === 'true' || tag === 'false') {
      if (!selfClosing) close(tag)
      entries.set(key, { type: 'boolean', value: tag === 'true' })
    } else if (tag === 'dict' || tag === 'array') {
      skipComposite(tag, selfClosing)
      entries.set(key, COMPOSITE)
    } else {
      content(tag, selfClosing)
      entries.set(key, COMPOSITE)
    }
  }
  close('plist')
  const rest = next()
  if (rest !== undefined) throw new Error(`plist 的结束标记后面还有内容：${describe(rest)}`)
  return entries
}

/** plist 里的一个值与期望值（字符串、布尔或数字）是否一致：类型要相同，数字按数值比较。 */
export function sameScalar(entry, expected) {
  if (typeof expected === 'boolean') return entry?.type === 'boolean' && entry.value === expected
  if (typeof expected === 'number') {
    return (entry?.type === 'integer' || entry?.type === 'real') && Number(entry.value) === expected
  }
  return entry?.type === 'string' && entry.value === String(expected)
}
