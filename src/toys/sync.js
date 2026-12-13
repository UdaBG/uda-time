import './sync.css'

// Fig. 3 — Two timelines, reconciled.
//
// An offline-first terminal (local SQLite) and its cloud (PostgreSQL), drawn as two
// lines on a strip of chart paper. In sync they run together. Pull the plug and they
// bow apart; reconnect and every event that exists on one side only crosses to the
// other, oldest first, until both sides hold the same history.
//
// The paper is fed by events, not by a clock: its x axis is logical time. Nothing
// moves unless the visitor does something.

const NS = 'http://www.w3.org/2000/svg'
let made = 0

/* ---- strip geometry, px ---- */
const H = 86 // strip height
const MID = 36 // the axis both lines hug
const G_ON = 3 // distance between the lines in sync, center to center
const G_OFF = 33 // distance when partitioned
const BOW = 38 // paper it takes the lines to part
const TICK = 9 // an event, on the line of the side that created it
const STUB = 5 // the same event, arriving on the other line
const PIN = 2.25 // the head on a tick: hollow = one side only, solid = both
const STEP = 10 // paper fed while one event crosses online
const SLOT = 16 // paper fed per event while partitioned
const PAD = 12 // quiet paper after something happened
const LACE = 12 // paper per crossing while reconciling
const LEAD = 6 // paper between reconnecting and the first crossing
const GRAD = 6 // ruler graduation

/* ---- timing, s ---- */
const LATENCY = 0.5 // online: one side to the other
const DRAIN = 0.22 // reconciling: between crossings
const SHAKE = 0.34 // reconnecting: before the first crossing

/* ---- sample data, and the figure says so on its face ---- */
const TABLES = [2, 9, 5, 3, 8, 6, 1, 4, 7]
const BILLS = [1450, 4800, 2300, 6120, 1950, 2750, 3900, 5200, 1200, 3350]
const MENU = [
  ['Hoppers', 180],
  ['Fried rice', 1400],
  ['Lime juice', 450],
  ['Watalappan', 520],
  ['Egg roti', 380],
  ['Iced coffee', 650],
  ['Lamprais', 1850],
  ['Kottu', 1300],
]
const LAPS = 6 // a price goes up 50 a lap and starts over before it would gain a digit
// money is written as Figs. 2 and 4 write it: thousands grouped, two decimals
const LKR = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const lkr = (n) => 'LKR ' + LKR.format(n)
const money = (s) => s.replace('LKR ', '<span class="sync__cur">LKR </span>')

// The widest price row there can ever be, and the longest name. The figure sets these
// (and the widest order) in type it never shows, and measures them, to know what its
// lanes can hold: the type scale belongs to the site, not to this file.
const WIDEST = MENU.map(([name, price]) => [name, lkr(price + (LAPS - 1) * 50)]).sort((a, b) => b[0].length + b[1].length - a[0].length - a[1].length)[0]
const LONGEST = MENU.map(([name]) => name).sort((a, b) => b.length - a.length)[0]

// The mono face ships without a right arrow, so all three are drawn.
const ARW = {
  up: '<svg class="sync__arw" viewBox="0 0 7 9" aria-hidden="true" focusable="false"><path d="M3.5 8.5V1M.5 4l3-3 3 3"/></svg>',
  down: '<svg class="sync__arw" viewBox="0 0 7 9" aria-hidden="true" focusable="false"><path d="M3.5.5V8M.5 5l3 3 3-3"/></svg>',
  right: '<svg class="sync__arw sync__arw--r" viewBox="0 0 10 7" aria-hidden="true" focusable="false"><path d="M.5 3.5H9M6 .5l3 3-3 3"/></svg>',
}
const HEAD = {
  open: '<svg class="sync__k" viewBox="0 0 7 7" aria-hidden="true" focusable="false"><circle cx="3.5" cy="3.5" r="2.25"/></svg>',
  done: '<svg class="sync__k is-done" viewBox="0 0 7 7" aria-hidden="true" focusable="false"><circle cx="3.5" cy="3.5" r="2.25"/></svg>',
}

const LINES = {
  idle: 'Online. One history, kept in two places.',
  off: 'Offline. The terminal hasn’t noticed.',
  sync: 'Reconnected. Comparing notes.',
  done: 'Two timelines. One history again.',
  none: 'Reconnected. Nothing to reconcile.',
}

const el = (tag, cls, html) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (html != null) n.innerHTML = html
  return n
}
const svg = (tag, attrs) => {
  const n = document.createElementNS(NS, tag)
  for (const k in attrs) n.setAttribute(k, attrs[k])
  return n
}
const r2 = (v) => Math.round(v * 100) / 100
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

