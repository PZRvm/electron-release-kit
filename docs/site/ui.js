const one = (selector) => document.querySelector(selector)
const languages = one('.languages')
const menu = one('.hamburger')
const mobile = one('.nav-mobile')
const lang = document.documentElement.lang
const t = (...values) => values[['en', 'zh-CN', 'zh-TW'].indexOf(lang)]
function toggleMenu(open) {
  menu.setAttribute('aria-expanded', String(open))
  mobile.hidden = !open
}
menu.onclick = () => toggleMenu(mobile.hidden)
document.addEventListener('click', (e) => {
  if (!languages.contains(e.target)) languages.open = false
  if (!menu.contains(e.target)) toggleMenu(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  if (languages.open) languages.querySelector('summary').focus()
  if (!mobile.hidden) menu.focus()
  languages.open = false
  toggleMenu(false)
})
const localeLinks = [...document.querySelectorAll('a[hreflang]')]
const requested = new URLSearchParams(location.search).get('lang')
const dest = localeLinks.find((a) => a.hreflang === requested)
if (dest && requested !== lang) location.replace(dest.href + location.hash)
const anchors = [...document.querySelectorAll('.quickstart .toc a, .reference .toc-outline a')]
function targetFor(a) {
  return document.getElementById(decodeURIComponent(a.hash.slice(1)))
}
function highlight() {
  const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2
  const current = atEnd
    ? anchors.at(-1)
    : anchors.findLast((a) => {
        const el = targetFor(a)
        return el && el.getBoundingClientRect().top <= 155
      })
  const active = current || anchors[0]
  for (const a of anchors) {
    if (a === active) a.setAttribute('aria-current', 'step')
    else a.removeAttribute('aria-current')
  }
  const open = one('.home .faq details[open]')
  for (const a of localeLinks)
    a.hash = anchors.length ? current?.hash || '' : open?.id || location.hash
}
highlight()
if (anchors.length) window.addEventListener('scroll', highlight, { passive: true })
const tocMobile = one('.toc-mobile')
if (tocMobile && matchMedia('(max-width: 800px)').matches) tocMobile.open = false
if (tocMobile) {
  for (const a of tocMobile.querySelectorAll('a')) {
    a.addEventListener('click', () => {
      if (matchMedia('(max-width: 800px)').matches) tocMobile.open = false
    })
  }
}
languages.addEventListener('toggle', highlight)
function reveal() {
  const el = document.getElementById(location.hash.slice(1))
  if (el?.tagName === 'DETAILS') el.open = true
}
reveal()
window.addEventListener('hashchange', reveal)
for (const btn of document.querySelectorAll('.copy')) {
  const code = btn.closest('.command,.snippet').querySelector('code')
  const label = btn.getAttribute('aria-label')
  let timer
  btn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code.textContent)
      btn.dataset.status = t('Copied', '已复制', '已複製')
    } catch {
      const range = new Range()
      range.selectNodeContents(code)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      btn.dataset.status = t('Selected · Copy manually', '已选中，请手动复制', '已選取，請手動複製')
    }
    btn.setAttribute('aria-label', btn.dataset.status)
    clearTimeout(timer)
    timer = setTimeout(() => {
      delete btn.dataset.status
      btn.setAttribute('aria-label', label)
    }, 2000)
  }
}
