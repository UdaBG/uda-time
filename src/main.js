// Worldline — boot.
import './styles/main.css'
import './styles/chrome.css'
import './styles/chapters.css'

import { state, bus, errors, damp } from './core/state.js'
import { initScroll, lockScroll, gsap, ScrollTrigger } from './core/scroll.js'
import { Stage } from './gl/stage.js'
import { Director } from './gl/director.js'
import { buildStory, KNOT_R, FREE_SPAN, chapters as chapterNames } from './story.js'
import { initLive, initReveals, recutHeadings } from './ui/fx.js'
import { heatAt } from './core/heat.js'
import { runLoader } from './ui/loader.js'
import { initHud } from './ui/hud.js'
import { initCursor } from './ui/cursor.js'
import { initShuttle } from './ui/shuttle.js'
import { initShort } from './ui/short.js'
import { initMotion, resumeChapter } from './ui/motion.js'
import { initRefs } from './ui/refs.js'
import { initChapters } from './chapters.js'
import { anchorY } from './core/anchor.js'
import portraitUrl from './assets/img/plate.webp'

// Figures and the sound engine are optional modules: the story still reads without them.
const toyModules = import.meta.glob('./toys/*.js')
const audioModules = import.meta.glob('./ui/audio.js')

const root = document.documentElement
// dev-only switches for profiling: ?off=squash,gl,blend&dpr=1
const Q = new URLSearchParams(location.search)
const OFF = new Set((import.meta.env.DEV ? Q.get('off') || '' : '').split(','))
if (OFF.has('blend')) document.querySelector('.top')?.style.setProperty('mix-blend-mode', 'normal')
root.classList.toggle('reduced', state.reduced)
root.classList.toggle('touch', state.touch)

// one handler for the whole page: anything that goes wrong anywhere is counted in one place
addEventListener('error', (e) => {
  // (not an error: the browser is saying a figure re-measured itself twice in one frame while
  // the window was being resized, and that it will deliver the rest on the next one)
  if (!e.error && /^ResizeObserver loop/.test(e.message || '')) {
    e.preventDefault() // nor does it belong in the console as one
    return
  }
  errors.report(e.error || e.message, 'window')
})
addEventListener('unhandledrejection', (e) => errors.report(e.reason, 'promise'))

if ('scrollRestoration' in history) history.scrollRestoration = 'manual'
window.scrollTo(0, 0)

// While the loader is up, everything behind it is out of reach of Tab and of a screen reader.
const veiled = document.querySelectorAll('.top, main, .dock')
const veil = (on) => veiled.forEach((el) => (el.inert = on))

