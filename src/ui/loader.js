// The loader is not a percentage. It is two clocks — the visitor's and mine — being read
// side by side until they agree on what "now" is. (It is also a quiet demonstration of sync.)
import { gsap } from '../core/scroll.js'
import { state } from '../core/state.js'
import { parts, hms, HOME_TZ, offsetFromHome, describeOffset, utcLabel } from '../core/clock.js'

export function runLoader(ready) {
  const root = document.querySelector('[data-loader]')
  if (!root) return Promise.resolve()
  const $ = (k) => root.querySelector(`[data-load="${k}"]`)
  const you = $('you')
  const home = $('home')
  const zone = $('you-zone')
  const delta = $('delta')
  const line = $('line')
  const bar = $('bar')

  const off = offsetFromHome()
  const desc = describeOffset(off)
  zone.textContent = `· ${utcLabel(-new Date().getTimezoneOffset())}`
  delta.textContent = `Δ ${desc.short}`

  let alive = true
  const tick = () => {
    if (!alive) return
    const d = new Date()
    you.textContent = hms(parts(d))
    home.textContent = hms(parts(d, HOME_TZ))
    setTimeout(tick, 1000 - (Date.now() % 1000) + 3)
  }
  tick()

  const seen = (() => {
    try {
      const v = sessionStorage.getItem('worldline-seen')
      sessionStorage.setItem('worldline-seen', '1')
      return v === '1'
    } catch {
      return false
    }
  })()

  const say = (text) => {
    if (state.reduced) {
      line.textContent = text
      return gsap.to({}, { duration: 0.01 })
    }
    return gsap
      .timeline()
      .to(line, { opacity: 0, scaleX: 1.25, duration: 0.28, ease: 'power2.in', transformOrigin: '0 50%' })
      .add(() => (line.textContent = text))
      .fromTo(line, { opacity: 0, scaleX: 1.4 }, { opacity: 1, scaleX: 1, duration: 0.8, ease: 'expo.out' })
  }

  return new Promise((resolve) => {
    const quick = state.reduced || seen
    const tl = gsap.timeline()
    // a first visit gets both lines; a return visit (or reduced motion) gets one and gets on with it
    tl.to(bar, { scaleX: 0.62, duration: quick ? 0.4 : 1.2, ease: 'power2.out' }, 0)
    if (!quick) tl.add(say(desc.text), 0.25)
    tl.add(() => tl.pause(), quick ? 0.4 : 1.6)
    Promise.resolve(ready)
      .catch(() => {})
      .then(() => {
        // never resume before the pause point has been reached
        const go = () => (tl.paused() ? tl.resume() : gsap.delayedCall(0.1, go))
        go()
      })
    tl.to(bar, { scaleX: 1, duration: 0.5, ease: 'power3.inOut' })
    tl.add(say(quick ? desc.text : 'Different clocks. Same second.'), '<')
    tl.to({}, { duration: quick ? 0.3 : 0.45 })
    tl.add(() => {
      alive = false
      const kids = root.querySelectorAll('.loader__title, .loader__clock, .loader__delta, .loader__line')
      const out = gsap.timeline({
        onComplete() {
          root.style.display = 'none'
          root.removeAttribute('aria-live')
          resolve() // (already resolved below unless motion is reduced)
        },
      })
      if (state.reduced) {
        out.to(root, { opacity: 0, duration: 0.2 })
        return
      }
      out.to(kids, { opacity: 0, scaleX: 1.35, transformOrigin: '0 50%', duration: 0.5, ease: 'power3.in', stagger: 0.04 }, 0)
      out.set(bar, { transformOrigin: '100% 50%' }, 0.3)
      out.to(bar, { scaleX: 0, duration: 0.65, ease: 'expo.inOut' }, 0.3)
      out.to(root, { opacity: 0, duration: 0.55, ease: 'power2.out' }, 0.55)
      // the hero starts arriving while the loader is still clearing: nobody waits for a fade
      out.add(() => {
        document.documentElement.classList.remove('is-loading')
        resolve()
      }, 0.5)
    })
  }).then(() => document.documentElement.classList.remove('is-loading'))
}
