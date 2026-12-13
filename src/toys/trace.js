import './trace.css'

// Fig. 5 — One request, followed.
//
// A trace waterfall across three services. Every span is a real <button>; the
// request's own path is the brighter hairline that runs along the underside of
// whichever span is doing the work and steps between rows where control passes.
//
// Everything on screen is a pure function of three numbers: the plot width, the
// slowness k (0..1, tweened when the database is made slow) and the playhead t.
// place() writes geometry in whole pixels, paint() writes what has happened so far.

const SERVICES = [
  { id: 'react', name: 'React', kind: 'Browser' },
  { id: 'go', name: 'Go', kind: 'Service' },
  { id: 'oracle', name: 'Oracle', kind: 'Database' },
]

// Illustrative timings in ms. One row each, grouped by service, parents first.
const SPANS = [
  { key: 'click', svc: 'react', name: 'click → POST /reservations', short: 'click → POST', s: 0, e: 182, up: null },
  { key: 'fetch', svc: 'react', name: 'fetch', s: 6, e: 176, up: 'click' },
  { key: 'render', svc: 'react', name: 'render', s: 176, e: 182, up: 'click' },
  { key: 'handler', svc: 'go', name: 'handler', s: 14, e: 171, up: 'fetch' },
  { key: 'validate', svc: 'go', name: 'validate', s: 16, e: 31, up: 'handler' },
  { key: 'select', svc: 'oracle', name: 'SELECT availability', short: 'SELECT', s: 38, e: 96, up: 'handler' },
  { key: 'insert', svc: 'oracle', name: 'INSERT reservation', short: 'INSERT', s: 101, e: 149, up: 'handler' },
]

const END = 182
const SLOW_KEY = 'select'
const PIVOT = 96 // the SELECT ends here; everything from here on is pushed back
const EXTRA = (96 - 38) * 4 // the SELECT, five times over
const RUN_S = 2.2

const PAD = 6 // label inset inside a bar
const GAP = 6 // label offset beside a bar
const MINW = 3

const CAP_FAST = 'One request. Three systems. <b>One line you can read.</b>'
const CAP_SLOW = 'Now it’s obvious <b>where the time went.</b>'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

function hex(bytes) {
  const a = new Uint8Array(bytes)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(a)
  else for (let i = 0; i < bytes; i++) a[i] = Math.floor(Math.random() * 256)
  if (a.every((b) => b === 0)) a[bytes - 1] = 1 // all-zero ids are invalid in W3C trace context
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('')
}

function h(tag, cls, text) {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text != null) el.textContent = text
  return el
}

// style / text writes that skip the DOM when nothing changed
function put(el, prop, value) {
  const c = el._tr || (el._tr = {})
  if (c[prop] !== value) {
    c[prop] = value
    el.style[prop] = value
  }
}
function txt(el, value) {
  if (el._tx !== value) {
    el._tx = value
    el.textContent = value
  }
}
function flag(el, cls, on) {
  const c = el._fl || (el._fl = {})
  if (c[cls] !== on) {
    c[cls] = on
    el.classList.toggle(cls, on)
  }
}

// Who is doing the work at each moment (the deepest open span), and where the
// path has to step between rows.
function plan(spans) {
  const by = new Map(spans.map((s) => [s.key, s]))
  spans.forEach((s, i) => {
    s.row = i
    s.parent = s.up ? by.get(s.up) : null
    s.depth = s.parent ? s.parent.depth + 1 : 0
  })
  const cuts = [...new Set(spans.flatMap((s) => [s.s, s.e]))].sort((a, b) => a - b)
  const legs = []
  for (let i = 0; i < cuts.length - 1; i++) {
    const mid = (cuts[i] + cuts[i + 1]) / 2
    let top = null
    for (const s of spans) if (s.s <= mid && mid < s.e && (!top || s.depth > top.depth)) top = s
    if (!top) continue
    const last = legs[legs.length - 1]
    if (last && last.span === top) last.e = cuts[i + 1]
    else legs.push({ span: top, s: cuts[i], e: cuts[i + 1] })
  }
  const line = (s) => {
    const out = []
    for (let p = s; p; p = p.parent) out.push(p)
    return out
  }
  const turns = []
  legs.forEach((leg, i) => {
    const a = leg.span
    const b = i + 1 < legs.length ? legs[i + 1].span : spans[0]
    if (a === b) return
    const mine = line(a)
    const via = line(b).find((p) => mine.includes(p)) || a
    turns.push({
      at: leg.e,
      from: a,
      to: b,
      lo: Math.min(a.row, b.row, via.row),
      hi: Math.max(a.row, b.row),
      hop: a.svc !== b.svc,
    })
  })
  return { legs, turns }
}