export function mount(root, ctx = {}) {
  const gsap = ctx.gsap
  if (!root || !gsap) throw new Error('sync: mount(root, ctx) needs a root element and ctx.gsap')

  const reduced = !!ctx.reduced
  const uid = ++made
  const ac = new AbortController()
  const listen = (target, type, fn) => target.addEventListener(type, fn, { signal: ac.signal })
  const sfx = (name) => {
    try {
      ctx.sfx?.(name)
    } catch {
      /* sound is never worth an exception */
    }
  }

  /* ------------------------------------------------- time, kept on a leash */

  // Every tween and every delayed call made here is on file, so destroy() can
  // stop them outright instead of hoping a selector still finds their targets.
  let dead = false
  const tweens = new Set()
  const calls = new Set()

  const play = (target, vars, from) => {
    const done = vars.onComplete
    const t = from ? gsap.fromTo(target, from, vars) : gsap.to(target, vars)
    const drop = () => tweens.delete(t)
    tweens.add(t)
    t.eventCallback('onInterrupt', drop)
    t.eventCallback('onComplete', () => {
      drop()
      if (!dead) done?.()
    })
    return t
  }
  const later = (sec, fn) => {
    const c = gsap.delayedCall(sec, () => {
      calls.delete(c)
      if (!dead) fn()
    })
    calls.add(c)
    return c
  }
  const cancel = (c) => {
    if (!c) return
    c.kill()
    calls.delete(c)
  }

  // The house move: things arrive stretched and settle, and leave by stretching out.
  const arrive = (node, dur = 0.6) => {
    if (reduced) return
    play(node, { scaleX: 1, opacity: 1, duration: dur, ease: 'expo.out', overwrite: true, clearProps: 'transform,opacity' }, { scaleX: 1.5, opacity: 0 })
  }
  const leave = (node, done, dur = 0.3) => {
    if (reduced) return done()
    play(node, { scaleX: 1.5, opacity: 0, duration: dur, ease: 'power2.in', overwrite: true, onComplete: done })
  }

  /* ------------------------------------------------------------------ DOM */

  const lane = (key, label, name) => `
        <div class="sync__lane sync__lane--${key}" role="group" aria-label="${label}">
          <div class="sync__head">
            <span class="sync__sw" aria-hidden="true"></span>
            <span class="sync__name t-label">${name}</span>
            <span class="sync__clock t-data" data-r="clock-${key}"></span>
          </div>
          <div class="sync__list">
            <div class="sync__rules" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
            <ol class="sync__rows" data-r="rows-${key}"></ol>
          </div>
        </div>`

  // a row, a lane head and a readout at their fullest, set where nobody sees them (see fit())
  const PENDING = `Pending ${ARW.up}`
  const sample = (key, tx) =>
    `<span class="sync__row-in t-data" data-r="sz-${key}"><span class="sync__tx">${tx}</span><span class="sync__cell t-label is-wait">${PENDING}</span></span>`

  const fig = el('div', 'fig sync')
  fig.setAttribute('role', 'group')
  fig.setAttribute('aria-labelledby', `sync-title-${uid}`)
  fig.innerHTML = `
    <div class="fig__bar">
      <span class="t-label" id="sync-title-${uid}">Fig. 3 — Two timelines, reconciled.</span>
      <span class="sync__status t-label"><span class="led is-ok" data-r="led"></span><span class="sync__status-tx" data-r="status"></span></span>
    </div>
    <div class="fig__body">
      <div class="sync__strip" data-r="strip">
        <svg class="sync__svg" data-r="svg" role="img" aria-label="" focusable="false">
          <defs><clipPath id="sync-clip-${uid}"><rect data-r="clip" x="0" y="0" width="0" height="${H}"/></clipPath></defs>
          <g clip-path="url(#sync-clip-${uid})" aria-hidden="true">
            <g data-r="paper">
              <path class="sync__ruler" data-r="ruler"/>
              <g class="sync__hair" data-r="hair"><path/><circle r="5.25"/></g>
              <g data-r="ink"></g>
              <path class="sync__ln sync__ln--c" data-r="ln-c"/>
              <path class="sync__ln sync__ln--t" data-r="ln-t"/>
            </g>
          </g>
          <g aria-hidden="true">
            <path class="sync__now" data-r="now"/>
            <rect class="sync__nib sync__nib--c" data-r="nib-c" width="3" height="3"/>
            <rect class="sync__nib sync__nib--t" data-r="nib-t" width="3" height="3"/>
            <text class="sync__lbl sync__lbl--c t-label" data-r="lbl-c">CLOUD</text>
            <text class="sync__lbl sync__lbl--t t-label" data-r="lbl-t">TERMINAL</text>
            <text class="sync__lbl t-label" data-r="lbl-now">NOW</text>
          </g>
        </svg>
      </div>
      <div class="sync__cap">
        <p class="sync__line" data-r="line"></p>
        <p class="sync__key t-label" data-r="key">
          <span class="sync__key-a">
            <span>${HEAD.open}<span class="sr-only">Hollow head: </span>On one side</span>
            <span>${HEAD.done}<span class="sr-only">Solid head: </span>On both</span>
          </span>
          <span class="sync__key-b" data-r="read" aria-hidden="true"></span>
        </p>
      </div>
      <div class="sync__lanes" data-r="lanes">${lane('t', 'Terminal, SQLite, local', 'Terminal · SQLite<span class="sync__name-x"> (local)</span>')}
        <div class="sync__link" aria-hidden="true">
          <span class="sync__cable" data-r="cable">
            <span class="sync__wire" data-r="wire"></span>
            <svg class="sync__plug" viewBox="0 0 30 15" width="30" height="15" focusable="false">
              <g data-r="plug"><path class="sync__plug-w" d="M0 7.5H6.5"/><path d="M6.5 3.5h6v8h-6zM12.5 5.5h5M12.5 9.5h5"/></g>
              <path d="M17.5 2.5h6v10h-6z"/><path class="sync__plug-w" d="M23.5 7.5H30"/>
            </svg>
            <span class="sync__wire"></span>
            <span class="sync__flow" data-r="flow"></span>
          </span>
        </div>${lane('c', 'Cloud, PostgreSQL', 'Cloud · PostgreSQL')}
      </div>
      <div class="sync__sizer" aria-hidden="true">
        <span class="t-label" data-r="sz-tag">${PENDING}</span>
        ${sample('full-t', '<span>Order #888</span><span><i>·</i>Table 8</span><i>·</i><span>LKR 8,888.00</span>')}
        ${sample('full-c', `<span>Menu<i>·</i></span><span>${WIDEST[0]}</span>${ARW.right}<span>${WIDEST[1]}</span>`)}
        ${sample('tight-t', '<span>Order #888</span><i>·</i><span>LKR 8,888.00</span>')}
        ${sample('tight-c', `<span>${WIDEST[0]}</span>${ARW.right}<span>${WIDEST[1]}</span>`)}
        <span class="sync__head" data-r="sz-head"><span class="sync__sw"></span><span class="sync__name t-label">Terminal · SQLite (local)</span><span class="sync__clock t-data">v888<span class="sync__ahead">+88</span></span></span>
        <span class="sync__line" data-r="sz-line">${Object.values(LINES).join('<br>')}</span>
        <span class="sync__key-b t-label" data-r="sz-read">${HEAD.done}<b>Menu · ${LONGEST}</b><i>·</i>88:88:88<i>·</i>On both<i>·</i><span class="sync__lc">v888</span></span>
      </div>
      <p class="sr-only" role="status" aria-live="polite" data-r="live"></p>
    </div>
    <div class="fig__foot">
      <div class="sync__ctl">
        <button class="btn sync__tgl" type="button" data-r="tgl"><span class="sync__tgl-in"><span data-r="tgl-a">Pull the plug</span><span class="is-out" aria-hidden="true" data-r="tgl-b">Reconnect</span></span></button>
        <button class="btn" type="button" data-r="order">Take an order</button>
        <button class="btn" type="button" data-r="price">Change a price in the cloud</button>
      </div>
      <span class="t-label">Sample data</span>
    </div>`
  root.append(fig)

  const $ = (name) => fig.querySelector(`[data-r="${name}"]`)
  const strip = $('strip')
  const svgEl = $('svg')
  const clip = $('clip')
  const paper = $('paper')
  const ruler = $('ruler')
  const hair = $('hair')
  const ink = $('ink')
  const lnC = $('ln-c')
  const lnT = $('ln-t')
  const nowLn = $('now')
  const nibC = $('nib-c')
  const nibT = $('nib-t')
  const lblC = $('lbl-c')
  const lblT = $('lbl-t')
  const lblNow = $('lbl-now')
  const lineEl = $('line')
  const keyEl = $('key')
  const readEl = $('read')
  const lanesEl = $('lanes')
  const led = $('led')
  const statusEl = $('status')
  const live = $('live')
  const cable = $('cable')
  const wire = $('wire')
  const plug = $('plug')
  const flow = $('flow')
  const tgl = $('tgl')
  const tglA = $('tgl-a')
  const tglB = $('tgl-b')
  const capEl = fig.querySelector('.sync__cap')
  const headEl = fig.querySelector('.sync__head')
  const sz = {
    tag: $('sz-tag'),
    full: [$('sz-full-t'), $('sz-full-c')],
    tight: [$('sz-tight-t'), $('sz-tight-c')],
    head: $('sz-head'),
    line: $('sz-line'),
    read: $('sz-read'),
  }

  /* ---------------------------------------------------------------- state */

  let linkUp = true
  let phase = 'online' // 'online' | 'offline' | 'syncing'
  let job = null // the reconcile in progress
  let merged = 0 // events merged by the last reconcile
  let note = 'idle' // which line of prose is up
  let seq = 0
  let orderNo = 116
  let orderIx = 0
  let priceIx = 0
  let agreed = 40 // the last version both sides hold; an event gets its number when it is on both
  const open = [] // events that exist on one side only, oldest first

  const makeLane = (key) => ({ key, ol: $(`rows-${key}`), clockEl: $(`clock-${key}`), list: [], trimmed: false, rows: new Map(), clock: '' })
  const lanes = { t: makeLane('t'), c: makeLane('c') }
  const other = (o) => (o === 't' ? 'c' : 't')
  const waiting = (o) => open.reduce((n, ev) => n + (ev.o === o ? 1 : 0), 0)

  /* ---------------------------------------------------------------- strip */

  const view = { feed: 0 } // paper position under the pen
  let cursor = 0 // where the next mark goes; never behind the pen
  let penX = 0
  let base = G_ON // gap left of the first segment still on file
  const segs = [] // { x0, x1, a, b, cut? } : the gap eases from a to b between x0 and x1
  const inkLog = [] // { x, node, ev } in paper order, so the left edge can be swept

  // Distance between the two lines at paper position x. The bows are cubic Béziers
  // with their handles on the thirds, which makes x linear in t and y an exact
  // smoothstep: a mark can be set on a curve without solving for it.
  function gapAt(x) {
    for (let i = segs.length - 1; i >= 0; i--) {
      const s = segs[i]
      if (x < s.x0) continue
      if (x >= s.x1) return s.b
      const t = (x - s.x0) / (s.x1 - s.x0)
      return s.a + (s.b - s.a) * t * t * (3 - 2 * t)
    }
    return base
  }
  const yOf = (o, x) => MID + ((o === 't' ? 1 : -1) * gapAt(x)) / 2

  function bow(x0, x1, to) {
    const a = gapAt(x0)
    const last = segs[segs.length - 1]
    if (last && x0 < last.x1) last.cut = x0
    segs.push({ x0, x1, a, b: to })
  }

  function linePath(sign, from, to) {
    const y = (g) => r2(MID + (sign * g) / 2)
    const pt = (p) => `${r2(p[0])} ${r2(p[1])}`
    let d = `M${from} ${y(base)}`
    for (const s of segs) {
      const w = s.x1 - s.x0
      const p = [
        [s.x0, y(s.a)],
        [s.x0 + w / 3, y(s.a)],
        [s.x1 - w / 3, y(s.b)],
        [s.x1, y(s.b)],
      ]
      d += `H${s.x0}`
      if (s.cut != null && s.cut < s.x1) {
        // the plug was pulled before this bow finished: keep only the part that was drawn
        const t = (s.cut - s.x0) / w
        const mix = (a, b) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
        const q1 = mix(p[0], p[1])
        const q2 = mix(p[1], p[2])
        const q3 = mix(p[2], p[3])
        const s1 = mix(q1, q2)
        const s2 = mix(q2, q3)
        d += `C${pt(q1)} ${pt(s1)} ${pt(mix(s1, s2))}`
      } else {
        d += `C${pt(p[1])} ${pt(p[2])} ${pt(p[3])}`
      }
    }
    return d + `H${to}`
  }

  // sweep what has left the paper, then redraw the two lines and the ruler
  function tidy() {
    const left = Math.floor(Math.min(view.feed, cursor) - (penX || 900) - 48)
    while (inkLog.length && inkLog[0].x < left) {
      const it = inkLog.shift()
      it.node.remove()
      if (it.ev && it.ev === hot) hair.classList.remove('is-on')
    }
    while (segs.length && (segs[0].cut ?? segs[0].x1) < left) {
      const s = segs.shift()
      base = s.cut != null && segs.length ? segs[0].a : s.b
    }
    const to = Math.ceil(cursor + 1200)
    lnC.setAttribute('d', linePath(-1, left, to))
    lnT.setAttribute('d', linePath(1, left, to))
    let d = ''
    for (let x = Math.floor(left / GRAD) * GRAD; x <= cursor + GRAD; x += GRAD) d += `M${x + 0.5} ${H}v${x % (GRAD * 5) === 0 ? -6 : -3}`
    ruler.setAttribute('d', d)
  }

  function draw() {
    const f = view.feed
    paper.setAttribute('transform', `translate(${r2(penX - f)} 0)`)
    const g = gapAt(f)
    nibC.setAttribute('y', r2(MID - g / 2 - 1.5))
    nibT.setAttribute('y', r2(MID + g / 2 - 1.5))
  }

  function feedTo(dur, ease) {
    tidy()
    if (reduced) {
      view.feed = cursor
      draw()
      return
    }
    play(view, { feed: cursor, duration: dur, ease, overwrite: true, onUpdate: draw })
  }

  // What the lanes and the caption can hold is measured, never assumed: the type scale
  // is the site's and can change under this figure. Whatever is dropped for want of
  // room comes back when there is room again.
  function fit() {
    // Used widths, in layout px and to the fraction. Not bounding boxes: those stretch with
    // any ancestor that is mid-transform (a chapter arriving), and would be measured wrong.
    const w = (node) => parseFloat(getComputedStyle(node).width) || 0
    const rowW = w(lanes.t.ol)
    const capW = w(capEl)
    if (!rowW || !capW) return
    const fits = (nodes, room) => nodes.every((n) => w(n) <= room)
    // every row keeps room for the widest thing its cell will ever say, so no row reflows
    fig.style.setProperty('--cell-w', `${Math.ceil(w(sz.tag))}px`)
    const tight = !fits(sz.full, rowW)
    fig.classList.toggle('is-tight', tight) // rows drop the table, and the word "Menu"
    fig.classList.toggle('is-tighter', tight && !fits(sz.tight, rowW)) // then the currency
    fig.classList.toggle('is-terse', w(sz.head) > w(headEl)) // the lane drops "(local)"
    const read = w(sz.read)
    const gap = parseFloat(getComputedStyle(capEl).columnGap) || 24
    const roomy = w(sz.line) + gap + read <= capW
    fig.classList.toggle('is-roomy', roomy) // the key moves up beside the line
    fig.classList.toggle('is-brief', !roomy && read > capW) // the readout drops the time
  }

  // how wide a word came out. WebKit's getComputedTextLength() leaves the letter-spacing out,
  // which put the last letter of the widest label over the edge; its box has it.
  const textW = (t) => Math.max(t.getComputedTextLength(), t.getBBox().width)

  let capDy = 3.5 // from a label's baseline to the middle of its capitals
  function layout() {
    const w = Math.round(strip.clientWidth)
    if (!w) return
    fit()
    let lw = 0
    for (const t of [lblC, lblT, lblNow]) {
      try {
        lw = Math.max(lw, textW(t))
      } catch {
        /* not rendered yet */
      }
    }
    penX = w - Math.ceil(lw || 58) - 10
    clip.setAttribute('width', penX + 1)
    nowLn.setAttribute('d', `M${penX + 0.5} 0V${H}`)
    nibC.setAttribute('x', penX - 1)
    nibT.setAttribute('x', penX - 1)
    for (const t of [lblC, lblT, lblNow]) t.setAttribute('x', penX + 9)
    // the labels mark the two lanes; a line only reaches its label when it is on its own
    capDy = (parseFloat(getComputedStyle(lblNow).fontSize) || 10) * 0.35
    lblC.setAttribute('y', r2(MID - G_OFF / 2 + capDy))
    lblT.setAttribute('y', r2(MID + G_OFF / 2 + capDy))
    lblNow.setAttribute('y', H - 1)
    tidy()
    draw()
  }

  const log = (x, node, ev = null) => {
    ink.append(node)
    inkLog.push({ x, node, ev })
    return node
  }
  const scribe = (node, len) => {
    if (reduced) return
    play(node, { strokeDashoffset: 0, duration: 0.3, ease: 'expo.out', clearProps: 'strokeDasharray,strokeDashoffset' }, { strokeDasharray: len, strokeDashoffset: len })
  }

  // an event, where and when it was created
  function inkMark(ev, x, quiet) {
    const d = ev.o === 't' ? 1 : -1
    const y1 = yOf(ev.o, x) + d * 0.5
    const y2 = y1 + d * TICK
    const cy = r2(y2 + d * (PIN + 0.5))
    const g = svg('g', { class: `sync__mk sync__mk--${ev.o}` })
    const tick = svg('path', { d: `M${x + 0.5} ${r2(y1)}V${r2(y2)}` })
    const pin = svg('circle', { class: 'sync__pin', cx: x + 0.5, cy, r: PIN })
    g.append(tick, pin)
    log(x, g, ev)
    ev.mark = { x, g, pin, cy }
    if (quiet || reduced) return
    scribe(tick, TICK)
    play(pin, { opacity: 1, duration: 0.25, delay: 0.12, ease: 'power2.out', clearProps: 'opacity' }, { opacity: 0 })
  }

  // the stroke that carries it across, from its own line at a to the other line at b
  function inkLace(ev, a, b) {
    return log(
      b,
      svg('path', {
        class: `sync__lace sync__lace--${ev.o}`,
        d: `M${a + 0.5} ${r2(yOf(ev.o, a))}L${b + 0.5} ${r2(yOf(other(ev.o), b))}`,
      }),
    )
  }

  // and its arrival on the other line
  function inkStub(ev, x, quiet) {
    const d = ev.o === 't' ? -1 : 1
    const y1 = yOf(other(ev.o), x) + d * 0.5
    const node = log(x, svg('path', { class: `sync__lace sync__lace--${ev.o}`, d: `M${x + 0.5} ${r2(y1)}V${r2(y1 + d * STUB)}` }))
    if (!quiet) scribe(node, STUB)
    ev.mark?.pin.classList.add('is-done')
  }

  // a word on the paper; answers how wide it came out
  function inkWord(x, text) {
    const node = svg('text', { class: 'sync__lbl sync__lbl--off t-label', x, y: r2(MID + capDy) })
    node.textContent = text
    ink.append(node)
    let w = 0
    try {
      w = textW(node)
    } catch {
      /* not rendered: fall through to a guess */
    }
    w = w || text.length * 8.5
    inkLog.push({ x: x + w + 4, node, ev: null })
    return w
  }

  /* ----------------------------------------------------------- one event */

  // Point at a row and the same event lights up on the other side and on the strip:
  // every mark on the paper is a row, and the other way round.
  const rowEv = new WeakMap()
  let hot = null
  let read = ''

  function setHot(ev) {
    if (ev === hot) return
    const light = (e, on) => {
      lanes.t.rows.get(e)?.li.classList.toggle('is-hot', on)
      lanes.c.rows.get(e)?.li.classList.toggle('is-hot', on)
    }
    if (hot) light(hot, false)
    hot = ev
    if (ev) light(ev, true)
    readOut()
    const m = ev?.mark
    if (!m || !m.g.isConnected) {
      hair.classList.remove('is-on')
      return
    }
    hair.setAttribute('class', `sync__hair sync__hair--${ev.o} is-on`)
    hair.firstElementChild.setAttribute('d', `M${m.x + 0.5} 0V${H - 9}`)
    hair.lastElementChild.setAttribute('cx', m.x + 0.5)
    hair.lastElementChild.setAttribute('cy', m.cy)
  }

  // while an event is pointed at, the key under the strip reads that one out instead
  function readOut() {
    const ev = hot
    const next = ev ? `${ev.seq}/${ev.done}` : ''
    if (next === read) return
    read = next
    keyEl.classList.toggle('is-read', !!ev)
    if (!ev) return
    readEl.className = `sync__key-b sync__key-b--${ev.o}`
    readEl.innerHTML = `${ev.done ? HEAD.done : HEAD.open}<b>${ev.o === 't' ? ev.what : `${ev.what} · ${ev.item}`}</b><span class="sync__at"><i>·</i>${ev.at}</span><i>·</i>${
      ev.done ? `On both<i>·</i><span class="sync__lc">v${ev.v}</span>` : 'On one side'
    }`
  }

  /* ---------------------------------------------------------------- lanes */

  function laneAdd(L, ev) {
    const a = L.list
    let i = a.length
    while (i > 0 && a[i - 1].seq > ev.seq) i--
    if (i === 0 && L.trimmed) return // older than anything still on file here
    a.splice(i, 0, ev)
    if (a.length > 72) {
      a.splice(0, 24)
      L.trimmed = true
    }
  }

  function makeRow(ev) {
    const li = el('li', 'sync__row')
    li.dataset.o = ev.o
    // .sync__opt is what a row gives up first when its lane is narrow: the table, or the word "Menu"
    const body =
      ev.o === 't'
        ? `<span>${ev.what}</span><span class="sync__opt"><i>·</i>${ev.opt}</span><i>·</i><span>${money(ev.amt)}</span>`
        : `<span class="sync__opt">${ev.what}<i>·</i></span><span>${ev.item}</span>${ARW.right}<span class="sr-only"> to </span><span>${money(ev.amt)}</span>`
    li.innerHTML = `<span class="sync__row-in t-data"><span class="sync__tx">${body}</span><span class="sync__cell"></span></span>`
    const inn = li.firstElementChild
    rowEv.set(li, ev)
    if (ev === hot) li.classList.add('is-hot')
    return { li, inn, cell: inn.children[1], slot: -1, state: '' }
  }

  // The right-hand cell of a row is its clock. An event has no number until both
  // sides hold it; until then the cell says where it is going instead.
  function setCell(row, ev, state, quiet) {
    if (row.state === state) return
    const first = !row.state
    row.state = state
    const way = ev.o === 't' ? 'up' : 'down'
    row.cell.className = `sync__cell${state === 'v' ? '' : ' t-label is-' + state}`
    row.cell.innerHTML =
      state === 'v'
        ? `v${ev.v}`
        : state === 'wait'
          ? `Pending ${ARW[way]}<span class="sr-only"> ${way}load</span>`
          : `${ARW[way]}<span class="sr-only">on its way ${way}</span>`
    if (!quiet && !first) arrive(row.cell, 0.45)
  }

  function renderLane(L, quiet) {
    const top = L.list.slice(-5)
    const keep = new Set(top)

    for (const [ev, row] of L.rows) {
      if (keep.has(ev)) continue
      L.rows.delete(ev)
      const gone = () => row.li.remove()
      if (reduced || quiet) gone()
      else {
        play(row.li, { '--i': 5, duration: 0.45, ease: 'power3.out', overwrite: true })
        leave(row.inn, gone)
      }
    }

    for (let i = top.length - 1, slot = 0; i >= 0; i--, slot++) {
      const ev = top[i]
      let row = L.rows.get(ev)
      if (!row) {
        row = makeRow(ev)
        L.rows.set(ev, row)
        gsap.set(row.li, { '--i': slot })
        if (!quiet) arrive(row.inn)
      } else if (row.slot !== slot) {
        if (reduced || quiet) gsap.set(row.li, { '--i': slot })
        else play(row.li, { '--i': slot, duration: 0.55, ease: 'expo.out', overwrite: true })
      }
      row.slot = slot
      L.ol.append(row.li) // keeps the DOM in reading order, newest first
      setCell(row, ev, ev.done ? 'v' : phase === 'online' ? 'fly' : 'wait', quiet)
    }

    // the lane's clock: the last version both sides agree on, plus what only this side has
    const ahead = waiting(L.key)
    const clock = `${agreed}+${ahead}`
    if (L.clock !== clock) {
      L.clock = clock
      L.clockEl.innerHTML = `<span class="sr-only">Logical clock </span>v${agreed}${
        ahead ? `<span class="sync__ahead">+${ahead}<span class="sr-only"> not shared yet</span></span>` : ''
      }`
      if (!quiet) arrive(L.clockEl, 0.4)
    }
  }

  /* ----------------------------------------------------------------- link */

  function flyDot(ev, dur) {
    if (reduced) return
    const dot = el('i', `sync__dot sync__dot--${ev.o}`)
    const up = ev.o === 't'
    flow.append(dot)
    play(dot, { '--p': up ? 1 : 0, duration: dur, ease: 'power2.inOut', onComplete: () => dot.remove() }, { '--p': up ? 0 : 1 })
  }

  function dropDots() {
    for (const dot of [...flow.children]) {
      if (reduced) dot.remove()
      else play(dot, { opacity: 0, duration: 0.2, ease: 'power2.out', overwrite: true, onComplete: () => dot.remove() })
    }
  }

  function showLink() {
    cable.classList.toggle('is-off', !linkUp)
    const x = linkUp ? 0 : -9
    if (reduced) gsap.set([wire, plug], { x })
    else play([wire, plug], { x, duration: 0.5, ease: 'expo.out', overwrite: true })
  }

  /* --------------------------------------------------------- what's shown */

  const shown = { kind: '', tail: '', note: '', pressed: null, sent: '' }

  function refresh(say, quiet) {
    const up = waiting('t')
    const down = waiting('c')

    // status, top right
    const kind = phase === 'offline' ? 'Offline' : phase === 'syncing' ? 'Reconciling…' : 'In sync'
    let tail = ''
    if (phase === 'offline' && (up || down)) {
      const u = up ? `${up}<span class="sr-only"> up</span> ${ARW.up}` : ''
      const d = down ? `${down}<span class="sr-only"> down</span> ${ARW.down}` : ''
      tail = `<i>·</i><span>${u}${u && d ? ' ' : ''}${d} waiting</span>`
    } else if (phase === 'online' && merged) {
      tail = `<i>·</i><span>${plural(merged, 'event')} merged</span>`
    }
    if (kind !== shown.kind || tail !== shown.tail) {
      statusEl.innerHTML = `${kind}${tail}`
      if (kind !== shown.kind) {
        led.className = `led ${phase === 'offline' ? 'is-bad' : phase === 'syncing' ? 'is-sync' : 'is-ok'}`
        if (!quiet) arrive(statusEl, 0.5)
      }
      shown.kind = kind
      shown.tail = tail
    }

    // the one line of prose
    if (note !== shown.note) {
      shown.note = note
      lineEl.textContent = LINES[note]
      if (!quiet) arrive(lineEl, 0.7)
    }

    // the toggle. Its label names what a press will do, so the label alone carries the state: with
    // aria-pressed beside it the button read "Reconnect, pressed". The class is the pressed look only.
    if (shown.pressed !== !linkUp) {
      shown.pressed = !linkUp
      tgl.classList.toggle('is-on', !linkUp)
      tglA.classList.toggle('is-out', !linkUp)
      tglB.classList.toggle('is-out', linkUp)
      tglA.setAttribute('aria-hidden', String(!linkUp))
      tglB.setAttribute('aria-hidden', String(linkUp))
      if (!quiet) arrive(linkUp ? tglA : tglB, 0.45)
    }

    renderLane(lanes.t, quiet)
    renderLane(lanes.c, quiet)
    readOut()

    svgEl.setAttribute(
      'aria-label',
      phase === 'offline'
        ? `Timeline strip. The terminal line and the cloud line have parted. ${
            up || down ? `${plural(up, 'terminal event')} and ${plural(down, 'cloud event')} wait on their own line.` : 'Nothing is waiting yet.'
          }`
        : phase === 'syncing'
          ? 'Timeline strip. The two lines are closing; waiting events cross from one to the other.'
          : 'Timeline strip. The terminal line and the cloud line run together.',
    )

    if (say) live.textContent = say

    const sent = `${phase}/${up}/${down}`
    if (sent !== shown.sent) {
      shown.sent = sent
      try {
        ctx.bus?.emit?.('sync:state', { phase, up, down })
      } catch {
        /* a listener's problem, not the figure's */
      }
    }
  }

  /* --------------------------------------------------------------- events */

  const stamp = (ago = 0) => {
    let d
    try {
      d = ctx.now?.()
    } catch {
      /* fall through to the system clock */
    }
    if (!(d instanceof Date) || Number.isNaN(+d)) d = new Date()
    return new Date(+d - ago * 1000).toTimeString().slice(0, 8)
  }

  function makeEvent(o, a, b, ago) {
    const ev = { seq: ++seq, o, v: 0, at: stamp(ago), done: false, fly: null, mark: null }
    if (o === 't') {
      ev.what = `Order #${++orderNo}`
      ev.opt = `Table ${a}`
      ev.amt = lkr(b)
      ev.text = `${ev.what}, ${ev.opt}, ${ev.amt}`
    } else {
      ev.what = 'Menu'
      ev.item = a
      ev.amt = lkr(b)
      ev.text = `Menu, ${a} to ${ev.amt}`
    }
    return ev
  }

  // Orders only ever come from the terminal and prices only from the cloud, and no
  // two changes touch the same thing while apart: the sample never has a conflict
  // to resolve, and the figure makes no claim about how one would be.
  function nextEvent(o) {
    if (o === 't') {
      const ev = makeEvent('t', TABLES[orderIx % TABLES.length], BILLS[orderIx % BILLS.length])
      orderIx++
      return ev
    }
    const [name, price] = MENU[priceIx % MENU.length]
    const lap = Math.floor(priceIx / MENU.length) % LAPS
    priceIx++
    return makeEvent('c', name, price + lap * 50)
  }

  // the event now exists on both sides, and gets its number
  let blipAt = -1e9
  function deliver(ev, x, quiet) {
    ev.done = true
    ev.v = ++agreed
    const i = open.indexOf(ev)
    if (i >= 0) open.splice(i, 1)
    laneAdd(lanes[other(ev.o)], ev)
    inkStub(ev, x, quiet)
    if (quiet) return
    // one blip per crossing; only a very long queue, which crosses faster than blips can be told apart, is rationed
    const t = performance.now()
    if (t - blipAt < 40) return
    blipAt = t
    sfx('blip')
  }

  function add(o) {
    if (dead) return
    const ev = nextEvent(o)
    open.push(ev)
    laneAdd(lanes[o], ev)
    sfx('tick')

    const x = cursor
    inkMark(ev, x)
    const where = o === 't' ? 'on the terminal' : 'in the cloud'

    if (phase === 'online') {
      merged = 0
      cursor = x + STEP
      feedTo(LATENCY, 'power1.out')
      flyDot(ev, LATENCY)
      ev.fly = later(LATENCY, () => {
        ev.fly = null
        const xr = cursor
        inkLace(ev, Math.max(x, xr - STEP), xr)
        deliver(ev, xr)
        cursor = xr + PAD
        feedTo(0.6, 'expo.out')
        refresh()
      })
      refresh(`${ev.text}. Recorded ${where}, and on the other side half a second later.`)
    } else {
      cursor = x + SLOT
      feedTo(0.5, 'power3.out')
      refresh(
        phase === 'offline'
          ? `${ev.text}. Recorded ${where}. ${waiting(o)} waiting to go ${o === 't' ? 'up' : 'down'}.`
          : `${ev.text}. Recorded ${where}. It joins the queue.`,
      )
    }
  }

  function unplug() {
    if (dead || !linkUp) return
    linkUp = false

    // whatever was in the air goes back in the outbox
    for (const ev of open) {
      cancel(ev.fly)
      ev.fly = null
    }
    dropDots()
    if (job) {
      cancel(job.timer)
      const c = job.cur
      if (c) {
        // a crossing cut short keeps the part the pen had drawn, and nothing more
        const px = Math.min(c.b, Math.max(c.a, view.feed))
        if (px - c.a < 2) c.node.remove()
        else {
          const t = (px - c.a) / (c.b - c.a)
          const ya = yOf(c.ev.o, c.a)
          const yb = yOf(other(c.ev.o), c.b)
          c.node.setAttribute('d', `M${c.a + 0.5} ${r2(ya)}L${r2(px + 0.5)} ${r2(ya + (yb - ya) * t)}`)
        }
      }
      job = null
    }

    phase = 'offline'
    merged = 0
    note = 'off'
    const x = cursor
    bow(x, x + BOW, G_OFF)
    const word = inkWord(x + 22, 'OFFLINE')
    // (the word starts 22px in: the paper is fed to its end, and whatever crosses later starts clear of it)
    cursor = x + Math.max(BOW + PAD + 22, 22 + word + 8)
    feedTo(0.9, 'power2.inOut')
    showLink()
    sfx('unplug')
    refresh(`${LINES.off} Orders are still accepted.`)
  }

  function plugIn() {
    if (dead || linkUp) return
    linkUp = true
    showLink()
    sfx('plug')

    const n = open.length
    const x = cursor
    if (!n) {
      phase = 'online'
      note = 'none'
      bow(x, x + BOW, G_ON)
      cursor = x + BOW + PAD
      feedTo(0.9, 'power2.inOut')
      refresh(LINES.none)
      return
    }

    phase = 'syncing'
    note = 'sync'
    // a long queue moves faster and takes less paper per crossing; a short one keeps the beat
    const step = n <= 8 ? DRAIN : Math.max(0.03, 1.8 / n)
    const lace = n <= 12 ? LACE : Math.max(4, Math.round(144 / n))
    const span = Math.max(BOW, Math.ceil((LEAD + n * lace) / 0.72)) // the last crossing still has a gap to cross
    bow(x, x + span, G_ON)
    cursor = x + LEAD
    feedTo(SHAKE, 'power1.inOut')
    job = { step, lace, end: x + span, count: 0, cur: null, timer: null }
    job.timer = later(SHAKE, cross)
    refresh(`Reconnected. Reconciling ${plural(n, 'event')}.`)
  }

  function cross() {
    if (!job) return
    const ev = open[0]
    if (!ev) {
      job.timer = later(0.1, settle)
      return
    }
    const a = cursor
    const b = a + job.lace
    const node = inkLace(ev, a, b)
    cursor = b
    feedTo(job.step, 'none')
    flyDot(ev, Math.max(job.step, 0.16))
    job.cur = { ev, a, b, node }
    job.timer = later(job.step, () => {
      job.cur = null
      job.count++
      deliver(ev, b)
      refresh()
      cross()
    })
  }

  function settle() {
    if (!job) return
    if (open.length) return cross() // something was recorded during the last beat
    const { count, end } = job
    job = null
    phase = 'online'
    merged = count
    note = 'done'
    cursor = Math.max(cursor, end) + PAD
    feedTo(0.7, 'expo.out')
    sfx('sync')
    refresh(`In sync. ${plural(count, 'event')} merged. Both sides are at v${agreed}.`)
  }

  /* ----------------------------------------------------------------- seed */

  // three things that happened before the visitor arrived, already on both sides
  ;[
    [-150, makeEvent('t', 7, 5650, 544)],
    [-96, makeEvent('t', 4, 3200, 317)],
    [-42, makeEvent('c', 'Kottu', 1250, 96)],
  ].forEach(([x, ev]) => {
    laneAdd(lanes[ev.o], ev)
    inkMark(ev, x, true)
    inkLace(ev, x, x + STEP)
    deliver(ev, x + STEP, true)
  })

  layout()
  refresh(null, true)

  /* --------------------------------------------------------------- inputs */

  // one press, one event: no key-repeat floods, no double fire from a nervous finger
  const guard = (fn, gap) => {
    let last = -1e9
    return () => {
      const t = performance.now()
      if (t - last < gap) return
      last = t
      fn()
    }
  }
  listen(tgl, 'click', guard(() => (linkUp ? unplug() : plugIn()), 320))
  listen($('order'), 'click', guard(() => add('t'), 110))
  listen($('price'), 'click', guard(() => add('c'), 110))
  listen(fig, 'keydown', (e) => {
    if (e.repeat && (e.key === 'Enter' || e.key === ' ') && e.target.closest?.('button')) e.preventDefault()
  })

  // pointing, with something that can hover
  const fine = (e) => e.pointerType !== 'touch'
  listen(lanesEl, 'pointerover', (e) => fine(e) && setHot(rowEv.get(e.target.closest?.('.sync__row')) || null))
  listen(lanesEl, 'pointerleave', () => setHot(null))
  listen(svgEl, 'pointermove', (e) => {
    if (!fine(e)) return
    const x = view.feed + (e.clientX - svgEl.getBoundingClientRect().left - penX)
    let best = null
    let dist = 7
    for (const it of inkLog) {
      if (!it.ev) continue
      const d = Math.abs(it.x + 0.5 - x)
      if (d < dist) {
        dist = d
        best = it.ev
      }
    }
    setHot(best)
  })
  listen(svgEl, 'pointerleave', () => setHot(null))

  // the figure's own width, and the three sizes of type it is set in
  const ro = new ResizeObserver(() => layout())
  for (const node of [strip, sz.tag, sz.full[0], sz.line]) ro.observe(node)
  document.fonts?.ready?.then(() => !dead && layout())

  /* ------------------------------------------------------------------ api */

  function getState() {
    const rows = (L) =>
      L.list
        .slice(-5)
        .reverse()
        .map((ev) => ({ v: ev.done ? ev.v : null, text: ev.text, at: ev.at, origin: ev.o === 't' ? 'terminal' : 'cloud', pending: !ev.done }))
    const up = waiting('t')
    const down = waiting('c')
    return {
      phase,
      online: linkUp,
      up,
      down,
      agreed,
      clock: { terminal: agreed + up, cloud: agreed + down },
      terminal: rows(lanes.t),
      cloud: rows(lanes.c),
    }
  }

  function destroy() {
    if (dead) return
    dead = true
    ac.abort()
    ro.disconnect()
    for (const c of calls) c.kill()
    calls.clear()
    for (const t of [...tweens]) t.kill()
    tweens.clear()
    fig.remove()
  }

  return {
    destroy,
    getState,
    setOnline(value) {
      if (value) plugIn()
      else unplug()
      return getState()
    },
    toggle() {
      if (linkUp) unplug()
      else plugIn()
      return getState()
    },
    order() {
      add('t')
      return getState()
    },
    price() {
      add('c')
      return getState()
    },
  }
}
