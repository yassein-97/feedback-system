import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const publisher = 'https://preview-fixture.example.com'

const availableFont = [
  process.env.BROWSER_TEST_FONT,
  resolve(process.env.SystemRoot ?? 'C:/Windows', 'Fonts', 'arial.ttf'),
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
].find((path) => path && existsSync(path))

const delayedImage = '<img src="/delayed-preview-image.svg" width="16" height="16" alt="">'

function reply(body, type, status = 200) {
  return new Response(body, { status, headers: { 'Content-Type': type } })
}

const widgetStyles = `
  .owl-carousel { display:none; }
  .owl-carousel.owl-loaded { display:block; }
  .owl-stage-outer { overflow:hidden; }
  .owl-stage { display:flex; gap:20px; }
  .owl-item { flex:0 0 calc((100% - (var(--visible-slides) - 1) * 20px) / var(--visible-slides)); }
  .owl-item article { padding:24px; background:#daf2e3; border-radius:14px; }
  .published-drawer { position:fixed; z-index:10; inset:0 0 0 auto; box-sizing:border-box;
    width:min(100%, 520px); overflow:auto; background:#e8f5eb; padding:16px; }
  .published-drawer[hidden] { display:none; }
  .published-drawer iframe { width:100%; min-height:420px; border:0; }
`

const owlFixture = `
  window.initializeOwl = (carousel, options) => {
    const slides = Array.from(carousel.children)
    const outer = document.createElement('div')
    const stage = document.createElement('div')
    outer.className = 'owl-stage-outer'
    stage.className = 'owl-stage'
    outer.append(stage)
    const items = slides.map((slide) => {
      const item = document.createElement('div')
      item.className = 'owl-item'
      item.append(slide)
      stage.append(item)
      return item
    })
    const navigation = document.createElement('div')
    navigation.className = 'owl-nav'
    const next = document.createElement('button')
    next.className = 'owl-next'
    next.type = 'button'
    next.textContent = 'Next testimonial'
    navigation.append(next)
    carousel.append(outer, navigation)
    carousel.classList.add('owl-loaded')
    let active = 0
    function update() {
      const breakpoint = Object.keys(options.responsive).map(Number).reverse().find((width) => innerWidth >= width)
      const { items: visible } = options.responsive[breakpoint]
      stage.style.setProperty('--visible-slides', visible)
      for (const [index, item] of items.entries()) {
        const enabled = (index + items.length - active) % items.length < visible
        item.classList.toggle('active', enabled)
        item.hidden = !enabled
      }
    }
    next.addEventListener('click', () => { active = (active + 1) % items.length; update() })
    window.addEventListener('resize', update)
    update()
  }
`

const slidingFixture = `
  document.querySelector('.side_form').addEventListener('click', (event) => {
    event.preventDefault()
    let panel = document.querySelector('.published-drawer')
    if (!panel) {
      panel = document.createElement('aside')
      panel.className = 'published-drawer'
      panel.setAttribute('role', 'dialog')
      panel.setAttribute('aria-label', 'Original booking drawer')
      const close = document.createElement('button')
      close.textContent = 'Close original drawer'
      close.addEventListener('click', () => { panel.hidden = true })
      const iframe = document.createElement('iframe')
      iframe.title = 'Sliding booking form'
      iframe.src = document.querySelector('#contact_form_1 iframe').src
      const other = document.createElement('iframe')
      other.title = 'Unapproved dynamic form'
      other.src = 'https://unapproved-forms.example.com/dynamic-booking'
      panel.append(close, iframe, other)
      document.body.append(panel)
    }
    panel.hidden = false
  })
`

export function publisherResponse(url) {
  if (url.pathname === '/delayed-preview-image.svg') {
    return reply('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16"/></svg>', 'image/svg+xml')
  }
  if (url.pathname === '/icon.css') {
    return reply('@font-face{font-family:"Fixture Icons";src:url("/icon.ttf") format("truetype")}', 'text/css')
  }
  if (url.pathname === '/icon.ttf') {
    if (!availableFont) throw new Error('Set BROWSER_TEST_FONT to an installed TrueType font for the preview browser test.')
    return reply(readFileSync(availableFont), 'font/ttf')
  }
  if (url.pathname === '/widgets.css') return reply(widgetStyles, 'text/css')
  if (url.pathname === '/js/owl.carousel.min.js') return reply(owlFixture, 'text/javascript')
  if (url.pathname === '/js/sliding-form.js') return reply(slidingFixture, 'text/javascript')
  if (url.pathname === '/js/main.js') return reply(`
    initializeOwl(document.querySelector('.testimonials-carousel'), {
      responsive: { 0: { items: 1 }, 768: { items: 2 }, 1024: { items: 3 } },
    })`, 'text/javascript')
  if (!/^\/(?:[a-z\d-]+\/?)*$/i.test(url.pathname) || ['/missing', '/unavailable'].includes(url.pathname)) {
    return reply('Page not found', 'text/plain', 404)
  }
  const title = url.pathname.replace(/^\/|\/$/g, '').split(/[/-]/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') || 'Preview Fixture'
  if (url.pathname === '/publisher-widgets') return reply(`<!doctype html><html lang="en"><head>
    <title>${title}</title><meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="/widgets.css"></head><body><main>
    <a href="#" class="side_form">Open original booking form</a>
    <section class="owl-carousel testimonials-carousel" aria-label="Testimonials">
    ${[1, 2, 3, 4].map((number) => `<article data-review-id="testimonial-${number}">Testimonial ${number}</article>`).join('')}
    </section><div id="contact_form_1">
    <iframe src="https://customer.moovs.app/fixture-booking/iframe" title="Inline booking form" loading="lazy"></iframe>
    </div>${delayedImage}</main><script src="/js/owl.carousel.min.js"></script><script src="/js/sliding-form.js"></script>
    <script src="/js/main.js"></script></body></html>`, 'text/html')
  const embeddedForms = url.pathname === '/form-review' ? `
    <a href="#" class="side_form">Book from the side</a>
    <div id="contact_form_1" style="width:min(100%, 640px)">
      <iframe src="https://customer.moovs.app/fixture-booking/iframe" title="Booking form" loading="lazy"
        style="display:block; width:100%; min-height:480px; border:0" allow="camera; microphone" allowfullscreen></iframe>
    </div>
    <iframe src="https://unapproved-forms.example.com/booking" title="Unapproved form"></iframe>
    <iframe src="http://customer.moovs.app/fixture-booking/iframe" title="Insecure form"></iframe>
    ${delayedImage}
    <script>document.body.dataset.publisherScriptRan = 'true'</script>` : ''
  return reply(`<!doctype html><html lang="en"><head><title>${title}</title>
    <meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/icon.css">
    <style>.fixture-icon {font-family: "Fixture Icons"; font-size: 32px}</style></head>
    <body><main><h1>${title}</h1><button data-review-id="review-target">Review target</button>
    <i class="fixture-icon" aria-label="Sample icon">A</i>${embeddedForms}</main></body></html>`, 'text/html')
}

const nativeFetch = globalThis.fetch
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  return url.origin === publisher ? Promise.resolve(publisherResponse(url)) : nativeFetch(input, init)
}
