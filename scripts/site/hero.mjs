// The three plates use the same isometric projection as the project's stack mark.
const top =
  'M113 182Q92 170 113 158L330 39Q350 28 370 39L587 158Q608 170 587 182L370 301Q350 312 330 301Z'
const edge =
  'M102.5 170V198Q102.5 204 113 210L330 329Q350 340 370 329L587 210Q597.5 204 597.5 198V170Q597.5 176 587 182L370 301Q350 312 330 301L113 182Q102.5 176 102.5 170Z'
const colors = [
  ['#bbfbff', '#64edd2', '#16baa6', '#adeafe', '#008d90', '#52e8ca', '#c0fff9'],
  ['#fafbff', '#cedaff', '#9aaeff', '#f5faff', '#8798ed', '#b9d6ff', '#f6ffff'],
  ['#96baff', '#5845fc', '#3523df', '#947afa', '#2e23b5', '#755bff', '#dfecff']
]
const gradient = (id, colors, diagonal = false) =>
  `<linearGradient id="${id}" x2="100%" y2="${diagonal ? '80%' : '0%'}">${colors.map((x) => `<stop offset="${x[0]}%" stop-color="${x[1]}"/>`).join('')}</linearGradient>`
function plate(i, platform) {
  const [a, b, c, d, e, f, g] = colors[i]
  const os = ['Linux', 'Windows', 'macOS'][i]
  return `<g class="layer-${i}">
    <defs>
    ${gradient(
      'top' + i,
      [
        [0, a],
        [35, b],
        [74, c],
        [100, d]
      ],
      true
    )}
    ${gradient('edge' + i, [
      [0, g],
      [1, f],
      [5, e],
      [10, b],
      [34, c],
      [46, e],
      [49, f],
      [50, g],
      [52, f],
      [55, e],
      [73, c],
      [90, e],
      [98, f],
      [100, g]
    ])}
    </defs>
    <use href="#face" transform="translate(0 36)" fill="${e}" opacity=".32" filter="url(#soft)"/>
    <path d="${edge}" fill="url(#edge${i})" stroke="${e}" stroke-width=".9"/>
    <use href="#face" fill="url(#top${i})" stroke="${g}" stroke-width="2"/>
    <use href="#face" fill="url(#shine)"/>
    <use href="#face" transform="translate(28 13.6) scale(.92)" fill="none" stroke="white" opacity=".55"/>
    <path d="M105 179Q106 183 114 187L330 306Q350 317 370 306L587 187Q594 183 595 179" fill="none" stroke="white" opacity=".48"/>
    <path d="M402 297l72-39" stroke="${e}" stroke-width="6" stroke-linecap="round"/>
    <path d="M402 296l72-39" stroke="${g}" stroke-width="2.8" stroke-linecap="round"/>
    <g transform="matrix(1 .55 0 1 165 215)" fill="${i === 2 ? 'white' : '#132e61'}" color="${i === 2 ? 'white' : '#132e61'}">${platform(os).replace('<svg ', '<svg width="17" height="17" ')}<text x="25" y="14" font-size="15" font-weight="620">${os}</text></g>
    <g clip-path="url(#facet)"><rect class="light" x="-185" y="0" width="230" height="330" fill="url(#reflection)"/></g>
  </g>`
}
function stack(platform) {
  return `<svg class="stack-art" aria-hidden="true" viewBox="0 0 700 610" fill="none">
   <defs>
    <filter id="soft" x="-50%" y="-60%" width="200%" height="220%"><feGaussianBlur stdDeviation="16"/></filter>
    <path id="face" d="${top}"/>
    <linearGradient id="shine" x2="90%" y2="55%"><stop stop-color="#fcffff" stop-opacity=".55"/><stop offset=".46" stop-color="white" stop-opacity=".1"/><stop offset=".465" stop-color="white" stop-opacity=".02"/><stop offset=".8" stop-color="white" stop-opacity=".01"/><stop offset="1" stop-color="#ddffff" stop-opacity=".45"/></linearGradient>
    <clipPath id="facet"><use href="#face"/></clipPath>
    <linearGradient id="reflection" x2="100%" y2="20%">
      <stop stop-color="white" stop-opacity="0"/><stop offset=".48" stop-color="white" stop-opacity=".25"/>
      <stop offset=".5" stop-color="white" stop-opacity=".36"/><stop offset=".51" stop-color="white" stop-opacity=".12"/><stop offset="1" stop-color="white" stop-opacity="0"/>
    </linearGradient>
    <pattern id="mesh" width="66" height="36" patternUnits="userSpaceOnUse"><path d="m0 0 66 36M66 0 0 36" stroke="#7566de" opacity=".2" stroke-width=".85"/></pattern>
    <radialGradient id="vignette"><stop offset=".5" stop-color="white"/><stop offset="1" stop-color="black"/></radialGradient>
    <mask id="fade"><rect x="-200" width="1100" height="660" fill="url(#vignette)"/></mask>
   </defs>
   <g class="blueprint"><rect mask="url(#fade)" x="-200" width="1100" height="670" fill="url(#mesh)"/>
   <g stroke="#7969ff" stroke-width="1.4" opacity=".65">
   ${['M210 66 62 147V315L215 398', 'M640 211V355L410 480', 'M777 518H707L496 403', 'M-50 486H50L175 418'].map((d) => `<path d="${d}" stroke-dasharray="5 6"/><path class="trace" d="${d}" pathLength="1" stroke="#5042ea" stroke-width="3" stroke-dasharray=".26 1" stroke-dashoffset=".26" stroke-linecap="round"/>`).join('')}
   <path d="M52 312l10 6 10-6M630 349l10 6 10-6M52 151l10-6 10 6M634 214l6-5 6 5"/>
   ${[
     [62, 315],
     [210, 66],
     [640, 355],
     [640, 211],
     [50, 486],
     [707, 518]
   ]
     .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5" fill="#f4f6ff"/>`)
     .join('')}
   </g>
   </g>
   <g class="assembly">
   <use href="#face" transform="translate(-28 274) scale(1.08)" fill="#7169c9" opacity=".18" filter="url(#soft)"/>
   <g class="lower"><g transform="translate(0 208)">${plate(0, platform)}</g></g>
   <g class="middle"><g transform="translate(0 104)">${plate(1, platform)}</g></g>
   <g class="cap">${plate(2, platform)}
    <g transform="translate(350 170) scale(1 .55)" stroke="white" stroke-width="6">
      <ellipse rx="138" ry="52"/><ellipse rx="138" ry="52" transform="rotate(60)"/><ellipse rx="138" ry="52" transform="rotate(-60)"/>
      <g fill="white" stroke="none"><circle r="14"/><circle cx="-134" cy="12" r="9"/><circle cx="73" cy="-110" r="9"/><circle cx="72" cy="111" r="9"/></g>
    </g>
   </g>
   <g class="seal" opacity="0">
      <circle cx="518" cy="408" r="73" fill="#172040" opacity=".28" filter="url(#soft)"/>
      <circle cx="518" cy="397" r="70" fill="#0e856f"/>
      <circle cx="518" cy="391" r="70" fill="url(#top0)" stroke="white" stroke-width="3"/>
      <circle cx="518" cy="391" r="60" stroke="#fff" stroke-opacity=".6" stroke-width="1.5"/>
      <path class="seal-check" pathLength="1" stroke-dasharray="1" stroke-dashoffset="0" d="M488 391l21 21 40-43" stroke="#102f42" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
   </g>
   </g></svg>`
}
export function hero({ t, platform, actions, version, intro, icon, command }) {
  const targets = [
    ['macOS', 'Sparkle + EdDSA', 'electron-sparkle'],
    ['Windows', 'NSIS', 'electron-auto-update'],
    ['Linux', 'AppImage', 'electron-cross-platform-build']
  ]
  const rows = targets
    .map(
      ([os, format, slug]) => `<a href="${slug}/">
     ${platform(os)}<strong>${os}</strong><small>${format}</small>${icon('arrow')}
     </a>`
    )
    .join('')
  return `<section class="hero"><div class="wrap">
    <div class="copy-area">
      <a class="version" href="https://www.npmjs.com/package/electron-release-kit/v/${version}"><span>v${version}</span> ${t('Available on npm', '已发布至 npm', '已發布至 npm')} ${icon('upRight')}</a>
      <h1>Electron <br><span>Release Kit</span></h1>
      <p>${intro}</p>
      ${actions}
      ${command('npm install -D electron-release-kit')}
      <a class="explore" href="#workflow">${icon('down')} ${t('See how it works', '了解发布流程', '瞭解發布流程')}</a>
    </div>
    <div class="art">${stack(platform)}</div>
    <section class="workflow" id="workflow">
      <h2>${t('Three platforms.', '三大平台，', '三大平台，')}<br><span>${t('One release.', '一次发布。', '一次發布。')}</span></h2>
      <p>${t('Choose your targets. The workflow builds them in parallel, then checks the size and SHA-256 digest of every upload before publishing a single GitHub Release.', '按需选择平台，由工作流并行构建。所有安装包先上传至草稿，逐一核对文件大小和 SHA-256 摘要，再一起发布到 GitHub Releases。', '依需求選擇平台，由工作流程平行建置。所有安裝套件先上傳至草稿，逐一核對檔案大小和 SHA-256 摘要，再一起發布至 GitHub Releases。')}</p>
      <div class="platforms">${rows}</div>
      <a class="more" href="electron-release/">${t('Explore the release workflow', '查看完整发布流程', '查看完整發布流程')} ${icon('arrow')}</a>
    </section>
  </div></section>`
}
