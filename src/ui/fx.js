// Small shared effects: the live "present" stamps and the reveal language.
// The site has one signature move, the stretch: things arrive drawn-out along the x axis
// (as if decelerating out of speed) and settle to their true proportions.
import { gsap, ScrollTrigger } from '../core/scroll.js'
import { SplitText } from 'gsap/SplitText'
import { state } from '../core/state.js'
import { parts, hms, stamp, HOME_TZ } from '../core/clock.js'

gsap.registerPlugin(SplitText)

// Every "Present" on the page is the actual present.
export function initLive() {
  const nodes = [...document.querySelectorAll('[data-live]')].map((el) => ({ el, kind: el.dataset.live, last: '' }))
  const year = document.querySelector('[data-year]')
  const update = () => {
    const d = new Date()
    for (const n of nodes) {
      let v
      if (n.kind === 'clock-home') v = hms(parts(d, HOME_TZ))
      else if (n.kind === 'clock-you') v = hms(parts(d))
      else v = stamp(d)
      if (v !== n.last) {
        n.el.textContent = v
        n.last = v
      }
    }
    if (year) year.textContent = d.getFullYear()
  }
  update()
  // align to the next whole second, then tick on it
  const kick = () => {
    update()
    timer = setTimeout(kick, 1000 - (Date.now() % 1000) + 4)
  }
  let timer = setTimeout(kick, 1000 - (Date.now() % 1000) + 4)
  return () => clearTimeout(timer)
}

export function initReveals() {
  const reveals = gsap.utils.toArray('[data-reveal]')
  if (state.reduced) {
    reveals.forEach((el) => (el.style.opacity = 1))
    return
  }

  document.querySelectorAll('[data-split]').forEach((el) => {
    SplitText.create(el, {
      type: 'lines',
      linesClass: 'line',
      autoSplit: true,
      onSplit(self) {
        return gsap.from(self.lines, {
          scaleX: 1.42,
          opacity: 0,
          duration: 1.2,
          ease: 'expo.out',
          stagger: 0.085,
          scrollTrigger: { trigger: el, start: 'top 88%', once: true },
          // each line is its own layer only for as long as it is actually moving
          // (with a stagger these run once per line, and `this` is that line's tween)
          onStart() {
            for (const line of this.targets()) line.style.willChange = 'transform, opacity'
          },
          onComplete() {
            for (const line of this.targets()) line.style.willChange = ''
          },
        })
      },
    })
  })

  reveals.forEach((el) => {
    gsap.fromTo(
      el,
      { opacity: 0, scaleX: 1.1, transformOrigin: '0 50%' },
      {
        opacity: 1,
        scaleX: 1,
        duration: 1.05,
        ease: 'expo.out',
        clearProps: 'transform',
        scrollTrigger: { trigger: el, start: 'top 92%', once: true },
      },
    )
  })
}

export function refreshTriggers() {
  ScrollTrigger.refresh()
}

// Count a number towards a target with a little inertia (used by the meters).
export function ticker(el, format) {
  let shown = null
  return (value) => {
    const v = format(value)
    if (v !== shown) {
      el.textContent = v
      shown = v
    }
  }
}
