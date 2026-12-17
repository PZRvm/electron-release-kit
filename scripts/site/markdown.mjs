import { existsSync, readFileSync } from 'node:fs'

const esc = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

const stripInlineSyntax = (s) =>
  s
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim()

export function slugifyBase(text) {
  return stripInlineSyntax(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/ /g, '-')
}

function makeSlugger() {
  const counts = new Map()
  return (text) => {
    const base = slugifyBase(text) || 'section'
    const n = counts.get(base) || 0
    counts.set(base, n + 1)
    return n === 0 ? base : `${base}-${n}`
  }
}

export function extractHeadingIds(markdown) {
  const clean = markdown.replace(/\r\n/g, '\n').replace(/^```[\s\S]*?^```/gm, '')
  const nextSlug = makeSlugger()
  const ids = new Set()
  for (const line of clean.split('\n')) {
    const match = line.match(/^#{2,4}\s+(.+)$/)
    if (match) ids.add(nextSlug(match[1]))
  }
  return ids
}

function resolveHash(targetSet, rawHash) {
  if (!rawHash || !targetSet) return rawHash
  const decoded = decodeURIComponent(rawHash)
  if (targetSet.has(decoded)) return decoded
  for (const id of targetSet) {
    if (id.endsWith('-' + decoded)) return id
  }
  return decoded
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells = []
  let current = ''
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|'
      i++
    } else if (trimmed[i] === '|') {
      cells.push(current.trim())
      current = ''
    } else {
      current += trimmed[i]
    }
  }
  cells.push(current.trim())
  return cells
}

function isTableSeparator(line) {
  const trimmed = line.trim()
  return /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed)
}

function isNavOrTocSkip(line) {
  return (
    line.startsWith('[简体中文](') ||
    line.startsWith('[返回 README](') ||
    line.startsWith('[Back to README](') ||
    line.startsWith('[返回首頁](')
  )
}

function isTocHeading(text) {
  return /^(目录|目錄|table of contents)$/i.test(text.trim())
}

function readImageSize(assetPath) {
  try {
    const file = new URL('../../docs/' + assetPath, import.meta.url)
    if (!existsSync(file)) return null
    const buf = readFileSync(file)
    if (buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
    }
    if (buf.length >= 10 && buf.toString('ascii', 0, 3) === 'GIF') {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
    }
  } catch {
    return null
  }
  return null
}

