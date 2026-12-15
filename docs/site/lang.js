// Keep the original ?lang= links working without redirecting crawlers by browser locale.
const links = [...document.querySelectorAll('header a[hreflang]')]
const requested = new URLSearchParams(location.search).get('lang')
const destination = links.find((link) => link.hreflang === requested)
if (destination) location.replace(destination.href + location.hash)

const gif = document.getElementById('gif')
const button = document.querySelector('figure button')
function setHidden(hidden) {
  gif.hidden = hidden
  button.textContent = hidden ? button.dataset.show : button.dataset.hide
  button.setAttribute('aria-expanded', String(!hidden))
}
setHidden(matchMedia('(prefers-reduced-motion: reduce)').matches)
button.hidden = false
button.onclick = () => setHidden(!gif.hidden)
