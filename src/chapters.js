// Chapter behaviour: everything in the reading layer that is driven by scroll position.
// Each chapter exposes an update() that is called once per frame; they only touch the DOM
// when their own progress has actually changed.
import { state, bus, clamp, map, smooth } from './core/state.js'
import { progressOf, scrollTo, gsap } from './core/scroll.js'
import { duration, hms, parts } from './core/clock.js'
import { FORM } from './gl/threads.js'

const $ = (s, r = document) => r.querySelector(s)
const $$ = (s, r = document) => [...r.querySelectorAll(s)]
const easeIn = (t) => t * t * t
const changed = (cache, key, v, eps = 0.0005) => {
  if (Math.abs((cache[key] ?? -9) - v) < eps) return false
  cache[key] = v
  return true
}

export function initChapters({ director, stage, hud }) {
  const updates = []
  const cache = {}

  // ───────────── NOW ─────────────
  const hero = $('#now')
  const mega = $('.mega')
  const backdrop = $('.backdrop')
  const heroCopy = $('[data-hero-copy]')
  const heroNow = $('[data-hero-now]')
  const heroCap = $('[data-hero-cap]')
  const heroCue = $('[data-hero-cue]')
  const heroBits = [heroCopy, heroNow, heroCap, heroCue].filter(Boolean)
  // (without the stage he is a plain print in the page, and has to be faded out by hand)
  const heroPrint = stage ? null : $('.hero__figure')
  let introDone = false
  let introTl = null

  updates.push(() => {
    // somebody who is already scrolling does not want to watch the rest of an entrance
    if (!introDone && introTl && state.scroll > 4) introTl.timeScale(6)
    if (!introDone || !hero) return
    const p = progressOf(hero)
    if (!changed(cache, 'hero', p)) return
    const out = smooth(map(p, 0.03, 0.42, 0, 1))
    // (with reduced motion nothing is stretched: things simply fade)
    for (const b of heroBits) {
      b.style.opacity = 1 - out
      b.style.transform = out > 0 && !state.reduced ? `scaleX(${1 + out * 0.42})` : ''
      // (the sentence holds the page's h1: once it has faded it stops catching the pointer,
      // but it is never taken out of the heading list)
      if (b === heroCopy) b.style.pointerEvents = out >= 1 ? 'none' : ''
      else b.style.visibility = out >= 1 ? 'hidden' : ''
    }
    // the word is dragged out the way the figure is: stretched along the direction of travel
    const k = state.reduced ? 0 : smooth(map(p, 0.06, 0.82, 0, 1))
    mega.style.transform = k > 0 ? `translate3d(${-k * 9}vw,0,0) scaleX(${1 + k * 2.6})` : ''
    mega.style.opacity = 1 - smooth(map(p, 0.4, 0.86, 0, 1))
    backdrop.style.visibility = p >= 1 ? 'hidden' : ''
    if (heroPrint) heroPrint.style.opacity = 1 - smooth(map(p, 0.3, 0.9, 0, 1))
  })

  // the entrance, played once as the loader leaves. `onFree` is called as soon as there is
  // a name to read — the visitor gets the scroll back then, not when the last dot has landed.
  function intro({ onFree } = {}) {
    return new Promise((resolve) => {
      const lines = $$('.hero__line')
      let freed = false
      const free = () => {
        if (freed) return
        freed = true
        onFree?.()
      }
      const done = () => {
        introDone = true
        introTl = null
        stage && (stage.gain = 1)
        stage && (stage.expose = 1)
        gsap.set([mega, ...heroBits, ...lines], { clearProps: 'all' })
        delete cache.hero // re-apply the scroll-driven state on the next frame
        free()
        resolve()
      }
      if (state.reduced) return done()
      const o = { expose: 0, gain: 0 }
      if (stage) {
        stage.gain = 0
        stage.expose = 0
      }
      gsap.set(heroBits, { opacity: 0 })
      gsap.set(heroCopy, { opacity: 1 })
      gsap.set($$('.slug, .hero__sub', heroCopy), { opacity: 0 })
      gsap.set(lines, { opacity: 0, scaleX: 1.5 })
      gsap.set(mega, { opacity: 0, scaleX: 2.6, x: '-6vw' })

      const tl = (introTl = gsap.timeline({ onComplete: done }))
      tl.add(free, 0.6)
      // the light from him arrives a few thousand dots at a time
      tl.to(o, { expose: 1, duration: 2.6, ease: 'power2.out', onUpdate: () => stage && (stage.expose = o.expose) }, 0.15)
      tl.to(o, { gain: 1, duration: 2.2, ease: 'power2.out', onUpdate: () => stage && (stage.gain = o.gain) }, 0.2)
      tl.to(mega, { opacity: 1, scaleX: 1, x: 0, duration: 1.9, ease: 'expo.out' }, 0.1)
      tl.to(lines, { opacity: 1, scaleX: 1, duration: 1.2, ease: 'expo.out', stagger: 0.1 }, 0.7)
      tl.to($$('.slug, .hero__sub', heroCopy), { opacity: 1, duration: 0.9, ease: 'power2.out' }, 1.05)
      tl.to([heroNow, heroCap, heroCue].filter(Boolean), { opacity: 1, duration: 0.9, ease: 'power2.out', stagger: 0.12 }, 1.25)
    })
  }

  // ───────────── REWIND ─────────────
  const rewind = $('#rewind')
  const rwYear = $('[data-rewind-year]')
  const rwNote = $('[data-rewind-note]')
  const rwIn = $('.rewind__in')
  const NOTES = [
    [2025.36, 'Past the job titles'],
    [2024.0, 'Past the architecture diagrams'],
    [2023.0, 'Past the editing timelines'],
    [-Infinity, 'To a frame with no date on it'],
  ]
  let rwText = ''
  let rwNoteText = ''
  updates.push(() => {
    if (!rewind) return
    const p = progressOf(rewind, 'pass')
    const inside = p > 0 && p < 1
    if (!inside) {
      if (cache.rwVis !== false) {
        rwIn.style.visibility = 'hidden'
        cache.rwVis = false
      }
      return
    }
    if (cache.rwVis !== true) {
      rwIn.style.visibility = ''
      cache.rwVis = true
    }
    const q = progressOf(rewind)
    const t = hud.timeAt(state.scroll)
    // the record starts in 2023: anything before it has no date to show
    const text = t < 2023 ? '????' : String(Math.floor(t))
    if (text !== rwText) {
      rwYear.textContent = text
      rwText = text
      bus.emit('sfx', 'tock')
    }
    const note = NOTES.find(([from]) => t >= from)[1]
    if (note !== rwNoteText) {
      rwNote.textContent = note
      rwNoteText = note
    }
    // fade the whole block in and out at the ends of the scene; stretch the digits with speed
    const vis = smooth(map(q, 0.0, 0.1, 0, 1)) * (1 - smooth(map(q, 0.9, 1, 0, 1)))
    const enter = smooth(map(p, 0.18, 0.34, 0, 1))
    const a = Math.min(vis, enter)
    if (changed(cache, 'rwA', a)) rwIn.style.opacity = a
    const sx = state.reduced ? 1 : 1 + state.beta * 0.85 + (1 - a) * 0.6
    if (changed(cache, 'rwS', sx, 0.002)) rwYear.style.transform = `scaleX(${sx.toFixed(3)})`
  })

  // ───────────── UNDATED · ORIGIN ─────────────
  const origin = $('#origin')
  const print = $('[data-print]')
  const originCopy = $('[data-origin-copy]')
  const originStick = origin?.querySelector('.scene__stick')
  const lensMark = print?.querySelector('[data-lens]')
  const printImg = print?.querySelector('.print__img')
  let lens = { x: 0, y: 0, r: 0 }
  // The words beside the photograph arrive stretched and leave stretched, as everything on
  // this page does at speed. But these are scrubbed by the scroll, so a reader can stop
  // anywhere on the way, and the stretch has to fit where it stands. It used to grow from the
  // words' left edge by two fifths of their width whatever the window, which put the end of
  // every line outside it until the words were most of the way in: a few letters on a desktop,
  // a third of each line on a narrow window. Now it takes the room there is beside the words
  // and no more.
  const EDGE = 10 // px kept between the stretched words and the window's edge
  const OFF_PAPER = 20 // … and between them and the photograph
  // How much wider than they are set the words get (0.4: by two fifths) and the point they
  // stretch about (px from their block's left edge): arriving, and leaving.
  let words = { in: 0, inAbout: 0, out: 0, outAbout: 0 }
  function measureWords(printBox, paper, stick) {
    if (!originCopy) return
    const prev = originCopy.style.transform
    originCopy.style.transform = 'none'
    const box = originCopy.getBoundingClientRect()
    // (the ink, not the box: the lines are ragged, and on a wide window they stop well short of it)
    let left = Infinity
    let right = -Infinity
    const range = document.createRange()
    const walk = document.createTreeWalker(originCopy, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      range.selectNodeContents(walk.currentNode)
      for (const line of range.getClientRects()) {
        if (line.width < 1) continue
        left = Math.min(left, line.left)
        right = Math.max(right, line.right)
      }
    }
    originCopy.style.transform = prev
    words = { in: 0, inAbout: 0, out: 0, outAbout: 0 }
    if (!(right > left)) return
    const width = right - left
    const beside = printBox.left < left && printBox.bottom > box.top && printBox.top < box.bottom
    const from = Math.max(stick.left + EDGE, beside ? paper.right + OFF_PAPER : -Infinity)
    const roomL = Math.max(0, left - from)
    const roomR = Math.max(0, stick.right - EDGE - right)
    // Arriving: out to the window's edge on the right, and back towards the photograph on the
    // left (to the window's other edge, when the photograph lies above them). About their own
    // left edge, as ever, wherever the whole stretch fits on the right; otherwise about the
    // point that brings the ends of the lines to the window's edge at full stretch, and what
    // is left of it goes the other way.
    words.in = Math.min(0.4, (roomL + roomR) / width)
    words.inAbout = (words.in > 0 ? Math.max(left, right - roomR / words.in) : left) - box.left
    // Leaving: to the right only, about their left edge. By then the photograph is on its way
    // towards the reader and growing into the room on that side: stretched back into it, the
    // first letters of every line lay on the paper while they could still be read.
    words.out = Math.min(0.5, roomR / width)
    words.outAbout = left - box.left
  }
  function measureOrigin() {
    if (!print) return
    const prev = print.style.transform
    print.style.transform = 'none'
    const r = print.getBoundingClientRect()
    // (the paper is tilted on the print, so its corners stand a little outside it)
    const paper = (print.querySelector('.print__paper') || print).getBoundingClientRect()
    // The camera's lens in the photograph, as a point on screen when the scene is pinned. A
    // sizeless mark sits on the middle of the glass, so this is where the lens really is:
    // the paper's border, the caption underneath and the paper's own tilt are all in it.
    const m = lensMark ? lensMark.getBoundingClientRect() : { left: r.left + r.width * 0.5, top: r.top + r.height * 0.68 }
    print.style.transform = prev
    const stick = originStick.getBoundingClientRect()
    // everything pivots on that point: the print flies out of the tunnel's eye lens-first,
    // and later the whole scene falls into it
    print.style.transformOrigin = `${(m.left - r.left).toFixed(2)}px ${(m.top - r.top).toFixed(2)}px`
    // (the glass is a rounded square about 5% of the photograph wide: the iris starts just
    // inside it, black on black, so it grows out of the glass instead of appearing on it)
    const imgW = printImg ? printImg.offsetWidth : r.width
    lens = { x: m.left, y: m.top - stick.top, r: imgW * 0.024 }
    measureWords(r, paper, stick)
  }
  let fontsMoved = false // a face has been on its way since this scene was last measured for it
  let fontsUntil = 0 // … and it is measured in every frame until then (ms)
  // (a face can also come and go between two frames, out of a cache, with no frame to see it
  // on its way: the set of fonts says that much itself)
  const fontsStirred = () => {
    fontsMoved = true
    fontsUntil = performance.now() + 400
  }
  for (const what of ['loading', 'loadingdone', 'loadingerror']) document.fonts?.addEventListener?.(what, fontsStirred)
  let irisR = -1
  const setIris = (radius, x, y) => {
    // (open, never under 3px: the gradient's inner stop sits 2px inside the radius, and a
    // stop at or below zero is the degenerate gradient WebKit paints as a solid sheet)
    const v = radius > 0 ? Math.max(3, Math.round(radius)) : 0
    if (v === irisR && v === 0) return
    if (v > 0 !== irisR > 0) originStick.classList.toggle('is-iris', v > 0)
    irisR = v
    if (v > 0) {
      originStick.style.setProperty('--ir', `${v}px`)
      originStick.style.setProperty('--ix', `${x.toFixed(1)}px`)
      originStick.style.setProperty('--iy', `${y.toFixed(1)}px`)
    }
  }
  updates.push(() => {
    if (!origin) return
    const p = progressOf(origin)
    const near = progressOf(origin, 'pass')
    // A web font that lands after the page has opened is in the lines before the page is told
    // so: a frame before in one engine, and in the other the set of fonts says "loaded" in the
    // same breath, with nothing left to say it is over. The words' stretch is cut to the room
    // their lines leave, so while any face is on its way, and for a moment after the last has
    // landed, this scene is measured as it is drawn. (Faces that came and went while it was
    // off screen: once, when it is next on.)
    const loading = document.fonts?.status === 'loading'
    if (loading) fontsMoved = true
    if (near <= 0 || near >= 1) return
    if (loading) fontsUntil = performance.now() + 400
    // (not with motion reduced: nothing is stretched then, so there is nothing to keep right)
    if (!state.reduced && (fontsMoved || performance.now() < fontsUntil)) {
      fontsMoved = loading
      measureOrigin()
      delete cache.origin
    }
    // (both only ever grow with the scroll, so their sum moves whenever either does: the
    // print flies in while the scene is still on its way up, before `p` has left zero)
    if (!changed(cache, 'origin', p + near)) return
    // arrive: the print comes out of the eye of the tunnel, the size of a stamp, and lands
    // where it lies. The tunnel's eye is the middle of the screen, and the print pivots on
    // the lens in the photograph: so it is the lens that leaves the eye, and (later) the lens
    // that everything falls back into. The scene is still on its way up the page while this
    // happens, so the flight is worked out in screen terms.
    const arrive = smooth(map(near, 0.09, 0.44, 0, 1))
    const top = Math.max(0, origin.getBoundingClientRect().top)
    const fly = state.reduced ? 0 : 1 - arrive
    const fx = (state.w / 2 - lens.x) * fly
    const fy = (state.h / 2 - (top + lens.y)) * fly
    // (until the scene is pinned the print is outside its box for part of the way)
    const loose = p <= 0 && fly > 0
    if (cache.originLoose !== loose) {
      originStick.style.overflow = loose ? 'visible' : ''
      cache.originLoose = loose
    }
    // hold: short, and never quite still. From the moment the print has landed the camera
    // keeps creeping in on the lens, so every turn of the wheel shows on screen. (This scene
    // used to hold for half a screen of scrolling in which nothing moved at all, and it read
    // as the page having stuck.)
    const creep = map(p, 0.3, 1, 0, 1)
    // leave: fall into the lens
    const z = easeIn(map(p, 0.615, 1, 0, 1))
    const scale = (0.05 + 0.95 * arrive) * (1 + creep * 0.1) * (1 + z * 15)
    const rot = (1 - arrive) * 24 - creep * 0.8 - z * 4
    const tx = (state.w / 2 - lens.x) * z + fx
    const ty = (state.h / 2 - lens.y) * z + fy
    const into = smooth(map(p, 0.14, 0.41, 0, 1))
    const leaving = smooth(map(p, 0.59, 0.78, 0, 1))
    originCopy.style.opacity = into * (1 - leaving)
    if (state.reduced) {
      // no flying in, no falling through the lens: the print is simply there, then is not
      print.style.transform = 'rotate(-2deg)'
      print.style.opacity = clamp(arrive * 3) * (1 - smooth(map(p, 0.725, 0.945, 0, 1)))
      setIris(0)
      return
    }
    print.style.transform = `translate3d(${tx.toFixed(1)}px,${ty.toFixed(1)}px,0) rotate(${rot.toFixed(2)}deg) scale(${scale.toFixed(4)})`
    print.style.opacity = clamp(arrive * 3)
    // The way out is through the lens. Its black opens like an iris from the glass itself
    // (starting at the size the glass is drawn) and takes the screen before the print has
    // been enlarged past what the photograph can carry.
    const open = easeIn(map(p, 0.725, 0.95, 0, 1))
    setIris(open > 0 ? lens.r * scale + open * Math.hypot(state.w, state.h) : 0, lens.x + tx, lens.y + ty)
    // (in by up to two fifths, out by up to a half: see measureWords. The two stretch about
    // different points, and one hands over to the other while the words stand at their own
    // width: they are all the way in well before they start to leave.)
    const about = leaving > 0 ? words.outAbout : words.inAbout
    if (cache.wordsAbout !== about) {
      cache.wordsAbout = about
      originCopy.style.transformOrigin = `${about.toFixed(1)}px 50%`
    }
    originCopy.style.transform = `scaleX(${(1 + (1 - into) * words.in + leaving * words.out).toFixed(3)})`
  })

  // ───────────── 02 · figures talk to the stage ─────────────
  const live = { split: 0, tamper: 0 }
  const stats = { cuts: 0, tamper: 0, plugs: 0 }
  let ledgerBroken = false
  let syncPhase = 'online'
  bus.on('sync:state', (s) => {
    if (!s || s.phase === syncPhase) return
    if (s.phase === 'offline') stats.plugs++
    syncPhase = s.phase
    const target = s.phase === 'offline' ? 1 : s.phase === 'syncing' ? 0.4 : 0
    // ('auto': only the earlier split tween is replaced; the ledger's tint tween runs on the same object)
    gsap.to(live, { split: target, duration: s.phase === 'offline' ? 1.6 : 1.1, ease: s.phase === 'offline' ? 'expo.out' : 'power3.inOut', overwrite: 'auto' })
  })
  bus.on('ledger:state', (s) => {
    const broken = !!s && s.broken > 0
    if (broken && !ledgerBroken) stats.tamper++
    ledgerBroken = broken
    gsap.to(live, { tamper: broken ? 1 : 0, duration: broken ? 0.5 : 1.2, ease: 'power2.out', overwrite: 'auto' })
  })
  bus.on('blade:cut', (s) => {
    if (s && typeof s.cuts === 'number') stats.cuts = Math.max(stats.cuts, s.cuts)
  })
  const rule1 = $('#rule-1')
  updates.push(() => {
    director.live.split = live.split
    // the river is quiet until somebody pulls the plug; then the two timelines are worth seeing
    if (live.split > 0.001) {
      const o = director.out
      const river = (o.a === FORM.RIVER ? 1 - o.mix : 0) + (o.b === FORM.RIVER ? o.mix : 0)
      o.alpha += 0.06 * live.split * river
    }
    // tampering with the ledger redshifts the room, but only while you are standing in it
    if (live.tamper > 0.001 && rule1) {
      const r = rule1.getBoundingClientRect()
      const near = 1 - clamp(Math.abs(r.top + r.height / 2 - state.h / 2) / state.h)
      director.live.tint = -0.9 * live.tamper * near
    } else if (director.live.tint !== undefined) {
      delete director.live.tint
    }
  })

  // ───────────── 03 · forty thousand decouplings ─────────────
  // Progress here never un-happens: the furthest point reached is what is shown, the count
  // only goes up, and scrolling back leaves everything decoupled.
  const knot = $('#knot')
  const kDeps = $('[data-knot-deps]')
  const kFiles = $('[data-knot-files]')
  const kDone = $('[data-knot-done]')
  const kLines = $$('[data-knot-line]')
  let kDepsText = ''
  let kFilesText = ''
  let kHigh = 0
  let kLast = null
  let kSent = false
  const nf = new Intl.NumberFormat('en-US')
  if (knot) director.setLatch(['#knot', 0], ['#knot', 1])
  updates.push(() => {
    if (!knot) return
    const p = progressOf(knot)
    // Only ground the visitor has been through counts. A jump across the scene (a chapter on
    // the timeline, the End key) crosses it in a stride or two and is not progress; standing
    // inside the scene, however one got there, is.
    const step = kLast === null ? 0 : p - kLast
    kLast = p
    const walked = step > 0 ? step < 0.2 : step === 0 && p > 0 && p < 1
    if (p > kHigh && walked && performance.now() >= state.jumpUntil) {
      kHigh = p
      director.latchP = kHigh
    }
    if (!changed(cache, 'knot', kHigh)) return
    // (the untangling is over by 72% of the scene; the rest of it is the cleared frame, held)
    const u = map(kHigh, 0.14, 0.72, 0, 1)
    const deps = Math.round((40000 * u) / 10) * 10
    const files = Math.round(3000 * Math.min(1, u * 1.04))
    const dt = deps > 0 ? `~${nf.format(deps)}` : '0'
    const ft = files >= 3000 ? '3,000+' : nf.format(files)
    if (dt !== kDepsText) {
      kDeps.textContent = dt
      kDepsText = dt
    }
    if (ft !== kFilesText) {
      kFiles.textContent = ft
      kFilesText = ft
    }
    const done = smooth(map(kHigh, 0.7, 0.78, 0, 1))
    kDone.style.opacity = done
    kDone.style.transform = state.reduced ? '' : `scaleX(${(1 + (1 - done) * 0.5).toFixed(3)})`
    // as the lines spread out the sentences clear away with everything else (the counters
    // below carry the same facts); they are faded, not removed, so a screen reader keeps them
    // (without WebGL there are no lines to make room for, so they simply stay)
    const dim = stage ? 1 - smooth(map(kHigh, 0.48, 0.68, 0, 1)) : 1
    for (const l of kLines) l.style.opacity = dim
    if (!kSent && kHigh >= 0.74) {
      kSent = true
      bus.emit('knot:done')
    }
  })

  // ───────────── off the clock ─────────────
  const sheetScene = $('.sheet__scene')
  const strip = $('[data-sheet-strip]')
  const viewport = $('[data-sheet-viewport]')
  const hint = $('[data-sheet-hint]')
  const marks = $$('.mark path')
  const pinned = () => !state.touch && state.w > 760
  // (how many screens the scene is long when the strip has a long way to go: as authored)
  const sheetLen = parseFloat(sheetScene?.style.getPropertyValue('--len')) || 2.3
  let travel = 0
  let still = false
  function measureSheet() {
    if (!strip || !sheetScene) return
    const pin = pinned()
    sheetScene.classList.remove('is-free') // (measured as it is laid out when it has somewhere to go)
    travel = Math.max(0, strip.scrollWidth - viewport.clientWidth)
    delete cache.sheet // (the strip's way has been measured afresh: its place is worked out again)
    // The scene holds the page only for as long as the strip has somewhere to go. On a very
    // wide screen the five frames are nearly all in view already: held for its full length, the
    // page was scrolled for a screen and more while the strip crept a few pixels, or did not
    // move at all, which reads as a page that is stuck. So the hold is as long as the strip's
    // way, at half a pixel of film for each pixel scrolled or better, and no longer than it was
    // made; and with nowhere to go at all, the scene is not held.
    still = pin && travel < 24
    const hold = !pin ? sheetLen - 1 : still ? 0 : Math.min(sheetLen - 1, travel / (0.5 * Math.max(1, state.h)))
    sheetScene.style.setProperty('--len', (1 + hold).toFixed(3))
    // Swiped by hand it holds nothing either way, but the hint must not promise a swipe that
    // shows nothing: there the strip's way ends in a margin of bare paper, so it has somewhere
    // to go only while a frame is still out of view (and with none, the margin goes: css).
    // (Asked of the last frame itself, wherever the strip has been swiped to: the scroll sizes
    // are whole numbers, and a frame cut by half a pixel counted as in view.)
    const last = strip.lastElementChild
    const fits = pin ? still : !!last && last.getBoundingClientRect().right + viewport.scrollLeft <= viewport.getBoundingClientRect().right
    sheetScene.classList.toggle('is-free', fits)
    if (!pin || still) strip.style.transform = ''
    // Where the strip is swiped by hand it is a scroller of its own: the smooth scroll leaves
    // it alone and the keyboard can reach it. Pinned, the page drives it, and a wheel over
    // the photographs must glide like a wheel anywhere else.
    viewport.toggleAttribute('data-native-scroll', !pin)
    if (pin) viewport.removeAttribute('tabindex')
    else viewport.tabIndex = 0
    if (hint) hint.textContent = pin ? 'Keep scrolling — the strip advances' : 'Swipe the strip'
  }
  // The strip is clipped, so the browser's lazy loading sees the later frames as far away
  // until they have already slid into view. Fetch them all as the section comes near.
  if (sheetScene && strip && 'IntersectionObserver' in window) {
    const warm = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return
        warm.disconnect()
        strip.querySelectorAll('img').forEach((img) => (img.loading = 'eager'))
      },
      { rootMargin: '200% 0px' },
    )
    warm.observe(sheetScene)
  }
  marks.forEach((m) => {
    const len = m.getTotalLength()
    m.style.strokeDasharray = len
    m.style.strokeDashoffset = state.reduced ? 0 : len
    m.dataset.len = len
  })
  let marksDrawn = false
  const drawMarks = () => {
    if (marksDrawn || state.reduced) return
    marksDrawn = true
    marks.forEach((m, i) => gsap.to(m, { strokeDashoffset: 0, duration: 0.9, delay: 0.25 + i * 0.5, ease: 'power2.inOut' }))
  }
  updates.push(() => {
    if (!sheetScene) return
    const near = progressOf(sheetScene, 'pass')
    if (near > 0.3 && near < 1) drawMarks()
    if (!pinned() || still) return
    const p = progressOf(sheetScene)
    if (!changed(cache, 'sheet', p)) return
    const x = -travel * smooth(map(p, 0.04, 0.96, 0, 1))
    strip.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`
  })

  // ───────────── NEXT ─────────────
  const next = $('#next')
  const nowLabel = $('[data-now-label]')
  const receiptEl = $('[data-receipt]')
  if (nowLabel) document.body.append(nowLabel) // fixed to the viewport, like the stage it annotates
  updates.push(() => {
    if (!nowLabel || !stage) return
    const o = director.out
    const cone = (o.a === FORM.CONE ? 1 - o.mix : 0) + (o.b === FORM.CONE ? o.mix : 0)
    const a = clamp(cone) * clamp(o.alpha * 4) * (state.chapter === 'next' ? 1 : 0)
    if (changed(cache, 'nowA', a, 0.01)) nowLabel.style.opacity = a
    if (a <= 0.01) return
    const x = (0.5 + 0.5 * o.x) * state.w + 16
    const y = (0.5 - 0.5 * o.y) * state.h - 6
    nowLabel.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`
    // the receipt is paper: when it slides over the apex, the label goes under it too
    const r = receiptEl?.getBoundingClientRect()
    const covered = !!r && x > r.left - 20 && x < r.right && y > r.top - 12 && y < r.bottom
    if (changed(cache, 'nowCovered', covered ? 1 : 0, 0.5)) nowLabel.style.visibility = covered ? 'hidden' : ''
  })

  // ───────────── the receipt ─────────────
  const receipt = $('[data-receipt]')
  const R = (k) => receipt?.querySelector(`[data-r="${k}"]`)
  const rEls = receipt
    ? { visit: R('visit'), wall: R('wall'), proper: R('proper'), peak: R('peak'), dist: R('dist'), cuts: R('cuts'), tamper: R('tamper'), plugs: R('plugs'), younger: R('younger'), hash: R('hash'), prev: R('prev') }
    : null
  // Receipts are chained: each one is sealed together with the seal of the visit before it,
  // the way the journal in chapter 02 is. The chain lives in this browser and nowhere else.
  const VISITS = 'worldline:visits'
  const visit = { n: 1, prev: '' }
  try {
    const v = JSON.parse(localStorage.getItem(VISITS) || 'null')
    if (v && Number.isFinite(v.n)) {
      visit.n = v.n + 1
      visit.prev = typeof v.seal === 'string' ? v.seal : ''
    }
    localStorage.setItem(VISITS, JSON.stringify({ n: visit.n, seal: visit.prev }))
  } catch {
    /* storage is off: every visit is the first one */
  }
  const group = (hex) => `${hex.slice(0, 8)} ${hex.slice(8, 16)} ${hex.slice(16, 24)}`
  if (rEls?.visit) rEls.visit.textContent = String(visit.n)
  if (rEls?.prev) {
    // a visit only leaves a seal behind if it got as far as the receipt
    if (visit.prev) rEls.prev.textContent = group(visit.prev)
    else if (visit.n > 1) rEls.prev.textContent = 'nothing — no earlier visit got this far'
  }
  let distance = 0
  let lastScroll = scrollY
  updates.push(() => {
    distance += Math.abs(state.scroll - lastScroll)
    lastScroll = state.scroll
  })
  let sealing = false
  async function printReceipt() {
    if (!rEls) return
    const younger = Math.max(0, state.wall - state.proper)
    const rows = {
      wall: duration(state.wall, true),
      proper: duration(state.proper, true),
      peak: `${state.peakBeta.toFixed(2)} c`,
      dist: `${nf.format(Math.round(distance))} px`,
      cuts: String(stats.cuts),
      tamper: String(stats.tamper),
      plugs: String(stats.plugs),
      younger: `${younger.toFixed(younger < 10 ? 2 : 1)} s`,
    }
    for (const k in rows) if (rEls[k] && rEls[k].textContent !== rows[k]) rEls[k].textContent = rows[k]
    if (sealing || !crypto?.subtle) return
    sealing = true
    try {
      const body = `prev=${visit.prev}|visit=${visit.n}|` + Object.entries(rows).map(([k, v]) => `${k}=${v}`).join('|')
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
      const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
      rEls.hash.textContent = group(hex)
      try {
        localStorage.setItem(VISITS, JSON.stringify({ n: visit.n, seal: hex }))
      } catch {
        /* nothing to chain the next visit to, then */
      }
    } catch {
      /* no secure context: the receipt simply goes unsealed */
    }
    sealing = false
  }
  let receiptTimer = null
  if (receipt && 'IntersectionObserver' in window) {
    new IntersectionObserver(
      ([e]) => {
        clearInterval(receiptTimer)
        if (e.isIntersecting) {
          printReceipt()
          receiptTimer = setInterval(printReceipt, 700)
        }
      },
      { rootMargin: '10% 0px' },
    ).observe(receipt)
  }

  // ───────────── small things ─────────────
  $$('[data-copy-btn]').forEach((btn) => {
    const original = btn.textContent
    // (the button keeps its accessible name, so the outcome is announced from beside it)
    const status = btn.parentElement?.querySelector('[data-copy-status]')
    let t
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copyBtn)
        btn.textContent = `Copied at ${hms(parts(new Date()))}`
        if (status) status.textContent = 'Email address copied.'
        bus.emit('sfx', 'ok')
      } catch {
        btn.textContent = 'Select it by hand, sorry'
        if (status) status.textContent = 'Could not copy. Select the address by hand.'
      }
      clearTimeout(t)
      t = setTimeout(() => {
        btn.textContent = original
        if (status) status.textContent = ''
      }, 2600)
    })
  })
  // the phone number is put on the page only when somebody asks for it
  const phone = $('[data-phone]')
  phone?.addEventListener('click', () => {
    const n = ['+94', '78', '499', '0252']
    const a = document.createElement('a')
    a.className = 'contact__link'
    a.href = `tel:${n.join('')}`
    a.textContent = n.join(' ')
    phone.replaceWith(a)
    a.focus()
  })
  const errEl = $('[data-errors]')
  if (errEl) bus.on('error', (n) => (errEl.textContent = String(n)))
  $('[data-to-top]')?.addEventListener('click', () => {
    bus.emit('sfx', 'jump')
    scrollTo(0, { duration: 2.4 })
  })

  function measure() {
    measureOrigin()
    measureSheet()
    for (const k in cache) delete cache[k]
  }
  measure()

  return {
    intro,
    measure,
    update() {
      for (const fn of updates) fn()
    },
    stats,
  }
}