async function boot() {
  veil(true)
  initScroll()
  lockScroll(true)
  initLive()
  initCursor()

  // ---------- stage ----------
  let stage = null
  try {
    if (OFF.has('gl')) throw new Error('stage switched off')
    stage = new Stage(document.getElementById('stage'), { portraitUrl, maxDpr: import.meta.env.DEV && Q.get('dpr') ? +Q.get('dpr') : undefined })
    root.classList.add('gl')
  } catch (err) {
    console.warn('[worldline] WebGL is unavailable; the story continues without the stage.', err)
    root.classList.add('no-gl')
    // the caption under the portrait describes light arriving; without the stage it would be a lie
    const cap = document.querySelector('[data-hero-cap]')
    if (cap) cap.textContent = 'Fig. 0 — A plain print. No WebGL here.'
  }
  // (...and with motion switched off no more light arrives, either: the figure stays as it is)
  if (stage && state.reduced) {
    const cap = document.querySelector('[data-hero-cap]')
    if (cap) cap.textContent = 'Fig. 0 — Holding still, as asked.'
  }
  const director = new Director()
  // point the hero's vortex at the back of his head, wherever the layout has put him
  const heroFig = document.querySelector('[data-figure]')
  const heroStick = heroFig?.closest('.scene__stick')
  const aim = () => {
    if (!heroFig || !heroStick || !heroFig.offsetWidth) return undefined
    const f = heroFig.getBoundingClientRect()
    const s = heroStick.getBoundingClientRect()
    const nx = ((f.left - s.left + f.width * 0.47) / state.w) * 2 - 1
    const ny = 1 - ((f.top - s.top + f.height * 0.26) / state.h) * 2
    const tanV = Math.tan((40 * Math.PI) / 360)
    return { rx: Math.atan(ny * tanV), ry: -Math.atan(nx * tanV * (state.w / state.h)) }
  }
  let decoupled = false
  // where the rule above chapter 03's counters sits on the screen while that scene is pinned
  const knotLine = () => {
    const stick = document.querySelector('#knot .scene__stick')
    const rule = document.querySelector('.knot__meter')
    const s = stick?.getBoundingClientRect()
    if (!s?.height || !rule) return 0
    // (measured against the window, not the stick: the canvas the line is drawn on is as
    // tall as the window, which on a phone with its toolbar away is taller than 100svh)
    return 1 - (2 * (rule.getBoundingClientRect().top - s.top)) / state.h
  }
  // (where the words in an element really end, on screen. Until a heading has been revealed
  // each of its lines is drawn stretched from its left edge, so what is on screen is divided
  // back by that stretch.)
  const wordsEnd = (el) => {
    let right = 0
    const lines = el?.querySelectorAll('.line')
    const range = document.createRange()
    for (const line of lines?.length ? lines : el ? [el] : []) {
      const sx = new DOMMatrixReadOnly(getComputedStyle(line).transform).a || 1
      const left = line.getBoundingClientRect().left
      // (the words themselves, not the boxes they are set in: a block is as wide as its
      // column whatever it says; nor the words kept for screen readers only)
      const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (n.parentElement.closest('.sr-only')) continue
        range.selectNodeContents(n)
        for (const b of range.getClientRects()) right = Math.max(right, left + (b.right - left) / sx)
      }
    }
    return right
  }
  // A short, wide window (a large phone held sideways): wide enough for the two-column
  // layouts, with almost no height. (The same query is in chapters.css.)
  // (Asked afresh each time. A list made once at the start is a step behind in Safari while the
  // window is being resized: inside the resize itself it still gave the old answer, and the knot
  // stood in the other layout's place for a moment after a phone was turned.)
  const flat = () => matchMedia('(min-width: 861px) and (max-height: 500px)').matches
  // There the knot at its usual size is taller than the space between the bars and lies over
  // the end of the heading and the last counter. It stands instead in the room to the right of
  // all the words, between the bars, as large as that room allows.
  const knotAside = (natural) => {
    const top = document.querySelector('.top')?.offsetHeight || 0
    const bottom = state.h - (document.querySelector('.dock')?.offsetHeight || 0)
    // (the heading, the last counter's own words, and the line of small print above them)
    const right = Math.max(...['.knot__head .t-display', '.knot__meter > div:last-child', '.knot__head .slug'].map((sel) => wordsEnd(document.querySelector(sel))))
    if (!(right > 0) || !(bottom > top)) return null
    const from = right + 12
    // (with a mouse the camera leans a little towards it, which carries the knot a few pixels
    // further out while the mouse is over on its side of the screen)
    const to = state.w - (state.touch || state.reduced ? 8 : 14)
    // The stage is drawn in perspective, and this far from the middle of the screen a ball
    // comes out wider than it is: its edge lies 1 / cos of the angle it is seen at further
    // from its centre. So the room is counted in what will be drawn, not in the ball's own
    // radius (counted flat, its outer strands were cut off by the edge of the window).
    const wide = (px) => Math.hypot(1, (px - state.w / 2) / stage.eye)
    // (it swells by about a third as it comes loose: it keeps that much clear of the words and
    // of the two bars, and takes the room back from the edge of the screen)
    const r = Math.min(natural, (to - from) / (1.3 * wide(from) + wide(to)), (bottom - top - 8) / 2.7)
    if (!(r > 36)) return null
    const cx = Math.min(Math.max((from + to) / 2, from + r * 1.3 * wide(from)), to - r * wide(to))
    const x = (cx / state.w) * 2 - 1
    // It comes undone where it stands: the lines it becomes are centred on the same spot, and
    // are as long as it takes to reach past the left edge of the screen from there. (Each line
    // fades out over the last 3% of its length, and that part has to be off the screen too.)
    const span = Math.max(FREE_SPAN, ((x + 1) * stage.viewW) / (0.92 * stage.fit))
    return { x, y: 1 - (top + bottom) / state.h, scale: r / natural, stay: x, span }
  }
  // On a one-column layout the knot stands between the sentence under the heading and the
  // counters: as large as that gap allows, with room left under it for his own line to unspool.
  const knotSpot = () => {
    if (!stage) return null
    // what the knot measures on screen at full size, its halo included
    const natural = ((KNOT_R * stage.fit * state.h) / stage.viewH) * 1.08
    if (state.w > 860) return flat() ? knotAside(natural) : null
    const stick = document.querySelector('#knot .scene__stick')
    const rule = document.querySelector('.knot__meter')
    const s = stick?.getBoundingClientRect()
    if (!s?.height || !rule) return null
    const under = (sel) => {
      const r = document.querySelector(sel)?.getBoundingClientRect()
      return r?.height ? r.bottom - s.top : 0
    }
    const above = Math.max(under('.knot__head'), under('.knot__copy .t-lede'))
    const below = rule.getBoundingClientRect().top - s.top
    if (!(above > 0)) return null
    const r = Math.min(natural, (below - above - 14 - 0.07 * state.h) / 2)
    if (r > 40) return { x: 0, y: 1 - (2 * (above + 14 + r)) / state.h, scale: r / natural }
    // No room under the heading (a phone held sideways): the knot stands beside the heading
    // instead, in whatever its last line leaves free, above the counters.
    const right = wordsEnd(document.querySelector('.knot__head .t-display'))
    if (!right) return null
    // (under the line of small print that runs the whole width above the heading)
    const top = under('.knot__head .slug') || document.querySelector('.top')?.offsetHeight || 0
    const free = state.w - right - 28
    const r2 = Math.min(natural, (below - top - 20) / 2, free / 2)
    if (!(r2 > 24)) return { x: 0, y: 1 - (2 * (above + 14 + Math.max(r, 12))) / state.h, scale: Math.max(r, 12) / natural }
    // (it swells by about a third as it comes loose: where it can it keeps that much clear of
    // the heading's last letter, and takes the room back from the edge of the screen)
    const cx = Math.min(Math.max(right + 14 + free / 2, right + 10 + r2 * 1.35), state.w - 8 - r2)
    return { x: (cx / state.w) * 2 - 1, y: 1 - (2 * (top + 8 + r2)) / state.h, scale: r2 / natural }
  }
  // Where the light cone ends up on a narrow layout depends on what the receipt leaves free.
  const coneFacts = () => {
    const covered = anchorY(['[data-receipt]', 0, 0.45])
    const end = anchorY(['#next', 1, 1])
    // (a phone) is the footer long enough for the receipt to be lying over the cone's apex
    // before the page runs out?
    const holdCone = covered !== null && end !== null && covered < end - 0.1 * state.h
    // (a tablet held upright, a phone on its side) the receipt leaves the right-hand side of
    // the last screen empty: the cone can stand there, level with the receipt
    let coneEnd = null
    const receipt = document.querySelector('[data-receipt]')
    const contact = document.querySelector('.contact')
    const next = document.querySelector('#next')
    if (receipt && contact && next) {
      const r = receipt.getBoundingClientRect()
      if (r.width && state.w - r.right > 0.36 * state.w) {
        const limit = Math.max(0, document.documentElement.scrollHeight - state.h)
        const mid = r.top + scrollY - limit + r.height * 0.5 // the receipt's middle, on the last screen
        // how much of the page's end (in viewport heights) lies beyond the contact rows
        const room = (next.getBoundingClientRect().bottom - contact.getBoundingClientRect().bottom) / state.h - 0.4
        coneEnd = {
          x: (r.right + state.w) / state.w - 1,
          y: Math.max(-0.3, Math.min(0.3, 1 - (2 * mid) / state.h)),
          lead: room > 0.05 ? Math.min(0.35, room) : 0,
        }
      }
    }
    return { holdCone, coneEnd }
  }
  const tellStory = () =>
    director.setStory(buildStory(aim(), { decoupled, narrow: state.w <= 860, stacked: state.w <= 1120, knotLine: knotLine(), knotSpot: knotSpot(), ...coneFacts() }))
  tellStory()
  // chapter 03, once finished, stays finished
  bus.on('knot:done', () => {
    decoupled = true
    tellStory()
  })

  // ---------- sound (opt-in) ----------
  let audio = null
  const audioLoader = audioModules['./ui/audio.js']
  const soundBtn = document.querySelector('[data-sound]')
  const soundLabel = document.querySelector('[data-sound-label]')
  const SCENES = { now: 'void', rewind: 'tunnel', origin: 'void', cut: 'figure', onfix: 'figure', ifs: 'figure', builds: 'figure', stack: 'figure', offclock: 'paper', next: 'cone' }
  if (soundBtn) {
    if (!audioLoader) soundBtn.hidden = true
    // fetch the engine as soon as the button is approached, so the click itself never waits
    // on the network (some browsers drop the user gesture across an await)
    const warm = () => audioLoader?.().catch(() => {})
    for (const ev of ['pointerenter', 'focus', 'touchstart']) soundBtn.addEventListener(ev, warm, { once: true, passive: true })
    let audioReady = null
    let toggling = false
    soundBtn.addEventListener('click', async () => {
      // (a second click while the engine is still arriving must not build a second engine)
      if (toggling) return
      toggling = true
      try {
        audio = await (audioReady ??= audioLoader().then((m) => m.createAudio()))
        const on = await audio.toggle()
        state.sound = !!on
        soundBtn.setAttribute('aria-pressed', String(state.sound))
        soundLabel.textContent = state.sound ? 'on' : 'off'
        if (state.sound) {
          audio.setScene(SCENES[state.chapter] || 'void')
          audio.sfx('ok')
        }
      } catch (err) {
        audioReady = null
        errors.report(err, 'sound')
      }
      toggling = false
    })
  }
  const sfx = (name, opts) => {
    if (state.sound && audio) audio.sfx(name, opts)
  }
  bus.on('sfx', (name) => sfx(name))
  bus.on('chapter', (id) => {
    if (state.sound && audio) audio.setScene(SCENES[id] || 'void')
    if (id === 'rewind' || id === 'next') sfx('jump')
  })

  // ---------- figures ----------
  const ctx = { reduced: state.reduced, touch: state.touch, gsap, bus, sfx, now: () => new Date() }
  const mounts = [...document.querySelectorAll('[data-toy]')].map(async (el) => {
    const load = toyModules[`./toys/${el.dataset.toy}.js`]
    if (!load) {
      el.closest('.chapter__fig, .rule__fig')?.classList.add('is-empty')
      return
    }
    try {
      const mod = await load()
      el.__toy = mod.mount(el, ctx)
    } catch (err) {
      errors.report(err, `figure:${el.dataset.toy}`)
      el.closest('.chapter__fig, .rule__fig')?.classList.add('is-empty')
    }
  })

  // ---------- reading layer ----------
  const hud = initHud()
  const chapters = initChapters({ director, stage, hud })
  initShuttle()
  initShort()
  initMotion()
  initRefs()
  if (stage) stage.setHeroSlot(document.querySelector('[data-figure]'))
  if (import.meta.env.DEV) window.__wl = { state, stage, director, hud, chapters, bus }

  // The giant word shares the first screen with the sentence under it and the block of
  // concurrent roles to its right. Whatever shape the window is, the word gives way first.
  const megaEl = document.querySelector('.mega')
  const megaWord = document.querySelector('.mega__word')
  const heroCopy = document.querySelector('[data-hero-copy]')
  const heroNow = document.querySelector('[data-hero-now]')
  // (asked afresh each time, like `flat` above)
  const stacked = () => matchMedia('(max-width: 760px) and (min-height: 481px), (max-aspect-ratio: 1/1)').matches
  const fitHero = () => {
    if (!megaEl || !megaWord || !heroCopy) return
    root.style.removeProperty('--mega-fit')
    root.style.removeProperty('--now-bottom')
    if (stacked()) return // upright, the man stands between them (see chapters.css)
    // where the block above his head ends, so the portrait can start below it
    if (heroNow?.offsetWidth) root.style.setProperty('--now-bottom', `${heroNow.offsetTop + heroNow.offsetHeight}px`)
    const wordH = megaWord.offsetHeight
    const wordW = megaWord.offsetWidth
    if (!wordH || !wordW) return
    // layout boxes, not painted ones: both neighbours are mid-transform while the page opens
    const roomY = heroCopy.offsetTop - megaEl.offsetTop - Math.max(14, 0.03 * state.h)
    const roomX = heroNow?.offsetWidth ? heroNow.offsetLeft - megaEl.offsetLeft - Math.max(18, 0.02 * state.w) : Infinity
    const k = Math.min(1, roomY / wordH, roomX / wordW)
    if (k >= 1) return
    const size = parseFloat(getComputedStyle(megaEl).fontSize)
    root.style.setProperty('--mega-fit', `${Math.max(64, size * k).toFixed(1)}px`)
  }

  const remeasure = () => {
    recutHeadings()
    fitHero()
    tellStory()
    hud.measure()
    chapters.measure()
    stage?.resize()
  }
  bus.on('resize', remeasure)
  let ro = null
  let roTimer = 0
  let lastH = 0
  const watchHeight = () => {
    ro = new ResizeObserver(() => {
      const h = document.documentElement.scrollHeight
      if (Math.abs(h - lastH) < 2) return
      lastH = h
      clearTimeout(roTimer)
      roTimer = setTimeout(() => {
        remeasure()
        ScrollTrigger.refresh()
      }, 120)
    })
    ro.observe(document.querySelector('main'))
  }

  // ---------- frame ----------
  let squash = 1
  let squashed = false
  let wrongWay = false
  let lastHand = -1e9 // when the visitor last moved the page by hand
  for (const ev of ['wheel', 'touchmove']) addEventListener(ev, () => (lastHand = performance.now()), { passive: true })
  // The colour of light is written only where it can be seen: the bars, and whichever
  // chapters are on screen. (Written on the root it restyles the whole document, on nearly
  // every frame of the two scenes that are meant to feel fastest.)
  let heatKey = null
  const heatHosts = [...document.querySelectorAll('.top, .dock, .short, [data-now-label]')]
  const heatSeen = new Set()
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) e.isIntersecting ? heatSeen.add(e.target) : heatSeen.delete(e.target)
      heatKey = null // a chapter coming on screen takes the current colour on the next frame
    })
    document.querySelectorAll('[data-chapter]').forEach((el) => io.observe(el))
  } else {
    heatHosts.push(root)
  }
  bus.on('tick', (dt) => {
    const p = director.at(state.scroll)
    // colour by rule: everything takes the colour of light from the moment being shown
    const heat = heatAt(hud.timeAt ? hud.timeAt(state.scroll) : hud.now, hud.now)
    if (heat.key !== heatKey) {
      heatKey = heat.key
      for (const el of heatHosts) el.style.setProperty('--heat', heat.css)
      for (const el of heatSeen) el.style.setProperty('--heat', heat.css)
    }
    p.heat = heat.rgb
    chapters.update()
    hud.update()
    if (stage) {
      stage.update(dt, p)
      stage.render()
    }
    if (state.sound && audio) audio.setMotion({ beta: state.beta, dir: state.dir, proper: state.proper })

    // length contraction: at speed, the stage shortens along the direction of travel.
    // Only the canvas is squeezed (one composited layer), so the text stays put and stays sharp.
    const target = state.reduced || OFF.has('squash') ? 1 : 1 - 0.14 * state.beta * state.beta
    squash = damp(squash, target, 10, dt)
    if (stage) {
      const on = squash < 0.9985
      if (on) stage.canvas.style.transform = `scale3d(1,${squash.toFixed(4)},1)`
      else if (squashed) stage.canvas.style.transform = ''
      squashed = on
    }

    // only for somebody actually flinging the page backwards, not for a jump on the timeline
    if (!wrongWay && state.ready && state.vel < -4200 && state.chapter !== 'rewind' && performance.now() - lastHand < 400) {
      wrongWay = true
      const where = document.querySelector('[data-dock-where]')
      if (where) {
        where.textContent = 'Wrong way. Nice.'
        setTimeout(() => (where.textContent = chapterNames[state.chapter] || ''), 2200)
      }
    }
  })

  // ---------- go ----------
  // (the fonts get four seconds; after that the page opens and they swap in when they land)
  const fontsLoaded = document.fonts?.ready ?? Promise.resolve()
  let opened = false
  const fontsReady = Promise.race([fontsLoaded, new Promise((r) => setTimeout(r, 4000))])
  fontsLoaded.then(() => {
    if (!opened) return
    remeasure()
    ScrollTrigger.refresh()
  })
  const ready = Promise.all([fontsReady, stage?.portrait?.loaded, Promise.allSettled(mounts)]).then(async () => {
    opened = true
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    initReveals()
    remeasure()
    ScrollTrigger.refresh()
    lastH = document.documentElement.scrollHeight
    watchHeight()
  })

  await runLoader(ready)
  veil(false)
  await chapters.intro({
    onFree() {
      lockScroll(false)
      state.ready = true
      remeasure()
      // (after the Motion switch has rebuilt the page: back to the chapter it was flipped in.
      // Or the page was opened on a chapter's address: the browser went there before the figures
      // were built, the page then grew by thousands of pixels and left it short of the chapter.)
      const back = resumeChapter() || location.hash.slice(1)
      if (back && back !== 'now') hud.goto(back, { immediate: true, duration: 0 })
    },
  })

  // ---------- small courtesies ----------
  const title = document.title
  document.addEventListener('visibilitychange', () => {
    document.title = document.hidden ? `⏸ paused at ${document.querySelector('[data-dock-when]')?.textContent || 'now'} — Uda` : title
  })
  console.log(
    '%cWORLDLINE%c  Uda Bhagya Gamage — software engineer & systems architect.\n' +
      'Every hash on this page is a real SHA-256 and every "present" is the actual present.\n' +
      'If you are reading the console, we should talk: udaabhagya@gmail.com',
    'font: 600 12px ui-monospace, monospace; color: #ff7a2e',
    'font: 12px ui-monospace, monospace; color: inherit',
  )
}

boot().catch((err) => {
  // whatever happens, never leave a visitor staring at a loader
  console.error(err)
  veil(false)
  root.classList.remove('is-loading')
  document.querySelector('[data-loader]')?.remove()
  lockScroll(false)
  state.ready = true
  document.querySelectorAll('[data-reveal]').forEach((el) => (el.style.opacity = 1))
})
