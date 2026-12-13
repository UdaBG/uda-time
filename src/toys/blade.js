import './blade.css'

// Fig. 1 — A cut.
// A non-linear editing timeline distilled to a drawing: a ruler, three tracks, four clips, a blade.
// The model is integer frames at 24 fps. Every edit pushes a state; undo walks back through them,
// and every animation is the edit itself, played forward or backward.

const FPS = 24
const TOTAL = 12 * FPS // frames on the ruler. blade.css divides by the same 288.
const LAST = TOTAL - 1
const EDGE = 2 // a cut this close to an edge is a trim, and is ignored
const NUDGE = 12 // shift + arrow
const START = 84 // where the playhead rests before anyone touches it: 00:00:03:12
const MAX_STATES = 200
const TAPE = 40 // history marks shown at once

const TRACKS = [
  { id: 'V2', kind: 'v' },
  { id: 'V1', kind: 'v' },
  { id: 'A1', kind: 'a' },
]

// Sample sequence. start / len are timeline frames, src is the in-point inside the source file.
const SAMPLE = [
  { track: 0, name: 'title_card.mov', start: 12, len: 96, src: 0 },
  { track: 1, name: 'client_cut_v7.mov', start: 0, len: 156, src: 37 },
  { track: 1, name: 'broll_market.mov', start: 156, len: 108, src: 410 },
  { track: 2, name: 'music_bed.wav', start: 0, len: 276, src: 0 },
]
const BED = 276 / FPS // seconds of music in the source file

const LINES = ['Undo is the only time machine that ships with the software.', 'An edit is a decision about what a second is worth.']

const ICO_PLAY = 'M1.5 1.2 7.8 5 1.5 8.8Z'
const ICO_PAUSE = 'M2.5 1v8M6.5 1v8'
const arrow = (d) => `<svg viewBox="0 0 10 7" width="10" height="7" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor"/></svg>`
const ARROW_L = arrow('M9.5 3.5H1M3.6 1 1 3.5 3.6 6')
const ARROW_R = arrow('M.5 3.5H9M6.4 1 9 3.5 6.4 6')
const CLIP_HTML =
  '<canvas class="blade__tex" aria-hidden="true"></canvas><span class="blade__name"></span><span class="blade__len"></span>' +
  '<svg class="blade__x" viewBox="0 0 10 10" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0 10 10M10 0 0 10" vector-effect="non-scaling-stroke"/></svg>'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const two = (n) => String(n).padStart(2, '0')
