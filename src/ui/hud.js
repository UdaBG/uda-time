// The instruments. The dock is his CV drawn as an editing timeline: a ruler in years,
// clips for each role (some overlap — three things are running at once right now), and a
// playhead that the scroll position drives. Grab the playhead and you scrub through the site.
import { state, bus, clamp, lerp } from '../core/state.js'
import { scrollTo, lenis } from '../core/scroll.js'
import { anchorY } from '../core/anchor.js'
import { timeAnchors, clips, chapters, GOTO, ORIGIN_T, FUTURE_SPAN } from '../story.js'
import { fractionalYear, yearMonth, ymd, parts } from '../core/clock.js'

// chapters that scroll as ordinary pages (the rest are pinned scenes, where nothing passes
// under the top bar)
const FLOWING = new Set(['cut', 'onfix', 'ifs', 'builds', 'stack', 'next'])

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}

export function initHud() {
  const dock = document.querySelector('[data-dock]')
  const track = document.querySelector('[data-dock-track]')
  const when = document.querySelector('[data-dock-when]')
  const where = document.querySelector('[data-dock-where]')
  const readBeta = document.querySelector('[data-read="beta"]')
  const readRate = document.querySelector('[data-read="rate"]')
  if (!dock || !track) return { update() {}, measure() {}, goto() {} }

  const now = fractionalYear()
  const T0 = ORIGIN_T - 0.18
  const T1 = now + FUTURE_SPAN
  const frac = (t) => (t - T0) / (T1 - T0)

  // ---------- build ----------
  const tl = el('div', 'tl')
  tl.setAttribute('role', 'group')
  tl.setAttribute('aria-label', 'Career timeline. Activate a clip to jump to that chapter.')
  const ruler = el('div', 'tl__ruler')
  ruler.setAttribute('aria-hidden', 'true')
  const firstYear = Math.ceil(T0)
  for (let m = Math.ceil(T0 * 12); m <= Math.floor(T1 * 12); m++) {
    const t = m / 12
    const isYear = m % 12 === 0
    const tick = el('i', 'tl__tick' + (isYear ? ' is-year' : ''))
    tick.style.left = `${frac(t) * 100}%`
    ruler.append(tick)
    if (isYear && t >= firstYear) {
      // (the century is its own element, so a phone-width ruler can leave it out)
      const y = String(Math.round(t))
      const lab = el('span', 'tl__year')
      lab.append(el('span', 'tl__century', y.slice(0, 2)), y.slice(2))
      lab.style.left = `${frac(t) * 100}%`
      ruler.append(lab)
    }
  }
  const lanes = el('div', 'tl__lanes')
  const laneEls = [0, 1, 2].map(() => {
    const l = el('div', 'tl__lane')
    lanes.append(l)
    return l
  })
  const clipEls = []
  for (const c of clips(now)) {
    const b = el('button', 'clip')
    b.type = 'button'
    if (c.kind === 'hatch') b.classList.add('clip--hatch')
    if (c.kind === 'future') b.classList.add('clip--hatch', 'clip--future')
    if (c.kind === 'ghost') b.classList.add('clip--ghost')
    if (c.open) b.classList.add('clip--open')
    b.style.left = `${frac(c.from) * 100}%`
    b.style.width = `${(frac(c.to) - frac(c.from)) * 100}%`
    // a date known only to the year is drawn as an edge that takes the whole year to arrive
    if (c.softIn || c.softOut) {
      b.classList.add('clip--soft')
      const span = c.to - c.from
      b.style.setProperty('--soft-in', `${((c.softIn || 0) / span) * 100}%`)
      b.style.setProperty('--soft-out', `${((c.softOut || 0) / span) * 100}%`)
      if (c.softIn) b.classList.add('clip--soft-in')
      if (c.softOut) b.classList.add('clip--soft-out')
    }
    b.append(el('span', '', c.label))
    b.setAttribute('aria-label', `${c.label}${c.when ? `, ${c.when}` : ''}. Jump to this chapter.`)
    b.dataset.goto = c.goto
    b.dataset.cursorLabel = c.kind === 'future' ? 'Go forward' : 'Jump'
    laneEls[c.lane].append(b)
    clipEls.push({ b, c })
  }
  const nowLine = el('i', 'tl__now')
  nowLine.style.left = `${frac(now) * 100}%`
  nowLine.setAttribute('aria-hidden', 'true')
  const head = el('i', 'tl__head')
  head.setAttribute('aria-hidden', 'true')
  tl.append(ruler, lanes, nowLine, head)
  track.append(tl)
  // The plain list underneath stays for a screen reader's list of links, but it is clipped
  // away, so it must not be a row of invisible Tab stops: the clips are the keyboard's path.
  document.querySelectorAll('.dock__list a').forEach((a) => (a.tabIndex = -1))

  // ---------- measure ----------
  let anchors = []
  let forward = []
  let sections = []
  let W = 1

  function measure() {
    W = track.clientWidth || 1
    anchors = timeAnchors(now)
      .map(([at, t]) => ({ y: anchorY(at), t }))
      .filter((a) => a.y !== null)
      .sort((a, b) => a.y - b.y)
    // the part of the page where time runs forwards (everything after the rewind)
    const startY = anchorY(GOTO.origin)
    forward = [{ y: startY ?? 0, t: ORIGIN_T }, ...anchors.filter((a) => a.y > (startY ?? 0) && a.t > ORIGIN_T)]
    // (last first: the rewind begins underneath the hero's final screen, and where two
    // sections overlap it is the later one that has taken over)
    sections = [...document.querySelectorAll('[data-chapter]')]
      .map((s) => {
        const r = s.getBoundingClientRect()
        return { id: s.dataset.chapter, top: r.top + scrollY, bottom: r.bottom + scrollY }
      })
      .reverse()
  }

  function timeAt(y) {
    if (!anchors.length) return now
    if (y <= anchors[0].y) return anchors[0].t
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i]
      const b = anchors[i + 1]
      if (y <= b.y) return lerp(a.t, b.t, clamp((y - a.y) / Math.max(1, b.y - a.y)))
    }
    return anchors[anchors.length - 1].t
  }

  function yAt(t) {
    if (!forward.length) return 0
    if (t <= forward[0].t) return forward[0].y
    for (let i = 0; i < forward.length - 1; i++) {
      const a = forward[i]
      const b = forward[i + 1]
      if (b.t > a.t && t <= b.t) return lerp(a.y, b.y, (t - a.t) / (b.t - a.t))
    }
    return forward[forward.length - 1].y
  }

  // `focus`: the jump was made from the keyboard, so the focus goes where the page goes
  // (the next Tab then continues in that chapter, not back in the dock)
  function goto(id, opts, focus = false) {
    const at = GOTO[id]
    if (!at) return
    const y = anchorY(at)
    if (y === null) return
    scrollTo(y, opts)
    if (!focus) return
    const target = document.querySelector(at[0])
    const section = target?.closest('section') || target
    if (!section) return
    section.tabIndex = -1
    section.focus({ preventScroll: true })
  }

  // ---------- interaction ----------
  let dragging = false
  let moved = false
  let downX = 0
  let downY = 0
  const tFromEvent = (e) => {
    const r = track.getBoundingClientRect()
    return T0 + clamp((e.clientX - r.left) / r.width) * (T1 - T0)
  }
  track.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    dragging = true
    moved = false
    downX = e.clientX
    downY = e.clientY
    track.setPointerCapture?.(e.pointerId)
  })
  track.addEventListener('pointermove', (e) => {
    if (!dragging) return
    if (!moved && Math.abs(e.clientX - downX) < 5) return
    moved = true
    track.classList.add('is-dragging')
    const y = yAt(tFromEvent(e))
    if (lenis) lenis.scrollTo(y, { immediate: true, force: true })
    else window.scrollTo(0, y)
  })
  const end = (e) => {
    if (!dragging) return
    dragging = false
    track.classList.remove('is-dragging')
    if (track.hasPointerCapture?.(e.pointerId)) track.releasePointerCapture(e.pointerId)
    // A tap is a press released where it began. A swipe that merely started on the timeline,
    // or a touch the browser took over to scroll the page, is not a request to go anywhere.
    const tap = e.type === 'pointerup' && Math.hypot(e.clientX - downX, e.clientY - downY) < 8
    if (!moved && tap) {
      // on a clip it jumps to the chapter, elsewhere it seeks to that moment
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.clip')
      if (hit) goto(hit.dataset.goto)
      else scrollTo(yAt(tFromEvent(e)))
      bus.emit('sfx', 'tock')
    }
  }
  track.addEventListener('pointerup', end)
  track.addEventListener('pointercancel', end)
  // keyboard activation of a clip (pointer clicks are handled above)
  track.addEventListener('click', (e) => {
    if (e.detail !== 0) return
    const hit = e.target.closest?.('.clip')
    if (hit) goto(hit.dataset.goto, undefined, true)
  })

  document.querySelectorAll('[data-goto]').forEach((a) => {
    if (a.closest('.tl')) return
    a.addEventListener('click', (e) => {
      e.preventDefault()
      goto(a.dataset.goto, undefined, e.detail === 0)
    })
  })

  // ---------- per frame ----------
  let lastWhen = ''
  let lastWhere = ''
  let lastBeta = ''
  let lastRate = ''
  let rate = 0
  let lastChapter = ''
  let lastPaper = false
  let lastAmount = 0
  const root = document.documentElement
  const scrim = document.querySelector('.scrim')
  let lastMonthMark = null

  function update() {
    const y = state.scroll
    const t = timeAt(y)
    head.style.transform = `translate3d(${(frac(t) * W).toFixed(1)}px,0,0)`

    // which chapter is under the middle of the screen
    const midY = y + state.h * 0.5
    let id = state.chapter
    for (const s of sections) {
      if (midY >= s.top && midY < s.bottom) {
        id = s.id
        break
      }
    }
    if (id !== lastChapter) {
      lastChapter = id
      state.chapter = id
      dock.classList.toggle('on-paper', id === 'offclock')
      for (const { b, c } of clipEls) {
        const on = c.goto === id && c.kind !== 'ghost'
        b.classList.toggle('is-current', on)
        if (on) b.setAttribute('aria-current', 'true')
        else b.removeAttribute('aria-current')
      }
      bus.emit('chapter', id)
    }

    // What is passing under the top bar right now? An ordinary page gets a scrim in its own
    // colour, so its text fades out before it reaches the bar. The scrim dips to nothing as
    // a section boundary crosses the bar, which is where the next one's colour takes over.
    // A pinned scene needs none until it lets go and scrolls away.
    const barY = y + 36
    let amount = 0
    for (const s of sections) {
      if (barY < s.top || barY >= s.bottom) continue
      const paper = s.id === 'offclock'
      const pinned = paper ? !state.touch && state.w > 760 : !FLOWING.has(s.id)
      const edge = Math.min(clamp((barY - s.top) / 36), clamp((s.bottom - barY) / 20))
      const free = pinned ? clamp((y - (s.bottom - state.h)) / 30) : 1
      amount = edge * free
      if (amount > 0 && paper !== lastPaper) {
        lastPaper = paper
        root.classList.toggle('scrim-paper', paper)
      }
      break
    }
    if (scrim && (Math.abs(amount - lastAmount) > 0.004 || (amount !== lastAmount && (amount === 0 || amount === 1)))) {
      lastAmount = amount
      scrim.style.opacity = amount.toFixed(3)
    }

    // Dates are shown only as precisely as the record gives them: nothing before 2023, years
    // alone for the two roles it dates by year, and months from May 2025, where it has one.
    let w
    if (id === 'origin' || t < 2023) w = 'undated'
    else if (t > now + 0.004) w = `+${Math.max(1, Math.round((t - now) * 365))} days`
    else if (Math.abs(t - now) <= 0.004) w = ymd(parts(new Date()))
    else w = t < 2025 + 4 / 12 ? String(Math.floor(t)) : yearMonth(t)
    if (w !== lastWhen) {
      when.textContent = w
      lastWhen = w
    }
    const wh = chapters[id] || ''
    if (wh !== lastWhere) {
      where.textContent = wh
      lastWhere = wh
    }

    // a tick for every month the playhead crosses
    const month = Math.floor(t * 12)
    if (lastMonthMark !== null && month !== lastMonthMark && state.ready) bus.emit('sfx', month % 12 === 0 ? 'tock' : 'tick')
    lastMonthMark = month

    const b = state.beta.toFixed(2)
    if (b !== lastBeta) {
      readBeta.textContent = b
      lastBeta = b
    }
    // how fast the playhead is moving through his time. Standing still is not zero: it is
    // one second per second, like everybody else.
    const slope = (timeAt(y + 2) - timeAt(y - 2)) / 4 // years per pixel here
    const target = slope * state.vel // years per second
    // smoothed while moving through time; cut dead once the playhead stops moving through it,
    // so the readout never reports a rate that is only the smoothing running down
    rate = target === 0 ? (Math.abs(rate) < 0.25 ? 0 : rate * 0.5) : lerp(rate, target, 0.2)
    const a = Math.abs(rate)
    const sign = rate < 0 ? '−' : '+'
    let r
    if (a < 1 / 365) r = '+1.00 s/s'
    else if (a >= 1) r = `${sign}${a.toFixed(1)} yr/s`
    else if (a >= 1 / 12) r = `${sign}${(a * 12).toFixed(1)} mo/s`
    else r = `${sign}${Math.round(a * 365)} d/s`
    if (r !== lastRate && readRate) {
      readRate.textContent = r
      lastRate = r
    }
  }

  measure()
  return { update, measure, goto, timeAt, now }
}
