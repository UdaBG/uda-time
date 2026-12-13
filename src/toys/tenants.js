import './tenants.css'

// Fig. 4 — Same table, separate universes.
//
// One `orders` table shared by three tenants. The session says who it is and
// the same query returns only that tenant's rows. The other rows do not dim.
// They leave. Everything below is illustrative sample data: no client, no
// real order, no claim about how the rule is implemented.

const NS = 'http://www.w3.org/2000/svg'

const TENANTS = [
  { key: 'A', id: 't_3fa1', kind: 'a café', mark: 'circle' },
  { key: 'B', id: 't_9c2e', kind: 'a hotel', mark: 'square' },
  { key: 'C', id: 't_b70d', kind: 'a restaurant', mark: 'triangle' },
]
const BY_KEY = Object.fromEntries(TENANTS.map((t) => [t.key, t]))
const statusOf = (t) => (t ? `Tenant ${t.key} · ${t.kind}` : 'No tenant')

// SAMPLE DATA. One id sequence for everybody, so a tenant sees gaps where the
// neighbors' rows are.
const ORDERS = [
  { id: 1041, tenant: 'A', item: 'Flat white', total: 950 },
  { id: 1042, tenant: 'B', item: 'Deluxe room', total: 18500 },
  { id: 1043, tenant: 'C', item: 'Kottu, chicken', total: 1450 },
  { id: 1044, tenant: 'A', item: 'Iced latte', total: 1100 },
  { id: 1045, tenant: 'C', item: 'Table 7, dinner', total: 7800 },
  { id: 1046, tenant: 'B', item: 'Airport pickup', total: 9500 },
  { id: 1047, tenant: 'A', item: 'Cheese toastie', total: 1250 },
  { id: 1048, tenant: 'B', item: 'Room service', total: 4200 },
  { id: 1049, tenant: 'C', item: 'Lime soda', total: 450 },
  { id: 1050, tenant: 'A', item: 'Pot of tea', total: 700 },
]

const LKR = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

let seq = 0

function el(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}

function svg(tag, attrs) {
  const n = document.createElementNS(NS, tag)
  for (const k in attrs) n.setAttribute(k, attrs[k])
  return n
}

// One mark per universe. Same colour, different geometry.
const SHAPES = {
  circle: () => svg('circle', { cx: 4, cy: 4, r: 3 }),
  square: () => svg('rect', { x: 1.25, y: 1.25, width: 5.5, height: 5.5 }),
  triangle: () => svg('path', { d: 'M4 1.1 7.3 6.8H.7Z' }),
  none: () => svg('path', { d: 'M4 1a3 3 0 1 0 0 6a3 3 0 1 0 0-6M1.3 6.7 6.7 1.3' }),
}

function mark(shape) {
  const s = svg('svg', {
    class: `tenants__mark tenants__mark--${shape}`,
    viewBox: '0 0 8 8',
    width: 8,
    height: 8,
    'aria-hidden': 'true',
    focusable: 'false',
  })
  s.append(SHAPES[shape]())
  return s
}

function checkbox() {
  const s = svg('svg', {
    class: 'tenants__box',
    viewBox: '0 0 9 9',
    width: 9,
    height: 9,
    'aria-hidden': 'true',
    focusable: 'false',
  })
  s.append(
    svg('rect', { x: 0.5, y: 0.5, width: 8, height: 8, fill: 'none', stroke: 'currentColor' }),
    svg('rect', { class: 'tenants__box-on', x: 2.5, y: 2.5, width: 4, height: 4, fill: 'currentColor' }),
  )
  return s
}