// HH:MM:SS:FF
const tc = (f) => {
  const s = Math.floor(f / FPS)
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}:${two(f % FPS)}`
}
// SS:FF, for durations
const span = (f) => `${two(Math.floor(f / FPS))}:${two(f % FPS)}`

const hash = (n) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}
const ramp = (t) => {
  const x = clamp(t, 0, 1)
  return x * x * (3 - 2 * x)
}
// A music bed at 120 bpm the way an editor sees it: a pulse every half second over a slow pad.
// f is a source frame (fractional), i the index of the drawn column, for grain.
function level(f, i) {
  const t = f / FPS
  const beat = t * 2
  const n = ((Math.floor(beat) % 4) + 4) % 4
  const hit = Math.exp(-(beat - Math.floor(beat)) * 4.4) * (n === 0 ? 1 : n === 2 ? 0.82 : 0.56)
  const bed = 0.26 + 0.12 * Math.sin(t * 1.7 + 0.6) + 0.07 * Math.sin(t * 0.63 + 2.1)
  const grain = 0.58 + 0.42 * hash(i)
  return clamp((bed + 0.66 * hit) * grain * ramp(t / 0.5) * ramp((BED - t) / 1.4), 0.04, 1)
}

const isTyping = (el) => {
  if (!el || el.nodeType !== 1) return false
  if (el.isContentEditable) return true
  const tag = el.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  return tag === 'INPUT' && !/^(range|button|submit|reset|checkbox|radio|file|image|color)$/i.test(el.type)
}

export function mount(root, ctx = {}) {
  const gsap = ctx.gsap
  const reduced = !!ctx.reduced
  const touch = !!ctx.touch
  const sfx = (name) => {
    try {
      ctx.sfx?.(name)
    } catch {
      /* sound is optional */
    }
  }
  const mac = /mac|iphone|ipad|ipod/i.test(navigator.userAgentData?.platform || navigator.platform || '')
  const verb = touch ? 'Tap' : 'Click'
  const TOOL_SAY = {
    blade: `Blade. ${verb} a clip to cut it at that frame.`,
    select: `Select. ${verb} a clip to remove it. The gap closes.`,
  }

  // ───────────── DOM ─────────────

  const fig = document.createElement('div')
  fig.className = 'fig blade' + (touch ? ' is-touch' : '')
  fig.dataset.tool = 'blade'
  fig.innerHTML = `
    <div class="fig__bar">
      <span class="t-label">Fig. 1 — A cut.</span>
      <span class="t-label blade__stats">
        <span class="led" data-led></span>
        <span data-roll hidden>Playing ·</span>
        <span>Cuts <b data-cuts>0</b> · Clips <b data-clips>0</b></span>
      </span>
    </div>
    <div class="fig__body blade__body">
      <div class="blade__deck">
        <span class="blade__tc" aria-hidden="true"><span class="blade__tc-dim">00:00:</span><span data-tc>00:00</span></span>
        <span class="t-label blade__fps">24 fps</span>
        <button type="button" class="btn blade__play" data-act="play" aria-keyshortcuts="Space">
          <svg class="blade__ico" viewBox="0 0 9 10" width="9" height="10" aria-hidden="true"><path data-ico d="${ICO_PLAY}" fill="none" stroke="currentColor"/></svg>
          <span class="blade__playlbl" data-playlbl>Play</span>
          <span class="kbd" aria-hidden="true">Space</span>
        </button>
        <div class="blade__tools" role="group" aria-label="Tool">
          <button type="button" class="btn blade__tool" data-pick="blade" aria-pressed="true" aria-keyshortcuts="C"><span>Blade</span><span class="kbd" aria-hidden="true">C</span></button>
          <button type="button" class="btn blade__tool" data-pick="select" aria-pressed="false" aria-keyshortcuts="V"><span>Select</span><span class="kbd" aria-hidden="true">V</span></button>
        </div>
      </div>
      <div class="blade__tl" data-tl>
        <div class="blade__heads" aria-hidden="true">
          <span class="blade__corner"></span>
          ${TRACKS.map((t) => `<span class="blade__head t-label">${t.id}${t.kind === 'a' ? '<i class="blade__vu"><i data-vu></i></i>' : ''}</span>`).join('')}
        </div>
        <input class="blade__scrub" data-scrub type="range" min="0" max="${LAST}" step="1" value="0" aria-label="Playhead" aria-valuetext="${tc(0)}" />
        <div class="blade__view" data-view>
          <div class="blade__content">
            <div class="blade__ruler" data-ruler><div class="blade__time" data-rtime aria-hidden="true"></div></div>
            ${TRACKS.map(
              (t, i) =>
                `<div class="blade__track" role="group" aria-label="Track ${t.id}"><div class="blade__time" data-lane="${i}"><i class="blade__spark" aria-hidden="true"></i><i class="blade__seam" aria-hidden="true"></i></div></div>`,
            ).join('')}
            <div class="blade__time blade__over" data-over aria-hidden="true">
              <div class="blade__cut" data-cut><i class="blade__cut-stem"></i><i class="blade__cut-lead"></i><i class="blade__cut-bar"></i><span class="blade__cut-flag" data-flag></span></div>
              <div class="blade__ph" data-ph><i></i><svg viewBox="0 0 9 10" aria-hidden="true"><path d="M0 0h9v5.5L4.5 10 0 5.5z"/></svg></div>
            </div>
          </div>
        </div>
      </div>
      <div class="blade__meta">
        <p class="t-label blade__msg" data-msg role="status" aria-live="polite"></p>
        <p class="t-label blade__seq">Sample data · Seq <span data-seq></span></p>
      </div>
      <p class="blade__line"><span>${LINES[0]}</span><span aria-hidden="true">${LINES[1]}</span></p>
    </div>
    <div class="fig__foot">
      <div class="blade__hist">
        <span class="blade__steps">
          <button type="button" class="btn" data-act="undo" aria-disabled="true">Undo</button>
          <button type="button" class="btn" data-act="redo" aria-disabled="true">Redo</button>
        </span>
        <span class="t-label blade__hn">History <b data-hist>1 / 1</b></span>
      </div>
      <span class="blade__tape" data-tape aria-hidden="true"></span>
      <div class="t-label blade__hints">
        <span class="blade__hint"><span class="kbd">${ARROW_L}</span><span class="kbd">${ARROW_R}</span><span class="sr-only">Left and right arrows:</span> Frame</span>
        <span class="blade__hint"><span class="kbd">Enter</span> Cut</span>
        <span class="blade__hint"><span class="kbd">Del</span> Remove</span>
        <span class="blade__hint"><span class="kbd">${mac ? 'Cmd' : 'Ctrl'} Z</span> Undo</span>
      </div>
    </div>`
  root.replaceChildren(fig)

  const $ = (sel) => fig.querySelector(sel)
  const tl = $('[data-tl]')
  const view = $('[data-view]')
  const ruler = $('[data-ruler]')
  const over = $('[data-over]')
  const lanes = [...fig.querySelectorAll('[data-lane]')]
  const sparks = lanes.map((l) => l.querySelector('.blade__spark'))
  const seams = lanes.map((l) => l.querySelector('.blade__seam'))
  const scrub = $('[data-scrub]')
  const ph = $('[data-ph]')
  const cutEl = $('[data-cut]')
  const flag = $('[data-flag]')
  const tcEl = $('[data-tc]')
  const vu = $('[data-vu]')
  const led = $('[data-led]')
  const roll = $('[data-roll]')
  const cutsEl = $('[data-cuts]')
  const clipsEl = $('[data-clips]')
  const seqEl = $('[data-seq]')
  const msg = $('[data-msg]')
  const histEl = $('[data-hist]')
  const tape = $('[data-tape]')
  const playBtn = $('[data-act="play"]')
  const playLbl = $('[data-playlbl]')
  const playIco = $('[data-ico]')
  const undoBtn = $('[data-act="undo"]')
  const redoBtn = $('[data-act="redo"]')
  const picks = [...fig.querySelectorAll('[data-pick]')]
  const lines = [...fig.querySelectorAll('.blade__line > span')]

  // ruler: a mark every 6 frames, a taller one every second, a labelled one every other second
  {
    let html = ''
    for (let f = 0; f <= TOTAL; f += 6) {
      const k = f % (FPS * 2) === 0 ? 'l' : f % FPS === 0 ? 's' : 'm'
      html += `<i class="blade__tick" data-k="${k}" style="--f:${f}"></i>`
      if (f % FPS === 0 && f < TOTAL) html += `<span class="blade__rl${(f / FPS) % 2 ? ' is-odd' : ''}" style="--f:${f}">${tc(f)}</span>`
    }
    $('[data-rtime]').innerHTML = html
  }
  const labels = [...fig.querySelectorAll('.blade__rl')]

  // ───────────── state ─────────────

  let uid = 0
  const origin = { segs: SAMPLE.map((s) => ({ id: ++uid, ...s })), cuts: 0, act: null }
  let history = [origin]
  let at = 0
  const now = () => history[at]
  const seqEnd = () => now().segs.reduce((m, g) => Math.max(m, g.start + g.len), 0)
  const loopEnd = () => clamp(seqEnd() || TOTAL, 1, TOTAL)

  let tool = 'blade'
  let frame = -1
  let playing = false
  let t0 = 0
  let f0 = 0
  let ppf = 2 // css px per frame; measured
  let dead = false
  let hover = null // { track, f } while the cut line is showing
  let scrubbing = false
  let hands = 0 // until this timestamp the visitor is scrolling the timeline; do not follow the playhead
  let goal = null // scrollLeft we are travelling to
  let scrollTween = null
  let introTween = null
  let introDone = false
  let lineIdx = 0
  let flagW = 0
  let labelW = 0
  let lastCut = { t: 0, f: -99 }
  let lastRemove = 0
  let byPointer = false
  let loud = 0
  let taught = false

  const recs = new Map() // seg id → { el, cv, name, len, g }
  const byCanvas = new WeakMap()
  const clipFx = new Set() // tweens that move clips; finished before every re-render
  const fx = new Set() // everything else
  const ac = new AbortController()
  const on = (target, type, fn, opts) => target.addEventListener(type, fn, { ...opts, signal: ac.signal })

  const keep = (set, t) => {
    const done = t.vars.onComplete
    set.add(t)
    t.eventCallback('onComplete', () => {
      set.delete(t)
      if (done) done()
    })
    t.eventCallback('onInterrupt', () => set.delete(t))
    return t
  }
  const settle = () => {
    for (const t of [...clipFx]) t.progress(1)
    clipFx.clear()
  }

  const tokens = { bone: '', ash: '', ash2: '', rule: '' }
  const readTokens = () => {
    const cs = getComputedStyle(fig)
    tokens.bone = cs.getPropertyValue('--bone').trim() || cs.color
    tokens.ash = cs.getPropertyValue('--ash').trim() || cs.color
    tokens.ash2 = cs.getPropertyValue('--ash-2').trim() || cs.color
    tokens.rule = cs.getPropertyValue('--rule').trim() || cs.color
  }

  // ───────────── geometry ─────────────

  // ppf is a layout measure. It must not come from getBoundingClientRect: if a parent is mid-reveal
  // (stretched), that would be off by the stretch. The pointer mapping below does want screen px.
  let laneW = 0
  const measure = () => {
    const w = laneW || over.offsetWidth
    if (w > 0) ppf = w / TOTAL
  }
  const frameAt = (clientX) => {
    const r = over.getBoundingClientRect()
    return r.width > 0 ? clamp(Math.round(((clientX - r.left) / r.width) * TOTAL), 0, TOTAL) : 0
  }

  // ───────────── clip textures (canvas) ─────────────

  function draw(rec, w, h) {
    const cv = rec.cv
    if (w < 1 || h < 1) return
    if (cv.width !== w) cv.width = w
    if (cv.height !== h) cv.height = h
    const c = cv.getContext('2d')
    if (!c) return
    c.clearRect(0, 0, w, h)
    const dpr = window.devicePixelRatio || 1
    const k = ppf * dpr // device px per frame
    const g = rec.g
    const x0 = g.src + 2 / ppf // source frame under the canvas's left edge (1px gap + 1px border)
    const line = Math.max(1, Math.floor(dpr))
    if (TRACKS[g.track].kind === 'a') {
      c.fillStyle = tokens.ash
      // waveform: one hairline every 2 css px, anchored to the source so a cut never redraws it
      const step = Math.max(2, Math.round(2 * dpr))
      const stepF = step / k
      const top = Math.round(18 * dpr)
      const bottom = h - Math.round(3 * dpr)
      const half = (bottom - top) / 2
      const mid = (top + bottom) / 2
      if (half < 2) return
      for (let i = Math.ceil(x0 / stepF); ; i++) {
        const x = Math.round(i * step - x0 * k)
        if (x >= w) break
        const a = level(i * stepF, i) * half
        const y = Math.round(mid - a)
        c.fillRect(x, y, line, Math.max(line, Math.round(mid + a) - y))
      }
    } else {
      // frame ticks along the bottom edge: every 4th source frame, taller on each source second
      c.fillStyle = tokens.ash2
      const short = Math.round(4 * dpr)
      const tall = Math.round(8 * dpr)
      for (let f = Math.ceil(x0 / 4) * 4; ; f += 4) {
        const x = Math.round((f - x0) * k)
        if (x >= w) break
        const hh = f % FPS === 0 ? tall : short
        c.fillRect(x, h - hh, line, hh)
      }
    }
  }

  const ro =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => {
          if (dead) return
          let layout = false
          for (const en of entries) {
            if (en.target !== over) continue
            laneW = en.contentRect.width
            layout = true
          }
          measure()
          readTokens()
          const dpr = window.devicePixelRatio || 1
          for (const en of entries) {
            const rec = byCanvas.get(en.target)
            if (!rec) continue
            const dp = en.devicePixelContentBoxSize?.[0]
            draw(rec, dp ? dp.inlineSize : Math.round(en.contentRect.width * dpr), dp ? dp.blockSize : Math.round(en.contentRect.height * dpr))
          }
          if (layout) onLayout()
        })
      : null
  ro?.observe(over)
  const watch = (cv) => {
    if (!ro) return
    try {
      ro.observe(cv, { box: 'device-pixel-content-box' })
    } catch {
      ro.observe(cv)
    }
  }

  function onLayout() {
    tl.classList.toggle('is-dense', ppf * FPS >= 82) // a label on every second, once a second is wider than a label
    const scrolls = view.scrollWidth - view.clientWidth > 1
    view.toggleAttribute('data-native-scroll', scrolls)
    flagW = 0
    goal = null
    if (scrolls) follow(true)
    aimAgain()
  }

  // ───────────── clips ─────────────

  function makeRec(g) {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = 'blade__clip'
    el.dataset.id = String(g.id)
    el.dataset.kind = TRACKS[g.track].kind
    el.innerHTML = CLIP_HTML
    const rec = { el, cv: el.children[0], name: el.children[1], len: el.children[2], g }
    rec.name.textContent = g.name
    byCanvas.set(rec.cv, rec)
    watch(rec.cv)
    return rec
  }
  function paint(rec) {
    const g = rec.g
    rec.el.style.setProperty('--s', g.start)
    rec.el.style.setProperty('--l', g.len)
    rec.len.textContent = span(g.len)
    rec.el.tabIndex = tool === 'select' ? 0 : -1
    rec.el.setAttribute('aria-label', `${g.name}, ${TRACKS[g.track].id}, ${tc(g.start)} to ${tc(g.start + g.len)}`)
  }
  const widthOf = (g) => Math.max(1, g.len * ppf - 2)

  // Bring the DOM from one state to the next. dir: +1 an edit applied, -1 an edit undone, 0 no motion.
  function render(prev, next, dir) {
    settle()
    measure()
    const act = dir > 0 ? next.act : dir < 0 ? prev.act : null
    const move = !!act && !reduced
    const was = new Map(prev.segs.map((g) => [g.id, g]))
    const will = new Map(next.segs.map((g) => [g.id, g]))
    const hot = []

    for (const g of prev.segs) {
      if (will.has(g.id)) continue
      const rec = recs.get(g.id)
      if (!rec) continue
      recs.delete(g.id)
      ro?.unobserve(rec.cv)
      const el = rec.el
      if (move && act.type === 'del' && dir > 0) {
        // removed: squeezed shut from the left while its neighbours ripple over the gap
        el.classList.add('is-ghost')
        el.tabIndex = -1
        el.setAttribute('aria-hidden', 'true')
        el.parentNode.append(el)
        keep(clipFx, gsap.to(el, { scaleX: 0, opacity: 0, duration: 0.5, ease: 'expo.out', transformOrigin: '0% 50%', onComplete: () => el.remove() }))
      } else el.remove()
    }

    const last = [null, null, null]
    for (const g of next.segs) {
      const old = was.get(g.id)
      let rec = recs.get(g.id)
      const fresh = !rec
      if (fresh) {
        rec = makeRec(g)
        recs.set(g.id, rec)
      }
      rec.g = g
      paint(rec)
      const el = rec.el
      const lane = lanes[g.track]
      const after = last[g.track]
      if (el.parentNode !== lane || el.previousElementSibling !== after) lane.insertBefore(el, after ? after.nextSibling : lane.firstChild)
      last[g.track] = el
      if (!move) continue

      const w = widthOf(g)
      if (!fresh && old.start !== g.start) {
        keep(clipFx, gsap.fromTo(el, { x: (old.start - g.start) * ppf }, { x: 0, duration: 0.5, ease: 'expo.out', clearProps: 'transform,transformOrigin' }))
      } else if (act.type === 'cut' && dir > 0 && (fresh || old.len !== g.len)) {
        // the two halves part: a 2px gap snaps open at the cut
        keep(clipFx, gsap.fromTo(el, { scaleX: (w + 1) / w }, { scaleX: 1, duration: 0.3, ease: 'expo.out', transformOrigin: fresh ? '100% 50%' : '0% 50%', clearProps: 'transform,transformOrigin' }))
        if (fresh) keep(clipFx, gsap.fromTo(rec.name, { scaleX: 1.5, opacity: 0 }, { scaleX: 1, opacity: 1, duration: 0.55, ease: 'expo.out', clearProps: 'transform,transformOrigin,opacity' }))
        hot.push(el)
      } else if (fresh) {
        // a removed clip, restored: the squeeze in reverse
        keep(clipFx, gsap.fromTo(el, { scaleX: 0, opacity: 0 }, { scaleX: 1, opacity: 1, duration: 0.5, ease: 'expo.out', transformOrigin: '0% 50%', clearProps: 'transform,transformOrigin,opacity' }))
        hot.push(el)
      } else if (old.len !== g.len) hot.push(el) // two halves, healed
    }

    if (move && act.type === 'cut') {
      for (const tr of act.tracks) {
        const mark = dir > 0 ? sparks[tr] : seams[tr]
        mark.style.setProperty('--f', act.frame)
        if (dir > 0) keep(clipFx, gsap.fromTo(mark, { opacity: 1, scaleY: 1.24 }, { opacity: 0, scaleY: 1, duration: 0.5, ease: 'power3.out', clearProps: 'transform,transformOrigin,opacity' }))
        else keep(clipFx, gsap.fromTo(mark, { opacity: 1, scaleX: 1 }, { opacity: 1, scaleX: 0, duration: 0.3, ease: 'power3.out', clearProps: 'transform,transformOrigin,opacity' }))
      }
    }
    if (hot.length) keep(clipFx, gsap.fromTo(hot, { borderColor: tokens.bone }, { borderColor: tokens.ash, duration: 0.7, ease: 'power3.out', clearProps: 'borderColor' }))

    paintStats()
    paintHistory()
    paintLine()
    aimAgain()
  }

  // ───────────── readouts ─────────────

  function paintStats() {
    const s = now()
    cutsEl.textContent = String(s.cuts)
    clipsEl.textContent = String(s.segs.length)
    seqEl.textContent = tc(seqEnd())
  }
  const setOff = (btn, off) => btn.setAttribute('aria-disabled', String(off))
  function paintHistory() {
    const n = history.length
    histEl.textContent = `${at + 1} / ${n}`
    setOff(undoBtn, at === 0)
    setOff(redoBtn, at === n - 1)
    const shown = Math.min(n, TAPE)
    const from = clamp(at - (TAPE >> 1), 0, n - shown)
    let html = ''
    for (let i = from; i < from + shown; i++) html += i === at ? '<i class="is-now"></i>' : i > at ? '<i class="is-next"></i>' : '<i></i>'
    tape.innerHTML = html
  }
  function paintLine() {
    const idx = at > 0 ? 1 : 0
    if (idx === lineIdx) return
    const out = lines[lineIdx]
    const inn = lines[idx]
    lineIdx = idx
    out.setAttribute('aria-hidden', 'true')
    inn.removeAttribute('aria-hidden')
    gsap.killTweensOf(lines)
    if (reduced) {
      gsap.set(out, { autoAlpha: 0, scaleX: 1 })
      gsap.set(inn, { autoAlpha: 1, scaleX: 1 })
      return
    }
    keep(fx, gsap.to(out, { scaleX: 1.5, autoAlpha: 0, duration: 0.3, ease: 'power2.inOut' }))
    keep(fx, gsap.fromTo(inn, { scaleX: 1.5, autoAlpha: 0 }, { scaleX: 1, autoAlpha: 1, duration: 0.7, ease: 'expo.out', delay: 0.14 }))
  }
  function say(text) {
    if (msg.textContent === text) return
    msg.textContent = text
    if (reduced) return
    gsap.killTweensOf(msg)
    keep(fx, gsap.fromTo(msg, { scaleX: 1.5, opacity: 0 }, { scaleX: 1, opacity: 1, duration: 0.5, ease: 'expo.out', clearProps: 'transform,transformOrigin,opacity' }))
  }
  const emit = () => {
    const s = now()
    ctx.bus?.emit?.('blade:cut', { cuts: s.cuts, clips: s.segs.length })
  }

  // ───────────── playhead and transport ─────────────

  function setFrame(f, opts) {
    const n = clamp(Math.round(f), 0, LAST)
    if (n === frame) return
    frame = n
    const t = tc(n)
    ph.style.setProperty('--f', n)
    tcEl.textContent = t.slice(6)
    scrub.value = String(n)
    scrub.setAttribute('aria-valuetext', t)
    if (hover) cutEl.classList.toggle('is-snap', aligned(hover.f, hover.track))
    if (!opts || opts.follow !== false) follow(false)
  }
  const killIntro = () => {
    if (introTween) introTween.kill()
    introTween = null
  }
  function seek(f, opts) {
    killIntro()
    setFrame(f, opts)
    if (playing) {
      f0 = frame
      t0 = performance.now()
    }
  }
  function tick() {
    const end = loopEnd()
    const t = performance.now()
    let f = f0 + Math.floor(((t - t0) / 1000) * FPS)
    if (f >= end) {
      // loop
      f = 0
      f0 = 0
      t0 = t
    }
    if (f !== frame) {
      setFrame(f)
      meter(f)
    }
  }
  // fast attack, slow release, like every meter since the VU
  function meter(f) {
    let v = 0
    if (f >= 0) {
      const g = now().segs.find((o) => TRACKS[o.track].kind === 'a' && o.start <= f && f < o.start + o.len)
      if (g) v = level(g.src + f - g.start, g.src + f - g.start)
    }
    loud = f < 0 ? 0 : Math.max(v, loud * 0.8)
    vu.style.setProperty('--vu', loud.toFixed(3))
  }
  function paintTransport() {
    fig.classList.toggle('is-playing', playing)
    led.classList.toggle('is-live', playing)
    roll.hidden = !playing
    playLbl.textContent = playing ? 'Pause' : 'Play'
    playIco.setAttribute('d', playing ? ICO_PAUSE : ICO_PLAY)
  }
  function play() {
    if (playing || dead) return
    killIntro()
    playing = true
    if (frame >= loopEnd() - 1) setFrame(0)
    f0 = frame
    t0 = performance.now()
    hands = 0
    gsap.ticker.add(tick)
    paintTransport()
    sfx('blip')
  }
  function pause() {
    if (!playing) return
    playing = false
    gsap.ticker.remove(tick)
    meter(-1)
    paintTransport()
  }
  const toggle = () => (playing ? pause() : play())

  // narrow columns scroll: keep the playhead on screen, a page at a time, unless the visitor is scrolling
  function follow(instant) {
    const max = view.scrollWidth - view.clientWidth
    if (max <= 1) return
    if (!instant && performance.now() < hands) return
    const x = over.offsetLeft + frame * ppf
    const w = view.clientWidth
    const l = goal ?? view.scrollLeft
    const m = Math.min(48, w * 0.14)
    let to
    if (x > l + w - m) to = x - w * 0.18
    else if (x < l + m) to = x - w * 0.82
    else return
    to = clamp(Math.round(to), 0, max)
    if (to === l) return
    if (scrollTween) scrollTween.kill()
    if (reduced || instant) {
      goal = null
      view.scrollLeft = to
      return
    }
    goal = to
    scrollTween = gsap.to(view, {
      scrollLeft: to,
      duration: 0.45,
      ease: 'power2.inOut',
      onComplete: () => {
        goal = null
        scrollTween = null
      },
    })
  }
  const letGo = () => {
    hands = performance.now() + 1600
    if (scrollTween) scrollTween.kill()
    scrollTween = null
    goal = null
  }

  // ───────────── the cut line ─────────────

  function showCut(g, f) {
    hover = { track: g.track, f }
    cutEl.style.setProperty('--f', f)
    cutEl.style.setProperty('--r', g.track)
    flag.textContent = tc(f)
    cutEl.classList.toggle('is-dead', f - g.start <= EDGE || g.start + g.len - f <= EDGE)
    cutEl.classList.toggle('is-snap', aligned(f, g.track))
    cutEl.classList.add('is-on')
    if (!flagW) {
      flagW = flag.offsetWidth + 2
      labelW = labels[0].offsetWidth
    }
    const x = f * ppf // px from frame 0
    const flip = over.offsetLeft + x - view.scrollLeft > view.clientWidth - flagW - 4
    cutEl.classList.toggle('is-flip', flip)
    // the flag sits on the ruler: take away the labels it would land on
    const a = flip ? x - flagW : x
    for (let i = 0; i < labels.length; i++) {
      const l = i * FPS * ppf + 5
      labels[i].classList.toggle('is-under', l < a + flagW + 4 && l + labelW > a - 4)
    }
  }
  // Is frame f on the playhead, or on an edit point of another track?
  const aligned = (f, track) => (!playing && f === frame) || now().segs.some((o) => o.track !== track && (o.start === f || o.start + o.len === f))
  // The blade is magnetic, like every editor's: within a few px it takes the playhead or an edit
  // point on another track, so cuts can be lined up through the tracks by hand.
  function magnet(f, g) {
    let best = f
    let reach = 5 / ppf + 1e-6
    const pull = (c) => {
      if (c - g.start <= EDGE || g.start + g.len - c <= EDGE) return
      const d = Math.abs(c - f)
      if (d < reach) {
        reach = d
        best = c
      }
    }
    if (!playing) pull(frame)
    for (const o of now().segs) {
      if (o.track === g.track) continue
      pull(o.start)
      pull(o.start + o.len)
    }
    return best
  }
  function hideCut() {
    if (!hover) return
    hover = null
    cutEl.classList.remove('is-on')
    for (const l of labels) l.classList.remove('is-under')
  }
  // the timeline changed under a pointer that did not move: re-read what the line is resting on
  function aimAgain() {
    if (!hover) return
    if (tool !== 'blade') return hideCut()
    const { track, f } = hover
    const resting = now().segs.filter((g) => g.track === track && g.start <= f && f <= g.start + g.len)
    if (!resting.length) return hideCut()
    showCut(resting.find((g) => f - g.start > EDGE && g.start + g.len - f > EDGE) || resting[0], f)
  }
  const recAt = (target) => {
    const el = target instanceof Element ? target.closest('.blade__clip') : null
    return el && !el.classList.contains('is-ghost') ? recs.get(Number(el.dataset.id)) : null
  }

  // ───────────── edits ─────────────

  function commit(next) {
    history = history.slice(0, at + 1)
    history.push(next)
    if (history.length > MAX_STATES) history.shift()
    at = history.length - 1
  }

  // Cut every seg in `targets` at frame f. Returns how many were cut.
  function cut(targets, f) {
    const s = now()
    const hit = targets.filter((g) => f - g.start > EDGE && g.start + g.len - f > EDGE)
    if (!hit.length) {
      say(targets.length ? 'Too close to an edge. That’s a trim, not a cut.' : 'Nothing under the playhead. Nothing cut.')
      return 0
    }
    const segs = []
    for (const g of s.segs) {
      if (!hit.includes(g)) {
        segs.push(g)
        continue
      }
      const head = f - g.start
      segs.push({ ...g, len: head }, { ...g, id: ++uid, start: f, len: g.len - head, src: g.src + head })
    }
    const next = { segs, cuts: s.cuts + hit.length, act: { type: 'cut', frame: f, tracks: hit.map((g) => g.track) } }
    commit(next)
    render(s, next, 1)
    sfx('cut')
    say(hit.length === 1 ? `Cut ${TRACKS[hit[0].track].id} at ${tc(f)}.` : `Cut ${hit.length} clips at ${tc(f)}.`)
    emit()
    return hit.length
  }
  const under = (f) => now().segs.filter((g) => g.start <= f && f <= g.start + g.len)
  const cutAtPlayhead = () => cut(under(frame), frame)

  // Remove one seg; everything to its right on the same track ripples left. Returns the id to focus next.
  function remove(g) {
    const s = now()
    const end = g.start + g.len
    const moved = s.segs.some((o) => o.track === g.track && o.start >= end)
    const segs = s.segs.filter((o) => o.id !== g.id).map((o) => (o.track === g.track && o.start >= end ? { ...o, start: o.start - g.len } : o))
    const next = { segs, cuts: s.cuts, act: { type: 'del', id: g.id, track: g.track } }
    commit(next)
    render(s, next, 1)
    sfx('tock')
    say(!segs.length ? '0 clips. Undo still works.' : `Removed ${span(g.len)} from ${TRACKS[g.track].id}.${moved ? ' The rest closed up.' : ''}`)
    emit()
    const same = segs.filter((o) => o.track === g.track)
    const heir = same.find((o) => o.start >= g.start) || same[same.length - 1] || segs[0]
    return heir ? heir.id : null
  }

  function step(dir) {
    const to = at + dir
    if (to < 0 || to >= history.length) {
      say(dir < 0 ? 'Nothing to undo. This is where it started.' : 'Nothing to redo. This is the present.')
      return false
    }
    const prev = now()
    at = to
    render(prev, now(), dir)
    sfx(dir < 0 ? 'tick' : 'tock')
    say(dir < 0 ? `Undo. Back to ${at + 1} / ${history.length}.` : `Redo. Forward to ${at + 1} / ${history.length}.`)
    emit()
    return true
  }

  function reset() {
    const prev = now()
    history = [origin]
    at = 0
    render(prev, origin, 0)
    say(TOOL_SAY[tool])
    emit()
  }

  function setTool(name) {
    if (name !== 'blade' && name !== 'select') return
    if (name !== tool) {
      tool = name
      fig.dataset.tool = name
      for (const b of picks) b.setAttribute('aria-pressed', String(b.dataset.pick === name))
      recs.forEach((r) => {
        r.el.tabIndex = name === 'select' ? 0 : -1
      })
      hideCut()
      sfx('tick')
    }
    say(TOOL_SAY[name])
  }

  // ───────────── focus ─────────────

  const focusScrub = () => {
    byPointer = true
    try {
      scrub.focus({ preventScroll: true })
    } catch {
      /* not focusable right now */
    }
    byPointer = false
  }
  const focusClip = (id) => {
    const rec = id == null ? null : recs.get(id)
    if (rec) rec.el.focus({ preventScroll: true })
    else scrub.focus({ preventScroll: true })
  }
  on(scrub, 'focus', () => tl.classList.toggle('is-kbd', !byPointer && scrub.matches(':focus-visible')))
  on(scrub, 'blur', () => tl.classList.remove('is-kbd'))
  on(scrub, 'input', () => seek(Number(scrub.value)))

  // ───────────── pointer ─────────────

  const aim = (e) => {
    if (scrubbing) return
    if (tool !== 'blade' || e.pointerType === 'touch') return hideCut()
    const rec = recAt(e.target)
    if (!rec) return hideCut()
    const g = rec.g
    showCut(g, magnet(clamp(frameAt(e.clientX), g.start, g.start + g.len), g))
  }
  on(view, 'pointermove', aim)
  on(view, 'pointerdown', aim) // a press that arrives without a move (a pen, a script) still gets its line
  on(view, 'pointerleave', hideCut)
  on(view, 'wheel', letGo, { passive: true })
  on(view, 'touchstart', letGo, { passive: true })

  on(view, 'click', (e) => {
    const rec = recAt(e.target)
    if (!rec) return
    const g = rec.g
    const key = e.detail === 0 // activated from a keyboard or a screen reader
    const t = performance.now()
    if (tool === 'blade') {
      if (key) {
        if (g.start <= frame && frame <= g.start + g.len) cut([g], frame)
        else say('The playhead isn’t on that clip.')
        return
      }
      const f = magnet(clamp(frameAt(e.clientX), g.start, g.start + g.len), g)
      if (t - lastCut.t < 320 && Math.abs(f - lastCut.f) <= EDGE) return // the second half of a double-click
      if (cut([g], f)) lastCut = { t, f }
      focusScrub()
      return
    }
    if (!key && t - lastRemove < 260) return // do not let a double-click take the neighbour too
    const heir = remove(g)
    if (key) focusClip(heir)
    else {
      lastRemove = t
      focusScrub()
    }
  })
  // a press that lands on no clip (between two, on a track head) takes the keys with it all the same
  on(tl, 'click', (e) => {
    if (e.detail > 0) focusScrub()
  })

  // the ruler scrubs
  on(ruler, 'pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    scrubbing = true
    try {
      ruler.setPointerCapture(e.pointerId)
    } catch {
      /* capture is a nicety */
    }
    hideCut()
    tl.classList.remove('is-kbd')
    seek(frameAt(e.clientX), { follow: false })
    focusScrub()
    e.preventDefault()
  })
  on(ruler, 'pointermove', (e) => {
    if (scrubbing) seek(frameAt(e.clientX), { follow: false })
  })
  const endScrub = () => {
    scrubbing = false
  }
  on(ruler, 'pointerup', endScrub)
  on(ruler, 'pointercancel', endScrub)
  on(ruler, 'lostpointercapture', endScrub)

  // buttons
  on(fig, 'click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('button.btn') : null
    if (!btn || !fig.contains(btn)) return
    if (btn.dataset.act === 'play') toggle()
    else if (btn.dataset.act === 'undo') step(-1)
    else if (btn.dataset.act === 'redo') step(1)
    else if (btn.dataset.pick) setTool(btn.dataset.pick)
    // a mouse click should not leave Space and Enter bound to the button it happened to land on
    if (e.detail > 0) focusScrub()
  })
  on(fig, 'pointerdown', () => tl.classList.remove('is-kbd'), { capture: true })

  // ───────────── keyboard ─────────────

  // Shortcuts are live only while focus is inside the figure. A pointer that merely rests on it
  // takes nothing from the page: Space still pages down and single letters stay the page's own.
  // Pointer work in the timeline and on the buttons leaves focus on the scrubber, so a mouse has
  // the keys after one click. They never fire while the visitor is typing.
  const armed = () => fig.contains(document.activeElement)
  const eat = (e) => {
    e.preventDefault()
    e.stopPropagation()
  }
  on(
    document,
    'keydown',
    (e) => {
      if (dead || e.defaultPrevented || e.isComposing || !armed()) return
      const t = e.target instanceof Element ? e.target : null
      if (isTyping(t) || isTyping(document.activeElement)) return
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const mod = e.metaKey || e.ctrlKey
      const clipRec = t ? recAt(t) : null
      // on one of the figure's own buttons, Space and Enter belong to that button
      const onControl = !clipRec && !!t && !!t.closest('button, a[href]')
      const kbd = () => {
        if (document.activeElement === scrub) tl.classList.add('is-kbd')
      }

      if (mod && !e.altKey && k === 'z') {
        eat(e)
        step(e.shiftKey ? 1 : -1)
        return
      }
      if (mod && !e.altKey && !e.shiftKey && k === 'y') {
        eat(e)
        step(1)
        return
      }
      if (mod || e.altKey) return

      if (k === ' ' || k === 'Spacebar') {
        if (onControl) return
        eat(e)
        if (!e.repeat) toggle()
      } else if (k === 'ArrowLeft' || k === 'ArrowRight') {
        eat(e)
        kbd()
        hands = 0
        seek(frame + (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? NUDGE : 1))
        if (!taught && !e.shiftKey) say(`One frame. Hold Shift for ${NUDGE}.`)
        taught = true
      } else if (k === 'Home' || k === 'End') {
        eat(e)
        kbd()
        hands = 0
        seek(k === 'Home' ? 0 : Math.min(LAST, seqEnd()))
      } else if (k === 'Enter') {
        if (onControl) return
        eat(e)
        if (e.repeat) return
        kbd()
        if (tool === 'blade') cutAtPlayhead()
        else if (clipRec) focusClip(remove(clipRec.g))
        else say('Select. Focus a clip, then press Delete.')
      } else if (k === 'c') {
        eat(e)
        if (e.repeat) return
        if (tool === 'blade') cutAtPlayhead()
        else setTool('blade')
      } else if (k === 'v') {
        eat(e)
        if (!e.repeat) setTool('select')
      } else if (k === 'Delete' || k === 'Backspace') {
        eat(e)
        if (e.repeat) return
        if (tool !== 'select') say('Delete belongs to Select. Press V.')
        else if (clipRec) focusClip(remove(clipRec.g))
        else say('Select. Focus a clip, then press Delete.')
      }
    },
    { capture: true },
  )
  // a focused clip is a button; keep its Space for the transport in every browser
  on(fig, 'keyup', (e) => {
    if ((e.key === ' ' || e.key === 'Spacebar') && recAt(e.target)) e.preventDefault()
  })

  // ───────────── first paint, intro, visibility ─────────────

  readTokens()
  measure()
  gsap.set(lines[1], { autoAlpha: 0 })
  for (const g of now().segs) {
    const rec = makeRec(g)
    recs.set(g.id, rec)
    paint(rec)
    lanes[g.track].insertBefore(rec.el, sparks[g.track])
  }
  paintStats()
  paintHistory()
  paintTransport()
  msg.textContent = TOOL_SAY.blade

  function intro() {
    if (introDone) return
    introDone = true
    fig.classList.remove('is-pre')
    if (reduced) return
    const els = now().segs.map((g) => recs.get(g.id).el)
    keep(clipFx, gsap.fromTo(els, { scaleX: 1.5, opacity: 0 }, { scaleX: 1, opacity: 1, duration: 0.7, ease: 'expo.out', stagger: 0.07, transformOrigin: '0% 50%', clearProps: 'transform,transformOrigin,opacity' }))
    const p = { f: 0 }
    introTween = gsap.to(p, { f: START, duration: 0.7, delay: 0.2, ease: 'power2.inOut', onUpdate: () => setFrame(p.f), onComplete: () => (introTween = null) })
  }

  let io = null
  if (reduced) introDone = true
  else fig.classList.add('is-pre')
  setFrame(reduced ? START : 0)
  if (typeof IntersectionObserver === 'function') {
    // Watch the timeline, not the figure: the clips should arrive when they can be seen arriving.
    // The ratio is read by hand because browsers disagree on what isIntersecting means below a threshold.
    io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) {
            if (playing) pause() // nobody is watching
            // and nobody is editing. One click leaves focus on the scrubber, which cannot be seen:
            // kept there, it would take Space, the arrows, Home and End from the rest of the page.
            const a = document.activeElement
            if (a && fig.contains(a)) a.blur()
          } else if (en.intersectionRatio >= 0.4) intro()
        }
      },
      { threshold: [0, 0.4] },
    )
    io.observe(tl)
  } else intro()
  // never leave the clips waiting on an observer: a pointer or a focus is proof enough of a visitor
  on(fig, 'pointerenter', intro)
  on(fig, 'focusin', intro)
  document.fonts?.ready?.then(() => {
    flagW = 0
  })

  // ───────────── teardown ─────────────

  function destroy() {
    if (dead) return
    dead = true
    ac.abort()
    ro?.disconnect()
    io?.disconnect()
    gsap.ticker.remove(tick)
    killIntro()
    if (scrollTween) scrollTween.kill()
    for (const t of [...clipFx, ...fx]) t.kill()
    clipFx.clear()
    fx.clear()
    gsap.killTweensOf([msg, ...lines, ...fig.querySelectorAll('.blade__clip, .blade__name, .blade__spark, .blade__seam')])
    recs.clear()
    fig.remove()
  }

  return {
    el: fig,
    destroy,
    play,
    pause,
    toggle,
    seek: (f) => seek(f),
    setTool,
    cut: (f = frame) => {
      const n = clamp(Math.round(f), 0, TOTAL)
      return cut(under(n), n)
    },
    undo: () => step(-1),
    redo: () => step(1),
    reset,
    get state() {
      const s = now()
      return {
        tool,
        frame,
        timecode: tc(Math.max(0, frame)),
        playing,
        cuts: s.cuts,
        clips: s.segs.length,
        history: { index: at + 1, length: history.length },
        sequenceEnd: seqEnd(),
        segments: s.segs.map((g) => ({ id: g.id, track: TRACKS[g.track].id, name: g.name, start: g.start, len: g.len, src: g.src })),
      }
    },
  }
}