export function mount(root, ctx = {}) {
  const gsap = ctx.gsap
  const still = !!ctx.reduced || !gsap // end states only
  const touch = !!ctx.touch
  const sfx = (name) => {
    try {
      ctx.sfx?.(name)
    } catch {
      /* sound is optional */
    }
  }
  const emit = (type, payload) => {
    try {
      ctx.bus?.emit?.(type, payload)
    } catch {
      /* so is the bus */
    }
  }

  const spans = SPANS.map((s) => ({ ...s }))
  const byKey = new Map(spans.map((s) => [s.key, s]))
  const { legs, turns } = plan(spans)
  const hops = turns.filter((t) => t.hop)
  const svcOf = new Map(SERVICES.map((s) => [s.id, s]))

  // state
  const S = { mode: 'idle', t: 0, k: 0, slow: false, hop: 0, active: null }
  const pick = { hover: null, focus: null, pin: null }
  const L = { W: 0, realW: 0, top: [], bot: [], tagW: 0, endW: 0 }
  let ids = null
  let runTween = null
  let morph = null
  let leaveTimer = 0
  let dead = false

  const T = (ms) => ms + (ms >= PIVOT ? EXTRA * S.k : 0)
  const selected = () => pick.hover ?? pick.focus ?? pick.pin

  // ---------- DOM ----------

  const uid = Math.random().toString(36).slice(2, 8)
  const fig = h('div', 'fig trace' + (touch ? ' is-touch' : '') + (still ? ' is-still' : ''))
  fig.dataset.state = 'idle'
  fig.setAttribute('role', 'group')
  fig.setAttribute('aria-labelledby', `trace-title-${uid}`)
  fig.innerHTML = `
    <div class="fig__bar">
      <span class="t-label" id="trace-title-${uid}">Fig. 5 — One request, followed.</span>
      <span class="t-label trace__status" aria-hidden="true"><span class="led" data-ref="led"></span><span data-ref="status">No trace yet</span></span>
    </div>
    <div class="fig__body">
      <div class="trace__ctx">
        <span class="t-data trace__key">traceparent:</span>
        <div class="t-data trace__tp" data-ref="tp">
          <span class="trace__grp"><span>00-</span><span class="trace__f"><span class="trace__slot"><span class="trace__v" data-ref="tid"></span></span><span class="t-label trace__note">Trace ID · held</span></span></span>
          <span class="trace__grp"><span>-</span><span class="trace__f trace__f--span"><span class="trace__slot"><span class="trace__v" data-ref="sid"></span></span><span class="t-label trace__note">Span ID · handed on</span></span><span>-</span><span data-ref="flags">00</span></span>
        </div>
      </div>
      <div class="trace__chart" role="group" aria-label="Trace waterfall. Seven spans across three services.">
        <div class="trace__ruler" data-ref="ruler" aria-hidden="true">
          <i class="trace__range" data-ref="range"></i>
          <i class="trace__endtick" data-ref="endtick"></i>
          <span class="t-label trace__end" data-ref="end"></span>
        </div>
        <div class="trace__lanes" data-ref="lanes"></div>
        <div class="trace__over" data-ref="over" aria-hidden="true"></div>
        <div class="trace__meas" data-ref="meas" aria-hidden="true"></div>
      </div>
      <div class="trace__detail">
        <span class="t-label trace__dtag" data-ref="dtag">Span</span>
        <div class="trace__dmain">
          <p class="t-label trace__hint" data-ref="hint"></p>
          <div class="trace__dl" data-ref="dl" hidden>
            <p class="trace__dr trace__dr--who">
              <span class="t-data trace__dname" data-ref="dname"></span>
              <span class="t-label trace__dsvc"><span data-ref="dsvc"></span><span class="trace__dkind" data-ref="dkind"></span></span>
            </p>
            <p class="trace__dr trace__dr--when">
              <span class="trace__kv"><span class="t-label">Start</span><span class="t-data" data-ref="dstart"></span></span>
              <span class="trace__kv"><span class="trace__kv"><span class="t-label">Duration</span><span class="t-data" data-ref="ddur"></span></span><span class="t-label trace__hot" data-ref="dslow" hidden>Slow</span></span>
            </p>
            <p class="trace__dr trace__dr--ids">
              <span class="trace__kv"><span class="t-label">Span ID</span><span class="t-data" data-ref="dsid"></span></span>
              <span class="trace__kv"><span class="t-label">Parent ID</span><span class="t-data" data-ref="dpid"></span></span>
            </p>
          </div>
        </div>
      </div>
      <p class="fig__cap trace__cap" data-ref="cap">${CAP_FAST}</p>
      <p class="sr-only" role="status" aria-live="polite" data-ref="live"></p>
    </div>
    <div class="fig__foot">
      <div class="trace__ctl">
        <button type="button" class="btn" data-ref="fire">Fire a request</button>
        <button type="button" class="btn" data-ref="slow" aria-pressed="false">Make the database slow</button>
      </div>
      <span class="t-label trace__mark"><span>Illustrative timings</span><span>Sample data</span></span>
    </div>`

  const $ = {}
  fig.querySelectorAll('[data-ref]').forEach((el) => ($[el.dataset.ref] = el))

  $.hint.innerHTML = touch
    ? 'Tap a span to read it.'
    : 'Point at a span, or press <span class="kbd">Tab</span> to reach one.'

  // lanes, rows, spans
  const lanes = new Map()
  for (const svc of SERVICES) {
    const lane = h('div', 'trace__lane')
    lane.dataset.svc = svc.id
    const head = h('div', 'trace__lane-head')
    const name = h('span', 't-label trace__lane-name')
    name.append(h('i', 'trace__pip'), svc.name)
    const spent = h('span', 't-label trace__spent')
    head.append(name, h('span', 't-label trace__lane-kind', svc.kind), spent)
    const rows = h('div', 'trace__rows')
    lane.append(head, rows)
    $.lanes.append(lane)
    lanes.set(svc.id, { el: lane, rows, spent, svc })
  }
  for (const sp of spans) {
    const row = h('div', 'trace__row')
    const btn = h('button', 'trace__span')
    btn.type = 'button'
    btn.dataset.key = sp.key
    btn.dataset.svc = sp.svc
    btn.setAttribute('aria-pressed', 'false')
    const box = h('span', 'trace__box')
    sp.ink = h('span', 'trace__ink')
    box.append(h('span', 'trace__ghost'), sp.ink)
    sp.lab = h('span', 'trace__lab', sp.name)
    btn.append(box, sp.lab)
    if (sp.key === SLOW_KEY) {
      sp.tag = h('span', 'trace__tag', 'Slow')
      box.append(sp.tag)
    }
    sp.btn = btn
    sp.box = box
    row.append(btn)
    lanes.get(sp.svc).rows.append(row)
    // hidden twins, only there to be measured
    sp.mFull = h('span', 'trace__lab', sp.name)
    $.meas.append(sp.mFull)
    if (sp.short) {
      sp.mShort = h('span', 'trace__lab', sp.short)
      $.meas.append(sp.mShort)
    }
  }
  const mTag = h('span', 'trace__tag', 'Slow')
  $.meas.append(mTag)

  // ruler
  const ticks = []
  for (let v = 0; v <= END + EXTRA; v += 5) {
    const rank = v % 50 === 0 ? 50 : v % 10 === 0 ? 10 : 5
    const el = h('i', 'trace__tick')
    el.dataset.r = rank
    $.ruler.append(el)
    let num = null
    if (rank === 50) {
      num = h('span', 't-label trace__num', String(v))
      $.ruler.append(num)
    }
    ticks.push({ v, rank, el, num })
  }

  // the line: one sliver per leg, a stack of slivers per turn
  for (const leg of legs) {
    leg.el = h('i', 'trace__hz')
    leg.el.dataset.svc = leg.span.svc
    leg.el.dataset.key = leg.span.key
    $.over.append(leg.el)
  }
  for (const turn of turns) {
    turn.el = h('span', 'trace__vert')
    turn.parts = []
    const add = (kind, a, b, sp) => {
      const el = h('i', 'trace__vp')
      el.dataset.k = kind
      if (sp) {
        el.dataset.svc = sp.svc
        el.dataset.key = sp.key
      }
      turn.el.append(el)
      turn.parts.push({ kind, a, b, sp, el })
    }
    add('gap', turn.lo, turn.lo + 1)
    for (let r = turn.lo + 1; r <= turn.hi; r++) {
      const sp = spans[r]
      add(turn.at === sp.s || turn.at === sp.e ? 'edge' : 'cross', r, r, sp)
      if (r < turn.hi) add('gap', r, r + 1)
    }
    $.over.append(turn.el)
  }
  const head = h('i', 'trace__head')
  const dot = h('i', 'trace__dot')
  $.over.append(head, dot)

  $.end.textContent = `${END} MS`
  root.append(fig)

  // ---------- measure: read back what the CSS decided ----------

  function measure() {
    const o = $.over.getBoundingClientRect()
    // Rects are painted sizes: while the figure waits to be revealed its parent is drawn
    // stretched sideways, so take the laid-out width and bring every other width back by
    // the same ratio. (With no transform the two agree and kx is exactly 1.)
    const lw = parseFloat(getComputedStyle($.over).width) || o.width
    const kx = o.width > 0 && Math.abs(lw / o.width - 1) > 0.002 ? lw / o.width : 1
    L.W = Math.floor(lw + 0.01) // whole columns only; a fractional column would blur every hairline
    L.realW = lw
    spans.forEach((sp, i) => {
      const r = sp.box.getBoundingClientRect()
      L.top[i] = Math.round(r.top - o.top)
      L.bot[i] = Math.round(r.bottom - o.top) - 1
      sp.wFull = Math.ceil(sp.mFull.getBoundingClientRect().width * kx)
      sp.wShort = sp.mShort ? Math.ceil(sp.mShort.getBoundingClientRect().width * kx) : 0
    })
    L.tagW = Math.ceil(mTag.getBoundingClientRect().width * kx)
    L.endW = Math.ceil($.end.getBoundingClientRect().width * kx)
    for (const tk of ticks) if (tk.num) tk.w = Math.ceil(tk.num.getBoundingClientRect().width * kx)
  }

  // ---------- place: geometry, in whole pixels ----------

  function place() {
    const W = L.W
    if (W < 40) return
    const total = T(END)
    const f = (W - 1) / total
    const col = (ms) => Math.round(T(ms) * f)

    for (const sp of spans) {
      let x0 = col(sp.s)
      const bw = Math.max(MINW, col(sp.e) - x0 + 1)
      if (x0 + bw > W) x0 = W - bw
      const x1 = x0 + bw - 1

      // label: inside if it fits, else beside, else shortened; never past the plot
      const hot = S.slow && sp.key === SLOW_KEY
      const inner = bw - PAD * 2 - (hot ? L.tagW + PAD : 0)
      const roomR = W - 1 - x1 - GAP
      const roomL = x0 - GAP
      let side = 'in'
      let text = sp.name
      let lw = sp.wFull
      if (inner < sp.wFull) {
        if (sp.short && inner >= sp.wShort) {
          text = sp.short
          lw = sp.wShort
        } else if (roomR >= sp.wFull) side = 'r'
        else if (roomL >= sp.wFull) side = 'l'
        else {
          text = sp.short || sp.name
          const want = sp.short ? sp.wShort : sp.wFull
          const best = Math.max(inner, roomR, roomL)
          side = best === roomR ? 'r' : best === roomL ? 'l' : 'in'
          lw = Math.max(0, Math.min(want, best))
        }
      }
      const lx = side === 'in' ? x0 + PAD : side === 'r' ? x1 + 1 + GAP : x0 - GAP - lw
      const b0 = Math.min(x0, lx)
      const b1 = Math.max(x1, lx + lw - 1)
      sp.x0 = x0
      sp.x1 = x1
      sp.bw = bw
      sp.keep = side === 'in' ? null : [lx - 4, lx + lw + 3] // the line gives way to lettering here
      put(sp.btn, 'left', b0 + 'px')
      put(sp.btn, 'width', b1 - b0 + 1 + 'px')
      put(sp.box, 'left', x0 - b0 + 'px')
      put(sp.box, 'width', bw + 'px')
      put(sp.lab, 'left', lx - b0 + 'px')
      put(sp.lab, 'maxWidth', lw + 'px')
      txt(sp.lab, text)
    }

    // ruler: a fixed set of ticks that slides under the scale; finer marks fade
    // out as they crowd, and numbers step aside for the total at the end
    const endL = W - L.endW - 12
    for (const tk of ticks) {
      const on = tk.v <= total + 0.001
      const x = Math.round(tk.v * f)
      let o = on ? 1 : 0
      if (on && tk.rank === 5) o = clamp((5 * f - 4) / 3, 0, 1)
      else if (on && tk.rank === 10) o = clamp((10 * f - 3.5) / 2.5, 0, 1)
      if (on) put(tk.el, 'left', x + 'px')
      put(tk.el, 'opacity', o.toFixed(2))
      if (tk.num) {
        let no = on ? (tk.v % 100 === 0 ? 1 : clamp((50 * f - 30) / 10, 0, 1)) : 0
        if (x + tk.w / 2 > endL) no = 0 // the total has the right of way
        if (on) put(tk.num, 'left', x + 'px')
        put(tk.num, 'opacity', no.toFixed(2))
      }
    }
    txt($.end, `${Math.round(total)} MS`)
    put($.endtick, 'left', W - 1 + 'px')
    put($.end, 'right', Math.max(0, L.realW - W) + 'px')

    // the line
    for (const leg of legs) {
      const c0 = leg.s === leg.span.s ? leg.span.x0 : col(leg.s)
      const c1 = leg.e === leg.span.e ? leg.span.x1 : col(leg.e)
      leg.c0 = c0
      leg.w = Math.max(1, c1 - c0 + 1)
      put(leg.el, 'left', c0 + 'px')
      put(leg.el, 'top', L.bot[leg.span.row] + 'px')
    }
    for (const turn of turns) {
      const low = spans[turn.hi]
      const c = turn.at === low.s ? low.x0 : low.x1
      for (const p of turn.parts) {
        const y0 = p.kind === 'gap' ? L.bot[p.a] + 1 : L.top[p.a]
        const y1 = p.kind === 'gap' ? L.top[p.b] - 1 : L.bot[p.a]
        put(p.el, 'left', c + 'px')
        put(p.el, 'top', y0 + 'px')
        put(p.el, 'height', Math.max(0, y1 - y0 + 1) + 'px')
        if (p.kind === 'cross') flag(p.el, 'is-cut', !!p.sp.keep && c >= p.sp.keep[0] && c <= p.sp.keep[1])
      }
    }

    mark()
    paint()
  }

  // ---------- paint: what has happened by time t ----------

  function paint() {
    const W = L.W
    if (W < 40) return
    const total = T(END)
    const f = (W - 1) / total
    const running = S.mode === 'running'
    const t = S.mode === 'idle' ? -1 : running ? Math.min(S.t, total) : Infinity
    // the playhead's column; once the run is over it stays at the end while it fades
    const cp = running ? Math.round(t * f) : S.mode === 'done' ? W - 1 : 0

    let now = null
    if (running) {
      for (const leg of legs) {
        if (t >= T(leg.s) && t < T(leg.e)) {
          now = leg
          break
        }
      }
      if (!now) now = legs[legs.length - 1]
    }
    const active = now ? now.span : null
    S.active = active

    for (const sp of spans) {
      const open = t >= T(sp.s) && t < T(sp.e)
      flag(sp.btn, 'is-open', open)
      flag(sp.btn, 'is-done', t >= T(sp.e))
      flag(sp.btn, 'is-active', sp === active)
      put(sp.ink, 'clipPath', open ? `inset(0 ${Math.max(0, sp.x1 - cp)}px 0 0)` : 'none')
    }
    for (const leg of legs) {
      const w = t >= T(leg.e) ? leg.w : t <= T(leg.s) ? 0 : clamp(cp - leg.c0 + 1, 0, leg.w)
      put(leg.el, 'width', w + 'px')
    }
    for (const turn of turns) flag(turn.el, 'is-lit', t >= T(turn.at))

    for (const [id, lane] of lanes) {
      flag(lane.el, 'is-in', !!active && active.svc === id)
      let sum = 0
      if (S.mode !== 'idle') {
        for (const leg of legs) {
          if (leg.span.svc === id) sum += clamp(t - T(leg.s), 0, T(leg.e) - T(leg.s))
        }
      }
      txt(lane.spent, `${Math.round(sum)} MS`)
    }

    put(head, 'transform', `translate3d(${cp}px,0,0)`)
    if (now) put(dot, 'transform', `translate3d(${cp}px,${L.bot[now.span.row]}px,0)`)
    put(dot, 'opacity', running ? '1' : '0')

    if (S.mode === 'idle') txt($.status, 'No trace yet')
    else if (running) txt($.status, `In flight · ${String(Math.round(t)).padStart(3, '0')} MS`)
    else txt($.status, `1 trace · ${spans.length} spans · ${Math.round(total)} MS`)
    flag($.led, 'is-live', running)
    flag($.led, 'is-ok', S.mode === 'done')

    header()
    detail()
  }

  // ---------- readouts ----------

  // the house move: arrive stretched, settle to size
  function stretch(el, dur = 0.5, delay = 0) {
    if (still) return
    gsap.fromTo(
      el,
      { scaleX: 1.5, opacity: 0 },
      { scaleX: 1, opacity: 1, duration: dur, delay, ease: 'expo.out', overwrite: true },
    )
  }

  // traceparent: the trace id is held, the span id is whoever holds the request
  function header() {
    const idle = S.mode === 'idle'
    const key = S.mode === 'running' ? (S.active?.key ?? spans[0].key) : (selected() ?? spans[0].key)
    const sid = idle ? '0'.repeat(16) : ids.span[key]
    txt($.tid, idle ? '0'.repeat(32) : ids.trace)
    txt($.flags, idle ? '00' : '01')
    if ($.sid._tx !== sid) {
      txt($.sid, sid)
      if (!idle) stretch($.sid, 0.3)
    }
  }

  function detail() {
    const own = selected()
    const following = !own && S.mode === 'running'
    const key = own ?? (following ? S.active?.key : null)
    const sp = key ? byKey.get(key) : null
    txt($.dtag, following ? 'Now' : 'Span')
    flag($.dtag, 'is-live', following)
    if ($.dl.hidden !== !sp) {
      $.dl.hidden = !sp
      $.hint.hidden = !!sp
    }
    if (!sp) return
    const svc = svcOf.get(sp.svc)
    const idle = S.mode === 'idle'
    txt($.dname, sp.name)
    txt($.dsvc, svc.name)
    txt($.dkind, ` · ${svc.kind}`)
    txt($.dstart, `${Math.round(T(sp.s))} ms`)
    txt($.ddur, `${Math.round(T(sp.e) - T(sp.s))} ms`)
    txt($.dsid, idle ? '—' : ids.span[sp.key])
    txt($.dpid, idle ? '—' : sp.parent ? ids.span[sp.parent.key] : 'none · root')
    const hot = S.slow && sp.key === SLOW_KEY
    if ($.dslow.hidden !== !hot) $.dslow.hidden = !hot
  }

  // selection: outline, pressed state, and its extent on the ruler
  function mark() {
    const key = selected()
    for (const sp of spans) {
      flag(sp.btn, 'is-sel', sp.key === key)
      const pinned = pick.pin === sp.key
      if (sp.pinned !== pinned) {
        sp.pinned = pinned
        sp.btn.setAttribute('aria-pressed', String(pinned))
      }
    }
    const sp = key ? byKey.get(key) : null
    flag($.range, 'is-on', !!sp)
    if (sp && sp.bw) {
      put($.range, 'left', sp.x0 + 'px')
      put($.range, 'width', sp.bw + 'px')
    }
  }

  function chosen() {
    mark()
    header()
    detail()
  }

  function names() {
    for (const sp of spans) {
      const svc = svcOf.get(sp.svc)
      const shift = (ms) => ms + (S.slow && ms >= PIVOT ? EXTRA : 0)
      const s = shift(sp.s)
      const d = shift(sp.e) - s
      const hot = S.slow && sp.key === SLOW_KEY
      sp.btn.setAttribute(
        'aria-label',
        `${sp.name}. ${svc.name}, ${svc.kind.toLowerCase()}. Starts at ${s} milliseconds, takes ${d}.${hot ? ' Slow.' : ''}`,
      )
      flag(sp.btn, 'is-hot', hot)
    }
  }

  const say = (msg) => {
    $.live.textContent = msg
  }

  function busy(on) {
    for (const b of [$.fire, $.slow]) {
      if (on) b.setAttribute('aria-disabled', 'true')
      else b.removeAttribute('aria-disabled')
    }
  }

  // ---------- fire a request ----------

  const mint = () => ({
    trace: hex(16),
    span: Object.fromEntries(spans.map((s) => [s.key, hex(8)])),
  })

  function crossings(quiet) {
    while (S.hop < hops.length && T(hops[S.hop].at) <= S.t + 1e-6) {
      const hp = hops[S.hop++]
      if (!quiet) sfx('blip')
      emit('trace:hop', { service: hp.to.svc, from: hp.from.svc, at: Math.round(T(hp.at)) })
    }
  }

  function finish() {
    if (dead) return
    runTween = null
    S.t = T(END)
    crossings(still)
    S.mode = 'done'
    fig.dataset.state = 'done'
    busy(false)
    if (!still) gsap.to(head, { opacity: 0, duration: 0.4, ease: 'power2.inOut', overwrite: true })
    paint()
    const total = Math.round(T(END))
    sfx('ok')
    emit('trace:run', { slow: S.slow, total })
    say(`1 trace, ${spans.length} spans, ${total} milliseconds.`)
  }

  function fire() {
    if (dead || S.mode === 'running') return false
    if (morph) morph.progress(1) // let the ruler settle before anything is timed against it
    ids = mint()
    S.mode = 'running'
    S.t = 0
    S.hop = 0
    fig.dataset.state = 'running'
    busy(true)
    say('Request fired.')
    if (still) {
      finish()
      return true
    }
    const total = T(END)
    paint()
    stretch($.tid, 0.6)
    gsap.set(head, { opacity: 1, overwrite: true })
    runTween = gsap.to(S, {
      t: total,
      duration: RUN_S * Math.pow(total / END, 0.6), // a slow database is felt, not only drawn
      ease: 'none',
      onUpdate() {
        crossings(false)
        paint()
      },
      onComplete: finish,
    })
    return true
  }

  // ---------- make the database slow ----------

  function setSlow(value) {
    const v = !!value
    if (dead || v === S.slow || S.mode === 'running') return false
    S.slow = v
    $.slow.setAttribute('aria-pressed', String(v))
    fig.classList.toggle('is-slow', v)
    names()
    const tag = byKey.get(SLOW_KEY).tag
    const slowMs = END + EXTRA
    say(
      v
        ? `Database slowed. SELECT availability now takes ${(96 - 38) * 5} milliseconds; the request, ${slowMs}.`
        : `Database back to normal. The request takes ${END} milliseconds.`,
    )
    if (still) {
      $.cap.innerHTML = v ? CAP_SLOW : CAP_FAST
      tag.style.opacity = v ? '1' : '0'
      S.k = v ? 1 : 0
      place()
      return true
    }
    gsap.to($.cap, {
      scaleX: 1.5,
      opacity: 0,
      duration: 0.25,
      ease: 'power2.inOut',
      overwrite: true,
      onComplete() {
        $.cap.innerHTML = v ? CAP_SLOW : CAP_FAST
        stretch($.cap, 0.6)
      },
    })
    if (v) stretch(tag, 0.6, 0.35)
    else gsap.to(tag, { scaleX: 1.5, opacity: 0, duration: 0.25, ease: 'power2.inOut', overwrite: true })
    morph = gsap.to(S, {
      k: v ? 1 : 0,
      duration: 0.7,
      ease: 'power2.inOut',
      overwrite: 'auto',
      onUpdate: place,
      onComplete() {
        morph = null
        place()
      },
    })
    return true
  }

  // ---------- input ----------

  const ac = new AbortController()
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal: ac.signal })
  const keyOf = (node) => node?.closest?.('.trace__span')?.dataset.key ?? null

  on($.fire, 'click', () => fire())
  on($.slow, 'click', () => setSlow(!S.slow))

  on($.lanes, 'pointerover', (e) => {
    if (e.pointerType === 'touch') return
    const key = keyOf(e.target)
    if (!key) return
    clearTimeout(leaveTimer)
    if (pick.hover !== key) {
      pick.hover = key
      chosen()
    }
  })
  on($.lanes, 'pointerout', (e) => {
    if (e.pointerType === 'touch') return
    const key = keyOf(e.target)
    if (!key || keyOf(e.relatedTarget) === key) return
    clearTimeout(leaveTimer)
    // a beat of grace, so crossing the gap between two bars does not flash the hint
    leaveTimer = setTimeout(() => {
      if (!dead && pick.hover === key) {
        pick.hover = null
        chosen()
      }
    }, 140)
  })
  on($.lanes, 'focusin', (e) => {
    const key = keyOf(e.target)
    if (!key) return
    pick.focus = key
    chosen()
  })
  on($.lanes, 'focusout', (e) => {
    const key = keyOf(e.target)
    if (!key || pick.focus !== key) return
    pick.focus = null
    chosen()
  })
  on($.lanes, 'click', (e) => {
    const key = keyOf(e.target)
    if (!key) {
      // a click on the empty plot lets go of whatever was pinned
      if (pick.pin) {
        pick.pin = null
        chosen()
      }
      return
    }
    pick.pin = pick.pin === key ? null : key
    // a second tap lets go; keyboard activation (detail 0) keeps its focus
    if (!pick.pin && e.detail > 0) byKey.get(key).btn.blur()
    chosen()
  })
  on($.lanes, 'keydown', (e) => {
    const key = keyOf(e.target)
    if (!key || e.altKey || e.ctrlKey || e.metaKey) return
    const i = byKey.get(key).row
    let j = -1
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') j = Math.min(spans.length - 1, i + 1)
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') j = Math.max(0, i - 1)
    else if (e.key === 'Home') j = 0
    else if (e.key === 'End') j = spans.length - 1
    else if (e.key === 'Escape' && pick.pin) {
      pick.pin = null
      chosen()
    }
    if (j < 0) return
    e.preventDefault()
    spans[j].btn.focus()
  })

  // ---------- layout changes ----------

  const relayout = () => {
    if (dead) return
    measure()
    place()
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(relayout) : null
  ro?.observe($.over)
  ro?.observe($.end) // six characters, always: it only changes size when the label type does
  if (document.fonts) {
    document.fonts.ready?.then(relayout)
    if (document.fonts.addEventListener) on(document.fonts, 'loadingdone', relayout)
  }

  names()
  relayout()

  return {
    fire,
    setSlow,
    get state() {
      return {
        mode: S.mode,
        slow: S.slow,
        total: END + (S.slow ? EXTRA : 0),
        traceId: ids ? ids.trace : null,
      }
    },
    destroy() {
      if (dead) return
      dead = true
      ac.abort()
      ro?.disconnect()
      clearTimeout(leaveTimer)
      if (gsap) {
        runTween?.kill()
        morph?.kill()
        gsap.killTweensOf(S)
        gsap.killTweensOf([head, $.cap, $.tid, $.sid, byKey.get(SLOW_KEY).tag])
      }
      fig.remove()
    },
  }
}