export function renderDocMarkdown(markdown, { docsAssets, repo, docSlug, headingMap, snippet }) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  let idx = 0

  while (idx < lines.length && !lines[idx].trim()) idx++
  let title = docSlug
  if (idx < lines.length && lines[idx].startsWith('# ')) {
    title = stripInlineSyntax(lines[idx].slice(2))
    idx++
  }

  // Strip GitHub top language/navigation links.
  while (idx < lines.length) {
    const trimmed = lines[idx].trim()
    if (!trimmed || isNavOrTocSkip(trimmed)) {
      idx++
      continue
    }
    break
  }

  function resolveHref(rawHref) {
    const docMatch = rawHref.match(
      /^(?:\.\.?\/)?(faq|configuration|how-it-works|api)\.md(?:#(.+))?$/
    )
    if (docMatch) {
      const targetDoc = docMatch[1]
      const targetHash = docMatch[2] ? resolveHash(headingMap.get(targetDoc), docMatch[2]) : ''
      return `../${targetDoc}/${targetHash ? '#' + targetHash : ''}`
    }
    const repoMatch = rawHref.match(/^(?:\.\.\/)+(sdk|src|examples|\.github)\/(.+)$/)
    if (repoMatch) {
      return `${repo}/blob/main/${repoMatch[1]}/${repoMatch[2]}`
    }
    if (rawHref.startsWith('#')) {
      return '#' + resolveHash(headingMap.get(docSlug), rawHref.slice(1))
    }
    return rawHref
  }

  function renderInline(raw) {
    const tokens = []
    const stash = (html) => {
      const key = `\u0000T${tokens.length}\u0000`
      tokens.push(html)
      return key
    }

    let text = raw.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${esc(code)}</code>`))
    text = text.replace(/<br\s*\/?>/gi, () => stash('<br>'))
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
      const resolved = resolveHref(href)
      const inner = formatTextTokens(label)
      return stash(`<a href="${esc(resolved)}">${inner}</a>`)
    })
    return formatTextTokens(text)

    function formatTextTokens(str) {
      let out = esc(str)
      out = out.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
      out = out.replace(/(^|[\s(])\*([^*\n]+?)\*(?=$|[\s.,;:!?)]|[，。；：！？])/g, '$1<em>$2</em>')
      // Restore nested tokens iteratively
      let prev
      do {
        prev = out
        out = out.replace(/\u0000T(\d+)\u0000/g, (_, i) => tokens[Number(i)])
      } while (out !== prev)
      return out
    }
  }

  const nextSlug = makeSlugger()
  const outline = []
  const sections = []
  const faqItems = []

  let currentSection = null
  let currentFaq = null

  const flushFaq = () => {
    if (currentFaq) {
      const a = currentFaq.answers
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[:：]$/, '')
      if (currentFaq.q && a) faqItems.push({ q: currentFaq.q, a })
      currentFaq = null
    }
  }

  function parseBlocks(blockLines, targetBlocks, allowSections) {
    let i = 0
    while (i < blockLines.length) {
      const line = blockLines[i]
      const trimmed = line.trim()

      if (!trimmed) {
        i++
        continue
      }

      if (trimmed === '---') {
        if (allowSections) {
          // Ignore horizontal rule separating sections
          i++
          continue
        }
        targetBlocks.push('<hr>')
        i++
        continue
      }

      // Fenced code block
      const fenceMatch = line.match(/^\s*```([\w-]*)\s*$/)
      if (fenceMatch) {
        const lang = fenceMatch[1] || 'text'
        const codeLines = []
        i++
        while (i < blockLines.length && !/^\s*```\s*$/.test(blockLines[i])) {
          codeLines.push(blockLines[i])
          i++
        }
        if (i < blockLines.length) i++
        targetBlocks.push(snippet(codeLines.join('\n'), lang))
        if (allowSections && currentFaq && codeLines.length && codeLines.length <= 8) {
          const inlineCode = codeLines
            .map((l) => l.trim())
            .filter(Boolean)
            .join(' ')
          if (inlineCode) currentFaq.answers.push(inlineCode)
        }
        continue
      }

      // Headings
      const hMatch = allowSections && line.match(/^(#{2,4})\s+(.+)$/)
      if (hMatch) {
        const level = hMatch[1].length
        const rawText = hMatch[2].trim()
        if (level === 2 && isTocHeading(rawText)) {
          i++
          while (i < blockLines.length) {
            const t = blockLines[i].trim()
            if (t === '---') {
              i++
              break
            }
            if (t.startsWith('## ')) break
            i++
          }
          continue
        }
        const id = nextSlug(rawText)
        const plain = stripInlineSyntax(rawText)
        if (level === 2) {
          flushFaq()
          outline.push({ id, text: plain })
          currentSection = {
            id,
            headingHtml: `<h2>${renderInline(rawText)}</h2>`,
            blocks: []
          }
          sections.push(currentSection)
          targetBlocks = currentSection.blocks
        } else {
          if (level === 3 && docSlug === 'faq') {
            flushFaq()
            const qMatch = plain.match(/^\d+\.\s+(.+)$/)
            if (qMatch) {
              currentFaq = { q: qMatch[1].trim(), answers: [] }
            }
          }
          targetBlocks.push(`<h${level} id="${esc(id)}">${renderInline(rawText)}</h${level}>`)
        }
        i++
        continue
      }

      // Standalone image
      const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/)
      if (imgMatch) {
        const alt = imgMatch[1]
        const rawSrc = imgMatch[2]
        const assetsIdx = rawSrc.indexOf('assets/')
        const relAsset = assetsIdx >= 0 ? rawSrc.slice(assetsIdx) : ''
        const src =
          assetsIdx >= 0 ? docsAssets + rawSrc.slice(assetsIdx + 'assets/'.length) : rawSrc
        const size = relAsset ? readImageSize(relAsset) : null
        const dims = size ? ` width="${size.width}" height="${size.height}"` : ''
        targetBlocks.push(
          `<figure class="doc-figure"><img${dims} loading="lazy" src="${esc(src)}" alt="${esc(alt)}">${alt ? `<figcaption>${esc(alt)}</figcaption>` : ''}</figure>`
        )
        i++
        continue
      }

      // Pipe table
      if (
        trimmed.startsWith('|') &&
        i + 1 < blockLines.length &&
        isTableSeparator(blockLines[i + 1])
      ) {
        const headers = splitTableRow(line)
        i += 2
        const rows = []
        while (i < blockLines.length && blockLines[i].trim().startsWith('|')) {
          rows.push(splitTableRow(blockLines[i]))
          i++
        }
        const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join('')}</tr></thead>`
        const tbody = `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join('')}</tr>`).join('')}</tbody>`
        targetBlocks.push(
          `<div class="table-wrap" tabindex="0"><table>${thead}${tbody}</table></div>`
        )
        continue
      }

      // Blockquote
      if (trimmed.startsWith('>')) {
        const innerLines = []
        while (i < blockLines.length && blockLines[i].trim().startsWith('>')) {
          innerLines.push(blockLines[i].replace(/^\s*>\s?/, ''))
          i++
        }
        const innerBlocks = []
        parseBlocks(innerLines, innerBlocks, false)
        targetBlocks.push(`<blockquote class="note">${innerBlocks.join('')}</blockquote>`)
        if (allowSections && currentFaq) {
          currentFaq.answers.push(stripInlineSyntax(innerLines.join(' ')))
        }
        continue
      }

      // Lists (- unordered or 1. ordered)
      if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
        const ordered = /^\d+\.\s+/.test(line)
        const tag = ordered ? 'ol' : 'ul'
        const items = []
        while (i < blockLines.length) {
          const cur = blockLines[i]
          const itemMatch = ordered ? cur.match(/^\d+\.\s+(.+)$/) : cur.match(/^[-*]\s+(.+)$/)
          if (!itemMatch) break
          let itemHtml = renderInline(itemMatch[1])
          if (allowSections && currentFaq) {
            currentFaq.answers.push(stripInlineSyntax(itemMatch[1]))
          }
          i++
          // Check for nested 2-space indented bullets
          const subItems = []
          while (i < blockLines.length && /^\s{2,}[-*]\s+/.test(blockLines[i])) {
            const subText = blockLines[i].replace(/^\s+[-*]\s+/, '')
            subItems.push(`<li>${renderInline(subText)}</li>`)
            if (allowSections && currentFaq) {
              currentFaq.answers.push(stripInlineSyntax(subText))
            }
            i++
          }
          if (subItems.length) {
            itemHtml += `<ul>${subItems.join('')}</ul>`
          }
          items.push(`<li>${itemHtml}</li>`)
        }
        targetBlocks.push(`<${tag}>${items.join('')}</${tag}>`)
        continue
      }

      // Paragraph
      const paraLines = []
      while (i < blockLines.length) {
        const cur = blockLines[i]
        const curTrim = cur.trim()
        if (
          !curTrim ||
          curTrim === '---' ||
          /^\s*```/.test(cur) ||
          /^#{2,4}\s+/.test(cur) ||
          curTrim.startsWith('>') ||
          /^[-*]\s+/.test(cur) ||
          /^\d+\.\s+/.test(cur) ||
          /^!\[[^\]]*\]\([^)]+\)$/.test(curTrim) ||
          (curTrim.startsWith('|') &&
            i + 1 < blockLines.length &&
            isTableSeparator(blockLines[i + 1]))
        ) {
          break
        }
        paraLines.push(curTrim)
        i++
      }
      if (paraLines.length) {
        const paraRaw = paraLines.join(' ')
        targetBlocks.push(`<p>${renderInline(paraRaw)}</p>`)
        if (allowSections && currentFaq) {
          currentFaq.answers.push(stripInlineSyntax(paraRaw))
        }
      }
    }
  }

  const rootBlocks = []
  parseBlocks(lines.slice(idx), rootBlocks, true)
  flushFaq()

  const preambleHtml = rootBlocks.length
    ? `<div class="doc-preamble">${rootBlocks.join('')}</div>`
    : ''
  const sectionsHtml = sections
    .map((sec) => `<section id="${esc(sec.id)}">${sec.headingHtml}${sec.blocks.join('')}</section>`)
    .join('')

  return {
    title,
    outline,
    bodyHtml: preambleHtml + sectionsHtml,
    faqItems
  }
}
