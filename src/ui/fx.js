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

// A heading is cut into its lines once, and the splitter cuts it again by itself only when
// its width changes. Some headings are sized by the window's height, though: squeezed shorter
// at the same width, such a heading kept the two lines it needed when it was larger. So
// whenever the page re-measures, a heading whose type has changed size while its width has not
// is cut again here, since nothing else will. One whose width has changed too is left to the
// splitter, which gets to it a moment after the window stops changing (cutting all of them
// again on every step of a drag made the drag heavy). The exception is the heading the knot
// stands beside: the knot is placed by where that heading's lines end, so it cannot wait, and
// is cut again at once whichever of the two has changed.
const BESIDE_KNOT = '.knot__head .t-display'
const cuts = []
export function recutHeadings() {
  for (const cut of cuts) {
    const sized = getComputedStyle(cut.el).fontSize !== cut.size
    const widened = cut.el.offsetWidth !== cut.width
    if (cut.placedBy ? sized || widened : sized && !widened) cut.split.split()
  }
}

export function initReveals() {
  const reveals = gsap.utils.toArray('[data-reveal]')
  if (state.reduced) {
    reveals.forEach((el) => (el.style.opacity = 1))
    return
  }

  document.querySelectorAll('[data-split]').forEach((el) => {
    // (the size and the width each heading was last cut at, whoever cut it, and whether its
    // reveal has played to the end)
    const cut = { el, split: null, size: '', width: 0, shown: false, placedBy: el.matches(BESIDE_KNOT) }
    cuts.push(cut)
    cut.split = SplitText.create(el, {
      type: 'lines',
      linesClass: 'line',
      autoSplit: true,
      onSplit(self) {
        cut.size = getComputedStyle(el).fontSize
        cut.width = el.offsetWidth
        // A heading that has been revealed stays revealed: cut again, its new lines simply stand
        // there. (Given a new reveal, the splitter carries the old one's time over; cut into more
        // lines the new one is a little longer, so it was left a hair short of its end, waiting
        // on a trigger that might never come, with every line still a layer of its own.)
        if (cut.shown) return
        return gsap.from(self.lines, {
          scaleX: 1.42,
          opacity: 0,
          duration: 1.2,
          ease: 'expo.out',
          stagger: 0.085,
          scrollTrigger: { trigger: el, start: 'top 88%', once: true },
          // the lines are layers of their own only for as long as the reveal is actually running
          // (these two run once for the whole staggered reveal; `this.targets()` is every line)
          onStart() {
            for (const line of this.targets()) line.style.willChange = 'transform, opacity'
          },
          onComplete() {
            for (const line of this.targets()) line.style.willChange = ''
            cut.shown = true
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