export function mount(root, ctx) {
  const gsap = ctx.gsap
  const reduced = !!ctx.reduced
  const uid = `tenants-${++seq}`

  let tenant = 'A' // 'A' | 'B' | 'C' | null
  let ghosts = false
  let entered = reduced // the rows deal themselves in the first time the figure is seen
  let alive = true
  let hotTimer = 0
  let io = null
  let raf = 0

  const sfx = (name) => {
    if (typeof ctx.sfx === 'function') ctx.sfx(name)
  }

  /* ---------- build ---------- */

  const fig = el('div', 'fig tenants')
  fig.setAttribute('role', 'group')
  fig.setAttribute('aria-labelledby', `${uid}-title`)
  if (ctx.touch) fig.classList.add('is-touch')
  if (reduced) fig.classList.add('is-reduced')

  // bar
  const bar = el('div', 'fig__bar')
  const title = el('span', 't-label tenants__title', 'Fig. 4 — Same table, separate universes.')
  title.id = `${uid}-title`
  const status = el('span', 't-label tenants__status')
  const now = el('span', 'tenants__now')
  const led = el('span', 'led')
  led.setAttribute('aria-hidden', 'true')
  const statusText = el('span')
  now.append(led, statusText)
  // a silent twin as wide as the longest status. Mono: the longest string is the widest.
  const widest = el('span', 'tenants__widest')
  widest.setAttribute('aria-hidden', 'true')
  const longest = [...TENANTS.map(statusOf), statusOf(null)].reduce((a, b) => (b.length > a.length ? b : a))
  widest.append(el('span', 'led'), el('span', null, longest))
  status.append(now, widest)
  bar.append(title, status)

  // body: the query, and the one line the rule adds on its own
  const body = el('div', 'fig__body')
  const top = el('div', 'tenants__top')
  const query = el('div', 'tenants__query')

  const whoYou = el('span', 't-label tenants__who', 'You')
  whoYou.setAttribute('aria-hidden', 'true')
  const sql = el('code', 't-data tenants__sql')
  sql.append(el('span', 'sr-only', 'The query: '), 'SELECT * FROM orders;')

  const whoRule = el('span', 't-label tenants__who', 'Rule')
  whoRule.setAttribute('aria-hidden', 'true')
  const rule = el('code', 't-data tenants__rule')
  const cond = el('span', 'tenants__cond', 'tenant_id = ')
  const slot = el('span', 'tenants__slot')
  cond.append(slot)
  rule.append(el('span', 'sr-only', 'The rule adds: '), '-- only rows where ', cond)

  query.append(whoYou, sql, whoRule, rule)

  const holds = el('button', 'btn tenants__holds')
  holds.type = 'button'
  holds.setAttribute('aria-pressed', 'false')
  // two halves, so the label can stand on two lines where one will not fit
  const holdsText = el('span', 'tenants__holds-t')
  holdsText.append(el('span', null, 'Show what the '), el('span', 'tenants__holds-b', 'database holds'))
  holds.append(checkbox(), holdsText)

  top.append(query, holds)

  // the table
  const plate = el('div', 'tenants__plate')
  plate.style.setProperty('--tn-n', ORDERS.length)

  const table = el('div', 'tenants__table')
  table.setAttribute('role', 'table')
  table.setAttribute('aria-label', 'orders. Sample data.')

  const headGroup = el('div')
  headGroup.setAttribute('role', 'rowgroup')
  const head = el('div', 'tenants__head t-label')
  head.setAttribute('role', 'row')
  for (const [name, mod] of [
    ['tenant_id', 'tid'],
    ['id', 'id'],
    ['item', 'item'],
    ['total', 'total'],
  ]) {
    const th = el('span', `tenants__h tenants__h--${mod}`, name)
    th.setAttribute('role', 'columnheader')
    if (mod === 'total') th.append(el('span', 'tenants__unit', ' · LKR'))
    head.append(th)
  }
  headGroup.append(head)

  const rowsEl = el('div', 'tenants__rows')
  rowsEl.setAttribute('role', 'rowgroup')

  const rows = ORDERS.map((o) => {
    const t = BY_KEY[o.tenant]
    const rowEl = el('div', 'tenants__row')
    rowEl.setAttribute('role', 'row')
    const inner = el('div', 'tenants__row-in')
    inner.setAttribute('role', 'none')

    const cTid = el('span', 'tenants__c tenants__c--tid t-data')
    cTid.setAttribute('role', 'cell')
    const tag = el('span', 'tenants__tag', 'Not yours')
    tag.setAttribute('aria-hidden', 'true')
    cTid.append(mark(t.mark), el('span', 'tenants__tid', t.id), tag)

    const cId = el('span', 'tenants__c tenants__c--id t-data', String(o.id))
    cId.setAttribute('role', 'cell')

    const cItem = el('span', 'tenants__c tenants__c--item', o.item)
    cItem.setAttribute('role', 'cell')

    const cTotal = el('span', 'tenants__c tenants__c--total t-data', LKR.format(o.total))
    cTotal.setAttribute('role', 'cell')

    inner.append(cTid, cId, cItem, cTotal)
    rowEl.append(inner)
    rowsEl.append(rowEl)
    // state: 'own' (returned), 'ghost' (held, not yours), 'out' (not in this universe)
    return { ...o, el: rowEl, inner, tag, state: 'own' }
  })

  table.append(headGroup, rowsEl)

  const answer = el('div', 'tenants__answer')
  const said = el('div', 'tenants__said')
  const result = el('p', 'tenants__result')
  const countEl = el('span', 'tenants__count')
  const whyEl = el('span', 'tenants__why')
  const moreEl = el('span', 'tenants__more')
  result.append(countEl, whyEl, moreEl)
  said.append(result)
  // the label is set twice and shown once: under the table where there is room, in the foot where there is not
  answer.append(said, el('span', 't-label tenants__sample tenants__sample--plate', 'Sample data'))

  plate.append(table, answer)
  body.append(top, plate)

  // foot: who the session is
  const foot = el('div', 'fig__foot tenants__foot')
  const session = el('div', 'tenants__session')
  session.setAttribute('role', 'radiogroup')
  session.setAttribute('aria-labelledby', `${uid}-as`)
  const asLabel = el('span', 't-label tenants__as', 'Connected as')
  asLabel.id = `${uid}-as`
  const segs = el('div', 'tenants__segs')

  const options = [
    ...TENANTS.map((t) => ({ value: t.key, label: `Tenant ${t.key}`, more: `, ${t.kind}`, mark: t.mark })),
    { value: 'none', label: 'No tenant', more: '', mark: 'none' },
  ]
  const inputs = options.map((o) => {
    const label = el('label', 'btn tenants__seg')
    const input = el('input', 'sr-only')
    input.type = 'radio'
    input.name = `${uid}-as`
    input.value = o.value
    label.append(input, mark(o.mark), el('span', null, o.label))
    if (o.more) label.append(el('span', 'sr-only', o.more))
    segs.append(label)
    return { input, label, value: o.value }
  })

  const keys = el('span', 'tenants__keys')
  keys.setAttribute('aria-hidden', 'true')
  keys.append(el('span', 'kbd', '←'), el('span', 'kbd', '→'))

  session.append(asLabel, segs, keys)
  foot.append(session, el('span', 't-label tenants__sample tenants__sample--foot', 'Sample data'))

  const live = el('p', 'sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')

  fig.append(bar, body, foot, live)
  root.append(fig)

  /* ---------- derived ---------- */

  const want = (r) => (r.tenant === tenant ? 'own' : ghosts ? 'ghost' : 'out')
  const count = () => rows.reduce((n, r) => n + (r.tenant === tenant ? 1 : 0), 0)
  const rowH = () => parseFloat(getComputedStyle(plate).getPropertyValue('--tn-row')) || 28
  const plural = (n) => `${n} ${n === 1 ? 'row' : 'rows'}`

  /* ---------- rows ---------- */

  const paint = (r, kind) => {
    r.el.classList.toggle('is-ghost', kind === 'ghost')
    if (kind === 'ghost') r.el.setAttribute('aria-hidden', 'true')
    else r.el.removeAttribute('aria-hidden')
  }
  const settle = (r) => gsap.set([r.el, r.inner], { clearProps: 'height,transform,opacity' })

  // The house move, both ways. Things arrive from scaleX(1.5) and opacity 0,
  // origin left, and leave the same way they came.
  // Arrivals are set() + to() rather than fromTo(): fromTo writes its start
  // values at the end of the tick, which can land on top of a clearProps made
  // later in that same tick and leave the thing invisible.
  const stretchIn = (target, vars) => {
    gsap.set(target, { scaleX: 1.5, opacity: 0 })
    return gsap.to(target, { scaleX: 1, opacity: 1, ease: 'expo.out', clearProps: 'transform,opacity', ...vars })
  }
  const stretchOut = (target, vars) => gsap.to(target, { scaleX: 1.5, opacity: 0, ease: 'power2.inOut', ...vars })

  // Every tween here has one target, so each is killed whole. Handed a list,
  // gsap.killTweensOf() leaves a tween that has not started yet sitting in the
  // timeline until it would have.
  const stop = (targets) => {
    for (const t of gsap.getTweensOf(targets)) t.kill()
  }

  // stretch out, then give the space back
  function leave(r, animate, i) {
    stop([r.el, r.inner])
    const gone = () => {
      r.el.hidden = true
      paint(r, 'out')
      settle(r)
    }
    if (!animate) {
      gone()
      return
    }
    const delay = i * 0.02
    stretchOut(r.inner, { duration: 0.3, delay })
    gsap.to(r.el, { height: 0, duration: 0.45, delay: delay + 0.08, ease: 'power2.inOut', onComplete: gone })
  }

  // make room, then arrive from the stretch
  function arrive(r, kind, animate, i, wait) {
    stop([r.el, r.inner])
    const fresh = r.el.hidden
    paint(r, kind)
    r.el.hidden = false
    if (!animate) {
      settle(r)
      return
    }
    if (fresh) {
      gsap.set(r.el, { height: 0 })
      gsap.set(r.inner, { scaleX: 1.5, opacity: 0 })
    }
    const delay = wait + i * 0.04
    gsap.to(r.el, { height: rowH(), duration: 0.42, delay, ease: 'power2.inOut', clearProps: 'height' })
    gsap.to(r.inner, {
      scaleX: 1,
      opacity: 1,
      duration: 0.6,
      delay: delay + 0.12,
      ease: 'expo.out',
      clearProps: 'transform,opacity',
    })
  }

  // same place, other side of the wall: leave as one kind, come back as the other
  function swap(r, kind, animate, i) {
    stop([r.el, r.inner])
    if (!animate) {
      paint(r, kind)
      settle(r)
      return
    }
    // caught halfway through arriving: finish making room
    if (r.el.style.height) {
      gsap.to(r.el, { height: rowH(), duration: 0.3, ease: 'power2.inOut', clearProps: 'height' })
    }
    stretchOut(r.inner, {
      duration: 0.25,
      delay: i * 0.02,
      onComplete() {
        paint(r, kind)
        gsap.to(r.inner, { scaleX: 1, opacity: 1, duration: 0.55, ease: 'expo.out', clearProps: 'transform,opacity' })
      },
    })
  }

  /* ---------- the parts that report ---------- */

  function fillSlot(animate) {
    const t = tenant ? BY_KEY[tenant] : null
    const next = el('span', `tenants__val${t ? '' : ' is-empty'}`)
    if (t) next.append(mark(t.mark), t.id)
    else next.textContent = '(not set)'

    if (!animate) {
      stop(Array.from(slot.children))
      slot.replaceChildren(next)
      return
    }
    for (const old of Array.from(slot.children)) {
      if (old.classList.contains('is-leaving')) continue
      stop(old)
      old.classList.add('is-leaving')
      stretchOut(old, { duration: 0.25, onComplete: () => old.remove() })
    }
    slot.append(next)
    stretchIn(next, { duration: 0.55, delay: 0.2 })
  }

  function writeStatus() {
    const t = tenant ? BY_KEY[tenant] : null
    led.classList.toggle('is-ok', !!t)
    statusText.textContent = statusOf(t)
    fig.classList.toggle('is-void', !t)
  }

  // always written from the state as it is now, never from the state that asked
  function setResult() {
    const n = count()
    const others = rows.length - n
    countEl.textContent = `${plural(n)}.`
    whyEl.textContent = tenant ? '' : ' Without a tenant there is no universe to be in.'
    // without a tenant the one sentence already says it
    moreEl.textContent = ghosts && tenant ? ` The other ${others} exist. Not for this session.` : ''
  }

  function writeResult(animate, what) {
    const midway = gsap.getTweensOf(result).length > 0
    stop([result, moreEl])

    if (animate && (what === 'tenant' || midway)) {
      // the old answer leaves the way it came. The new one is written while
      // nothing is showing, and arrives after its rows.
      stretchOut(result, {
        duration: 0.22,
        onComplete() {
          setResult()
          gsap.set(moreEl, { clearProps: 'opacity' })
          gsap.to(result, {
            scaleX: 1,
            opacity: 1,
            duration: 0.55,
            delay: 0.14,
            ease: 'expo.out',
            clearProps: 'transform,opacity',
          })
        },
      })
      return
    }

    gsap.set(result, { clearProps: 'transform,opacity' })

    // a sentence that wraps cannot stretch. It fades.
    if (animate && what === 'ghosts' && !ghosts && moreEl.textContent) {
      gsap.to(moreEl, {
        opacity: 0,
        duration: 0.25,
        ease: 'power2.inOut',
        onComplete() {
          setResult()
          gsap.set(moreEl, { clearProps: 'opacity' })
        },
      })
      return
    }

    setResult()
    gsap.set(moreEl, { clearProps: 'opacity' })
    if (animate && what === 'ghosts' && moreEl.textContent) {
      gsap.set(moreEl, { opacity: 0 })
      gsap.to(moreEl, { opacity: 1, duration: 0.5, delay: 0.25, ease: 'power3.out', clearProps: 'opacity' })
    }
  }

  function say(what) {
    const n = count()
    const others = rows.length - n
    const t = tenant ? BY_KEY[tenant] : null
    const who = t
      ? `Connected as Tenant ${t.key}, ${t.kind}. ${plural(n)}.`
      : 'No tenant. 0 rows. Without a tenant there is no universe to be in.'
    if (what === 'ghosts') {
      live.textContent = ghosts
        ? `Showing what the database holds. ${plural(others)} belong to other tenants. Not for this session.`
        : `Other tenants hidden again. ${plural(n)}.`
    } else {
      live.textContent = ghosts ? `${who} ${plural(others)} held for other tenants.` : who
    }
  }

  // before the figure has been seen, visible rows wait in the stretched state
  function hold() {
    if (entered) return
    for (const r of rows) if (r.state !== 'out') gsap.set(r.inner, { scaleX: 1.5, opacity: 0 })
    gsap.set(result, { scaleX: 1.5, opacity: 0 })
  }

  function sync(what, wantMotion) {
    const animate = !!wantMotion && entered && !reduced
    const leaving = rows.some((r) => r.state !== 'out' && want(r) === 'out')
    let a = 0
    let b = 0
    for (const r of rows) {
      const next = want(r)
      if (next === r.state) continue
      if (next === 'out') leave(r, animate, a++)
      else if (r.state === 'out') arrive(r, next, animate, b++, leaving ? 0.16 : 0)
      else swap(r, next, animate, b++)
      r.state = next
    }

    for (const o of inputs) {
      const on = o.value === (tenant || 'none')
      o.input.checked = on
      o.label.classList.toggle('is-on', on)
    }
    holds.setAttribute('aria-pressed', String(ghosts))
    fig.classList.toggle('is-ghosts', ghosts)

    if (what !== 'ghosts') fillSlot(animate && what === 'tenant')
    writeStatus()
    writeResult(animate, what)
    hold()
  }

  const emit = () => {
    if (ctx.bus && typeof ctx.bus.emit === 'function') {
      ctx.bus.emit('tenants:state', { tenant, rows: count(), ghosts })
    }
  }

  /* ---------- actions ---------- */

  function setTenant(next, quiet) {
    if (!alive) return
    const key = next === 'none' || next == null ? null : String(next).toUpperCase()
    if (key !== null && !BY_KEY[key]) return
    if (key === tenant) return
    tenant = key
    sync('tenant', true)
    say('tenant')
    if (!quiet) sfx('tock')
    emit()
  }

  function setGhosts(next, quiet) {
    if (!alive) return
    const on = !!next
    if (on === ghosts) return
    ghosts = on
    sync('ghosts', true)
    say('ghosts')
    if (!quiet) sfx('tick')
    emit()
  }

  // the first time the figure is on screen, the rows deal themselves in.
  // Runs once; enter(true) deals them again.
  function enter(again) {
    if (io) {
      io.disconnect()
      io = null
    }
    cancelAnimationFrame(raf)
    if (entered && again !== true) return
    entered = true
    if (reduced || !alive) return
    const shown = rows.filter((r) => r.state !== 'out')
    const step = Math.min(0.07, 0.32 / Math.max(1, shown.length))
    shown.forEach((r, i) => {
      // whatever a row was in the middle of, it starts over as what it is
      stop([r.el, r.inner])
      paint(r, r.state)
      r.el.hidden = false
      gsap.set(r.el, { clearProps: 'height' })
      stretchIn(r.inner, { duration: 0.7, delay: 0.1 + i * step })
    })
    stop([result, moreEl])
    setResult()
    gsap.set(moreEl, { clearProps: 'opacity' })
    stretchIn(result, { duration: 0.7, delay: 0.14 + shown.length * step })
  }

  /* ---------- input ---------- */

  const onChange = (e) => {
    const input = e.target
    if (!input || input.type !== 'radio' || !input.checked) return
    setTenant(input.value)
  }

  const onHolds = () => setGhosts(!ghosts)

  // a ghost can be looked at. It cannot be touched.
  const onPoke = (e) => {
    const rowEl = e.target instanceof Element ? e.target.closest('.tenants__row.is-ghost') : null
    if (!rowEl) return
    const r = rows.find((x) => x.el === rowEl)
    if (!r) return
    for (const x of rows) x.tag.classList.remove('is-hot')
    r.tag.classList.add('is-hot')
    clearTimeout(hotTimer)
    hotTimer = setTimeout(() => r.tag.classList.remove('is-hot'), 900)
    if (!reduced) {
      stop(r.tag)
      stretchIn(r.tag, { duration: 0.45 })
    }
    sfx('bad')
  }

  segs.addEventListener('change', onChange)
  holds.addEventListener('click', onHolds)
  rowsEl.addEventListener('pointerdown', onPoke)

  /* ---------- go ---------- */

  sync('init', false)
  emit()

  if (!entered) {
    if (typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver(
        (entries) => {
          if (alive && entries.some((en) => en.isIntersecting)) enter()
        },
        { threshold: 0.2 },
      )
      io.observe(fig)
    } else {
      raf = requestAnimationFrame(() => enter())
    }
  }

  return {
    el: fig,
    setTenant: (key) => setTenant(key, true),
    setGhosts: (on) => setGhosts(on, true),
    getState: () => ({ tenant, rows: count(), ghosts }),
    enter,
    destroy() {
      if (!alive) return
      alive = false
      if (io) io.disconnect()
      io = null
      cancelAnimationFrame(raf)
      clearTimeout(hotTimer)
      segs.removeEventListener('change', onChange)
      holds.removeEventListener('click', onHolds)
      rowsEl.removeEventListener('pointerdown', onPoke)
      stop([
        result,
        moreEl,
        ...Array.from(slot.children),
        ...rows.flatMap((r) => [r.el, r.inner, r.tag]),
      ])
      fig.remove()
    },
  }
}
