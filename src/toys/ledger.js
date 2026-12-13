import './ledger.css'

// Fig. 2 — The past, sealed.
//
// A hash-chained journal the visitor is invited to rewrite. Every hash on screen
// is a real SHA-256 (Web Crypto) over  seq|time|description|amount|prevHash , so
// an edited amount stops matching its own seal, and every entry after it stops
// matching what precedes it. Appending is legal. Editing is not.
//
// SAMPLE DATA throughout: generic tables, rooms and LKR amounts. No client, no
// real order, no claim beyond "this is how a sealed journal behaves".

const GENESIS = '0'.repeat(64)
const CAP = 6 // rows on the page, the seeded six: an append rolls the oldest out and counts it, so the figure never grows
const FIRST = 41 // the first entry shown. #0001 to #0040 exist, are sealed, and stay off the page.
const BREAK = 0.09 // seconds between rows as a break runs forward in time
const HEAL = 0.12 // and as it is taken back
const SWEEP = 0.12 // seconds per row for VERIFY
const MAX_CENTS = 9999999

// [description, cents, minutes before the visitor's "now"]
const SEED = [
  ['Table 7 · 2× Kottu', 290000, 47],
  ['Bar · 4× Lime soda', 180000, 38],
  ['Room 214 · Breakfast', 320000, 31],
  ['Table 7 · Service 10%', 29000, 22],
  ['Takeaway · 3× Hoppers', 96000, 13],
  ['Table 12 · Pot of tea', 65000, 6],
]

// what APPEND ENTRY draws from, in order
// (no description runs past 21 characters: the narrowest setting has room for that and a little more)
const POOL = [
  ['Table 5 · Lamprais', 135000],
  ['Room 108 · Laundry', 110000],
  ['Table 9 · Watalappan', 70000],
  ['Bar · 3× Ginger beer', 105000],
  ['Table 2 · Fish curry', 165000],
  ['Room 301 · Minibar', 240000],
  ['Table 4 · Egg hoppers', 88000],
  ['Takeaway · 2× Kottu', 290000],
]

const WORD = { ok: 'Sealed', altered: 'Altered', broken: 'Broken' }
// the sentence above the journal, before and after an edit. Tamper-evident: an edit is possible, a quiet one is not.
const SAID = { ok: 'You can visit the past.', bad: 'You cannot edit it <i>quietly.</i>' }

const glyph = (d, cls = '') =>
  `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 9 9" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`
const NEQ = 'M.5 3h8M.5 6h8M6.3.4 2.7 8.6'
const ICON = {
  ok: glyph('M1 4.9 3.5 7.4 8 1.6'),
  altered: glyph('M1.5 1.5l6 6M7.5 1.5l-6 6'),
  broken: glyph(NEQ),
}

const pad = (n, l = 2) => String(n).padStart(l, '0')
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const hms = (d) => `${hhmm(d)}:${pad(d.getSeconds())}`
const seqNo = (n) => '#' + pad(n, 4)
const short = (hash) => hash.slice(0, 8)
const fixed = (cents) => (cents / 100).toFixed(2)
const MONEY = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money = (cents) => MONEY.format(cents / 100)
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

// The string that gets hashed. Change one character of it and the seal is a different number.
const canonical = (e, prev) => `${pad(e.seq, 4)}|${e.time}|${e.desc}|${fixed(e.cents)}|${prev}`

const canHash = () =>
  typeof crypto !== 'undefined' && !!crypto.subtle && typeof crypto.subtle.digest === 'function' && typeof TextEncoder === 'function'

let encoder
async function sha256(text) {
  encoder ||= new TextEncoder()
  const buf = await crypto.subtle.digest('SHA-256', encoder.encode(text))
  let hex = ''
  for (const b of new Uint8Array(buf)) hex += b.toString(16).padStart(2, '0')
  return hex
}

// What may be typed into an amount: digits and one decimal point, 99,999.99 at most.
function cleanAmount(raw) {
  const s = raw.replace(/[^\d.]/g, '')
  const dot = s.indexOf('.')
  if (dot === -1) return s.slice(0, 5)
  return s.slice(0, Math.min(dot, 5)) + '.' + s.slice(dot + 1).replace(/\./g, '').slice(0, 2)
}
function toCents(s) {
  const n = Math.round(parseFloat(s) * 100)
  return Number.isFinite(n) ? clamp(n, 0, MAX_CENTS) : 0
}

function h(tag, props, ...kids) {
  const el = document.createElement(tag)
  for (const k in props) {
    const v = props[k]
    if (v == null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'text') el.textContent = v
    else if (k === 'html') el.innerHTML = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const kid of kids) if (kid != null) el.append(kid)
  return el
}

let uid = 0

export function mount(root, ctx) {
  const { gsap } = ctx
  const reduced = !!ctx.reduced
  const touch = !!ctx.touch
  const id = ++uid
  // the house clock hands back a Date; a timestamp is taken too, and anything else is read as "now"
  const clock = () => {
    const v = typeof ctx.now === 'function' ? ctx.now() : null
    const t = v == null ? new Date() : new Date(v)
    return Number.isNaN(t.getTime()) ? new Date() : t
  }
  const sfx = (name) => {
    try {
      ctx.sfx?.(name)
    } catch {
      /* sound is optional */
    }
  }

  const ac = new AbortController()
  const live = new Set() // delayed calls and timelines still in flight
  const swaps = new WeakMap() // element -> its running text swap
  const byInput = new WeakMap()
  const byWas = new WeakMap()

  let dead = false
  let ready = false
  let seed = [] // the original six, sealed at mount
  let entries = [] // what is on the page, oldest first
  let rows = [] // their DOM, same order
  let hidden = FIRST - 1 // older entries not shown
  let pool = 0
  let gen = 0 // bumps on every change, so a slow hash never paints over a newer truth
  let busy = null // 'verify' | 'append' | 'restore'
  let sum = { failing: 0, altered: [], first: -1 } // how many rows fail, which were edited, where the first failure is
  let attempts = 0
  let verified = null // { at: Date } until the next change
  let sweep = null
  let focusRow = null
  let lineBad = false
  let hintMode = ''
  let statusKind = ''
  let statusForms = ['Sealing'] // what the bar says until the chain is sealed; re-fitting must not blank it
  let statusWait = null
  let healWait = null // the verdict of a heal, held until the last row has healed
  let lastKey = ''
  let introduced = false
  let ro = null
  let io = null

  // ---------- DOM ----------

  const titleId = `ledger-title-${id}`
  const keysId = `ledger-keys-${id}`

  const led = h('span', { class: 'led', 'aria-hidden': 'true' })
  const statusText = h('span', { class: 'ledger__status-text', text: 'Sealing' })
  const bar = h(
    'div',
    { class: 'fig__bar' },
    h('span', { class: 't-label ledger__title', id: titleId, text: 'Fig. 2 — The past, sealed.' }),
    h('span', { class: 't-label ledger__status' }, led, statusText),
  )

  const line = h('p', { class: 'ledger__line', text: SAID.ok })
  // a silent twin of the longer sentence shares its cell: the strip is always laid out for that one,
  // so the note beside it never changes rows, and the figure never changes height, in the middle of an edit
  const said = h('div', { class: 'ledger__said' }, line, h('span', { class: 'ledger__line', 'aria-hidden': 'true', html: SAID.bad }))
  const note = h('p', { class: 't-label ledger__note' })
  const head = h(
    'div',
    { class: 'ledger__head t-data', role: 'row' },
    ...['No.', 'Time', 'Entry', 'LKR', 'Prev', 'Hash', 'State'].map((t) => h('span', { class: 't-label', role: 'columnheader', text: t })),
  )
  const list = h('div', { class: 'ledger__rows', role: 'rowgroup' })
  const scan = h('span', { class: 'ledger__scan', 'aria-hidden': 'true' })
  const sheet = h(
    'div',
    { class: 'ledger__sheet' },
    h('div', { class: 'ledger__table', role: 'table', 'aria-label': 'Journal. Sample data.' }, h('div', { role: 'rowgroup' }, head), list),
    scan,
  )
  const body = h('div', { class: 'fig__body' }, h('div', { class: 'ledger__strip' }, said, note), sheet)

  const bVerify = h('button', { class: 'btn', type: 'button', text: 'Verify' })
  const bAppend = h('button', { class: 'btn', type: 'button', text: 'Append entry' })
  const bRestore = h('button', { class: 'btn', type: 'button', text: 'Restore', 'aria-disabled': 'true' })
  const hintIn = h('span', { class: 'ledger__hint-in' })
  const foot = h(
    'div',
    { class: 'fig__foot' },
    h('div', { class: 'ledger__ctl' }, bVerify, bAppend, bRestore),
    h('p', { class: 't-label ledger__hint' }, hintIn),
  )

  const sr = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' })
  const keys = h('p', {
    class: 'sr-only',
    id: keysId,
    text: 'Editable. Arrow up and down nudge the amount by 10. Escape puts the sealed amount back.',
  })

  const fig = h(
    'div',
    {
      class: 'fig ledger' + (touch ? ' is-touch' : '') + (reduced ? ' is-reduced' : ''),
      role: 'group',
      'aria-labelledby': titleId,
      'data-chain': 'ok',
    },
    bar,
    body,
    foot,
    sr,
    keys,
  )

  const say = (msg) => {
    sr.textContent = msg
  }

  // ---------- motion: things arrive stretched, and leave by stretching ----------

  const track = (t) => {
    live.add(t)
    return t
  }
  const later = (delay, fn) => {
    const c = gsap.delayedCall(delay, () => {
      live.delete(c)
      fn()
    })
    return track(c)
  }
  const drop = (t) => {
    if (!t) return
    t.kill()
    live.delete(t)
  }
  // Stop whatever is tweening these elements, one element at a time. GSAP lets go of a tween
  // on a CSS variable (--cut) only when it is asked about exactly that tween's targets.
  const still = (els) => {
    for (const el of els) gsap.killTweensOf(el)
  }

  function arrive(el, duration = 0.5, ease = 'expo.out') {
    if (reduced) return void gsap.set(el, { clearProps: 'transform,opacity' })
    gsap.fromTo(
      el,
      { scaleX: 1.5, opacity: 0 },
      { scaleX: 1, opacity: 1, duration, ease, overwrite: true, clearProps: 'transform,opacity' },
    )
  }
  function leave(el, done) {
    if (reduced) {
      gsap.set(el, { clearProps: 'transform,opacity' })
      return void done?.()
    }
    gsap.to(el, {
      scaleX: 1.5,
      opacity: 0,
      duration: 0.28,
      ease: 'power2.inOut',
      overwrite: true,
      onComplete: () => {
        gsap.set(el, { clearProps: 'transform,opacity' })
        done?.()
      },
    })
  }
  // out through the stretch, new words back through it
  function swap(el, html, calm = false) {
    drop(swaps.get(el))
    if (reduced) {
      el.innerHTML = html
      return
    }
    const tl = track(
      gsap.timeline({
        onComplete: () => {
          live.delete(tl)
          swaps.delete(el)
        },
      }),
    )
    tl.to(el, { scaleX: 1.5, opacity: 0, duration: 0.25, ease: 'power2.inOut' })
      .add(() => {
        el.innerHTML = html
      })
      .to(el, { scaleX: 1, opacity: 1, duration: calm ? 0.7 : 0.55, ease: 'expo.out', clearProps: 'transform,opacity' })
    swaps.set(el, tl)
  }

  // ---------- status bar ----------

  // forms run longest to shortest; the longest that fits the bar wins
  function fitStatus() {
    const words = document.createRange()
    for (const form of statusForms) {
      statusText.textContent = form
      words.selectNodeContents(statusText)
      // measured in fractions of a pixel: a rounded width lets through a line that is cut by one
      if (words.getBoundingClientRect().width <= statusText.getBoundingClientRect().width + 0.05) break
    }
  }
  function setStatus(kind, forms) {
    drop(statusWait)
    statusWait = null
    const tone = kind === 'bad' || kind === 'refused' ? 'bad' : 'ok'
    fig.dataset.chain = tone
    led.className = 'led ' + (tone === 'bad' ? 'is-bad' : kind === 'busy' ? 'is-busy' : 'is-ok')
    statusForms = forms
    fitStatus()
    if (kind !== statusKind) arrive(statusText, 0.45)
    statusKind = kind
  }

  function chainForms() {
    const n = entries.length
    if (!sum.failing) {
      if (!attempts) return ['ok', [`Chain intact · ${n} of ${n} verify`, `Intact · ${n} of ${n}`]]
      const a = `${attempts} ${attempts === 1 ? 'edit' : 'edits'} attempted`
      // tamper-evident, not tamper-proof: the tally is of edits caught, never of edits refused
      return ['ok', [`Chain intact · ${n} of ${n} verify · ${a}, ${attempts} caught`, `Chain intact · ${a}, ${attempts} caught`, `Intact · ${attempts} of ${attempts} caught`]]
    }
    const alt = sum.altered
    const after = sum.failing - alt.length // rows that are merely downstream of an edit
    if (alt.length === 1) {
      const no = seqNo(entries[alt[0]].seq)
      if (!after) return ['bad', [`Tamper detected · entry ${no} · nothing later to break`, `Tamper detected · ${no} · the head`, `Tamper · ${no}`]]
      const one = after === 1
      return [
        'bad',
        [
          `Tamper detected · entry ${no} · ${after} later ${one ? 'entry no longer verifies' : 'entries no longer verify'}`,
          `Tamper detected · ${no} · ${after} later no longer ${one ? 'verifies' : 'verify'}`,
          `Tamper detected · ${no} · ${after} later ${one ? 'fails' : 'fail'}`,
          `Tamper · ${no} · ${after} later ${one ? 'fails' : 'fail'}`,
        ],
      ]
    }
    const k = alt.length
    return [
      'bad',
      [
        `Tamper detected · ${k} entries altered · ${sum.failing} of ${n} no longer verify`,
        `Tamper detected · ${k} altered · ${sum.failing} of ${n} fail`,
        `Tamper · ${k} altered · ${sum.failing} of ${n} fail`,
        `${k} altered · ${sum.failing} of ${n} fail`,
      ],
    ]
  }

  function showStatus() {
    if (busy === 'verify' && sweep) return
    const n = entries.length
    if (verified) {
      const at = hms(verified.at)
      if (!sum.failing) return setStatus('verified', [`Verified ${at} · ${n} of ${n} hold`, `Verified · ${n} of ${n} hold`])
      const no = seqNo(entries[firstFailing()].seq)
      return setStatus('bad', [
        `Verify failed ${at} · first break at ${no} · ${sum.failing} of ${n} don’t verify`,
        `Verify failed · first break at ${no} · ${sum.failing} of ${n} fail`,
        `Verify failed · ${no} · ${sum.failing} of ${n} fail`,
        `Verify failed · ${no} · ${sum.failing} of ${n}`,
        `Failed · ${no} · ${sum.failing} of ${n}`, // a 320px column: the one above is 4px too long
      ])
    }
    const [kind, forms] = chainForms()
    setStatus(kind, forms)
  }
  const firstFailing = () => Math.max(0, sum.first)

  // ---------- small syncs ----------

  function syncNote() {
    // two phrases; the dot between them is drawn by CSS, so it never starts or ends a line
    note.innerHTML = `<span>Sample data<span class="ledger__note-cur"> · LKR</span></span> <span><b>${hidden}</b> older ${hidden === 1 ? 'entry' : 'entries'} not shown</span>`
  }
  function syncLine() {
    const bad = sum.failing > 0
    if (bad === lineBad) return
    lineBad = bad
    swap(line, bad ? SAID.bad : SAID.ok, !bad)
  }
  function syncHint() {
    const mode = focusRow && !touch ? 'keys' : 'idle'
    if (mode === hintMode) return
    const html =
      mode === 'keys'
        ? '<span class="kbd">↑</span><span class="kbd">↓</span> nudge by 10 &nbsp;·&nbsp; <span class="kbd">Esc</span> puts it back'
        : 'Edit any amount. Hashes are real <span class="nowrap">SHA-256</span>, computed in your browser.'
    if (hintMode) swap(hintIn, html)
    else hintIn.innerHTML = html
    hintMode = mode
  }
  const pristine = () => hidden === FIRST - 1 && entries.length === seed.length && entries.every((e) => e.cents === e.orig)
  function syncButtons() {
    const off = (b, v) => b.setAttribute('aria-disabled', v ? 'true' : 'false')
    off(bVerify, !ready || !!busy)
    off(bAppend, !ready || !!busy)
    off(bRestore, !ready || !!busy || pristine())
  }
  function markEnds() {
    rows.forEach((row, i) => {
      row.el.classList.toggle('is-first', i === 0)
      row.el.classList.toggle('is-head', i === rows.length - 1)
    })
  }
  function emit() {
    const at = sum.altered.length ? sum.altered[0] : null
    const payload = { broken: sum.failing, at, total: entries.length, seq: at == null ? null : entries[at].seq, hidden }
    const key = JSON.stringify(payload)
    if (key === lastKey) return
    lastKey = key
    try {
      ctx.bus?.emit?.('ledger:state', payload)
    } catch {
      /* a listener's problem, not the journal's */
    }
  }

  // ---------- rows ----------

  function makeRow(e) {
    const no = seqNo(e.seq)
    const input = h('input', {
      class: 'ledger__in',
      type: 'text',
      inputmode: 'decimal',
      autocomplete: 'off',
      autocorrect: 'off',
      spellcheck: 'false',
      enterkeyhint: 'done',
      maxlength: '10',
      'aria-label': `Amount in LKR, entry ${no}`,
      'aria-describedby': keysId,
    })
    input.value = money(e.cents)
    const was = h(
      'button',
      { class: 'ledger__was', type: 'button', hidden: true, 'aria-label': `Put ${money(e.orig)} back on entry ${no}` },
      h('span', { class: 'ledger__was-fig', text: money(e.orig) }),
    )
    const sealedEl = h('s', { class: 'ledger__sealed', hidden: true, text: short(e.sealed), title: `Sealed: ${e.sealed}` })
    const nowEl = h('span', { class: 'ledger__now', text: short(e.sealed), title: e.sealed })
    const srWas = h('span', { class: 'sr-only', hidden: true, text: 'sealed as ' })
    const srNow = h('span', { class: 'sr-only', hidden: true, text: ', now computes to ' })
    const stamp = h('span', { class: 't-label ledger__stamp', html: ICON.ok + `<span>${WORD.ok}</span>` })
    const link = h('span', {
      class: 'ledger__link',
      'aria-hidden': 'true',
      html: '<i class="ledger__link-a"></i><i class="ledger__link-b"></i>' + glyph(NEQ, 'ledger__neq'),
    })
    const el = h(
      'div',
      { class: 'ledger__row t-data', role: 'row', 'data-state': 'ok' },
      link,
      h('span', { class: 'ledger__c ledger__c--seq', role: 'cell', text: no }),
      h('span', { class: 'ledger__c ledger__c--time', role: 'cell' }, h('time', { text: e.time })),
      h('span', { class: 'ledger__c ledger__c--desc', role: 'cell', text: e.desc }),
      h('span', { class: 'ledger__c ledger__c--amt', role: 'cell' }, h('span', { class: 'ledger__field' }, input), was),
      h(
        'span',
        { class: 'ledger__c ledger__c--prev', role: 'cell' },
        h('span', { class: 't-label ledger__k', 'aria-hidden': 'true', text: 'Prev' }),
        h('span', { class: 'ledger__v', text: short(e.prev), title: e.prev }),
      ),
      h(
        'span',
        { class: 'ledger__c ledger__c--hash', role: 'cell' },
        h('span', { class: 't-label ledger__k', 'aria-hidden': 'true', text: 'Hash' }),
        srWas,
        sealedEl,
        srNow,
        nowEl,
      ),
      h('span', { class: 'ledger__c ledger__c--state', role: 'cell' }, stamp),
    )
    const row = {
      e,
      el,
      input,
      was,
      sealedEl,
      nowEl,
      srWas,
      srNow,
      stamp,
      link,
      parts: [...link.querySelectorAll('i')],
      neq: link.querySelector('svg'),
      shown: { state: 'ok', now: e.sealed, linkOk: true },
      struck: false, // the sealed hash is on show, struck, beside the one that now computes
      wait: null, // a transition queued behind the cascade
      next: null,
      hold: null, // the timer that will let a waiting row in
    }
    byInput.set(input, row)
    byWas.set(was, row)
    return row
  }

  function removeRow(row) {
    drop(row.wait)
    drop(row.hold)
    still([row.el, ...row.el.querySelectorAll('*')])
    row.el.remove()
  }

  // Nothing in this file tweens with a delay or a stagger. A delayed tween parks its targets at
  // their start values, and whatever else touches them in the meantime leaves them stranded
  // there. A row that has to wait does so under a class, and a timer lets it go.
  //   is-out     the whole row is still to arrive (after RESTORE)
  //   is-unseen  the row is there, its seal is not on yet (before the figure is first seen)
  function release(row, moving) {
    drop(row.hold)
    row.hold = null
    const { classList } = row.el
    if (classList.contains('is-out')) {
      classList.remove('is-out')
      if (moving) arrive(row.el, 0.6)
    }
    if (classList.contains('is-unseen')) {
      classList.remove('is-unseen')
      if (!moving) return
      arrive(row.nowEl, 0.6)
      arrive(row.stamp, 0.6)
      gsap.fromTo(row.parts, { opacity: 0 }, { opacity: 1, duration: 0.5, ease: 'power3.out', clearProps: 'opacity' })
    }
  }

  function rebuild(animate) {
    gen++
    rows.forEach(removeRow)
    list.querySelectorAll('.ledger__row').forEach((el) => {
      still([el, ...el.querySelectorAll('*')]) // ghosts of appends still on their way out
      el.remove()
    })
    rows = entries.map(makeRow)
    rows.forEach((row) => list.append(row.el))
    markEnds()
    syncNote()
    if (animate && !reduced) {
      rows.forEach((row, i) => {
        row.el.classList.add('is-out')
        row.hold = later(i * 0.05, () => release(row, true))
      })
    }
  }

  // the link into a row: whole when its prev is the hash above it, cut when it is not
  function setCut(row, on, how) {
    if (row.el.classList.contains('is-cut') === on) return
    row.el.classList.toggle('is-cut', on)
    const gap = on ? '7px' : '0px'
    if (reduced || how === 'none') {
      still([row.link, row.neq]) // a cut still opening must not finish after this
      gsap.set(row.link, { '--cut': gap })
      gsap.set(row.neq, { opacity: on ? 1 : 0, scaleX: 1 })
      return
    }
    gsap.to(row.link, { '--cut': gap, duration: on ? 0.3 : 0.6, ease: on ? 'expo.out' : 'power2.inOut', overwrite: true })
    if (on) gsap.fromTo(row.neq, { opacity: 0, scaleX: 1.5 }, { opacity: 1, scaleX: 1, duration: 0.45, ease: 'expo.out', overwrite: true })
    else gsap.to(row.neq, { opacity: 0, scaleX: 1.5, duration: 0.3, ease: 'power2.inOut', overwrite: true })
  }

  // how: 'break' | 'heal' | 'swap' | 'none'
  function setRow(row, t, how = 'none') {
    drop(row.wait)
    row.wait = row.next = null
    const before = row.shown
    row.shown = t
    const { e } = row
    const moving = !reduced && how !== 'none'
    const calm = how === 'heal'

    row.el.dataset.state = t.state

    const altered = t.state === 'altered'
    if (row.was.hidden === altered) {
      row.was.hidden = !altered
      if (altered && moving) arrive(row.was)
    }

    const text = short(t.now)
    if (row.nowEl.textContent !== text) {
      row.nowEl.textContent = text
      row.nowEl.title = t.now
      if (moving && how !== 'swap') arrive(row.nowEl, calm ? 0.7 : 0.5, calm ? 'power3.out' : 'expo.out')
    }

    // (asked of the row, not of the element: a struck seal that is still leaving is not hidden yet)
    const differs = t.now !== e.sealed
    if (row.struck !== differs) {
      row.struck = differs
      row.srWas.hidden = row.srNow.hidden = !differs
      if (differs) {
        row.sealedEl.hidden = false
        if (moving) arrive(row.sealedEl)
        else {
          gsap.killTweensOf(row.sealedEl)
          gsap.set(row.sealedEl, { clearProps: 'transform,opacity' })
        }
      } else if (moving) {
        leave(row.sealedEl, () => {
          row.sealedEl.hidden = true
        })
      } else {
        gsap.killTweensOf(row.sealedEl)
        gsap.set(row.sealedEl, { clearProps: 'transform,opacity' })
        row.sealedEl.hidden = true
      }
    }

    setCut(row, !t.linkOk, how)

    if (t.state !== before.state) {
      row.stamp.innerHTML = ICON[t.state] + `<span>${WORD[t.state]}</span>`
      if (moving) arrive(row.stamp, calm ? 0.7 : 0.5, calm ? 'power3.out' : 'expo.out')
    }
  }

  function queueRow(row, t, delay, how) {
    drop(row.wait)
    row.wait = row.next = null
    if (delay <= 0 || reduced) return setRow(row, t, how)
    row.next = t
    row.wait = later(delay, () => {
      row.wait = null
      setRow(row, t, how)
    })
  }

  // anything still queued lands now
  function flush() {
    rows.forEach((row) => {
      if (row.wait && row.next) setRow(row, row.next, 'none')
    })
  }

  // ---------- the chain ----------

  // Recompute the journal from the oldest row on the page, with the amounts as they now read.
  // own: this entry's contents hashed with the prev it recorded -> must equal its seal.
  // now: this entry hashed with what actually precedes it       -> what the seal would have to be.
  async function compute() {
    const out = []
    let run = entries.length ? entries[0].prev : GENESIS // everything off the page is intact
    for (const e of entries) {
      const own = await sha256(canonical(e, e.prev))
      const linkOk = run === e.prev
      const now = linkOk ? own : await sha256(canonical(e, run))
      out.push({ state: own !== e.sealed ? 'altered' : linkOk ? 'ok' : 'broken', now, linkOk })
      run = now
    }
    return out
  }

  // cause: 'edit' (rows change in a cascade) | 'init' | 'append' | 'verify' (rows change at once)
  function paint(res, cause) {
    const before = sum
    const owedOk = !!healWait // a heal was still playing out when this arrived
    drop(healWait)
    healWait = null
    let fresh = 0
    const altered = []
    let failing = 0
    res.forEach((r, i) => {
      const e = entries[i]
      const is = r.state === 'altered'
      if (is && !e.altered) fresh++
      e.altered = is
      if (is) altered.push(i)
      if (r.state !== 'ok') failing++
    })
    sum = { failing, altered, first: res.findIndex((r) => r.state !== 'ok') }

    let healFor = 0 // seconds the reverse cascade will take
    if (cause !== 'edit' || reduced) {
      rows.forEach((row, i) => setRow(row, res[i], 'none'))
    } else {
      const toBad = []
      const toOk = []
      rows.forEach((row, i) => {
        const from = row.shown.state
        const to = res[i].state
        if (from === 'ok' && to !== 'ok') toBad.push(i)
        else if (from !== 'ok' && to === 'ok') toOk.push(i)
      })
      rows.forEach((row, i) => {
        const from = row.shown.state
        const to = res[i].state
        if (from === 'ok' && to !== 'ok') queueRow(row, res[i], toBad.indexOf(i) * BREAK, 'break')
        else if (from !== 'ok' && to === 'ok') queueRow(row, res[i], (toOk.length - 1 - toOk.indexOf(i)) * HEAL, 'heal')
        else setRow(row, res[i], from === to ? 'none' : 'swap')
      })
      healFor = Math.max(0, toOk.length - 1) * HEAL
    }

    syncButtons()
    emit() // the truth goes out at once; the page takes a moment to show it

    // (asked of the entries, not of the cause: an edit whose own repaint was overtaken by a
    // verify or an append still gets announced by whichever repaint lands)
    if (fresh) {
      attempts += fresh
      sfx('bad')
      const first = entries[altered[0]]
      const after = failing - altered.length
      say(
        `Tamper detected. Entry ${seqNo(first.seq)} no longer matches its sealed hash. ` +
          (after ? `${after} later ${after === 1 ? 'entry no longer verifies' : 'entries no longer verify'}.` : 'Nothing later to break.'),
      )
    }

    const healed = cause !== 'init' && before.failing > 0 && !failing // 'init' is RESTORE's rebuild, which speaks for itself
    const verdict = () => {
      healWait = null
      if (healed || (owedOk && !failing)) sfx('ok')
      if (healed) say('Chain intact again. Every hash matches what the journal recorded.')
      syncLine()
      showStatus()
    }
    // a heal is announced when the last row has healed, not before
    if (healed && healFor > 0) healWait = later(healFor + 0.12, verdict)
    else verdict()
  }

  async function refresh(cause) {
    const g = ++gen
    let res
    try {
      res = await compute()
    } catch (err) {
      if (!dead) fail(err)
      return false
    }
    if (dead || g !== gen) return false
    paint(res, cause)
    return true
  }

  // ---------- editing ----------

  function stopSweep() {
    if (busy !== 'verify') return
    drop(sweep)
    sweep = null
    gsap.killTweensOf(scan)
    gsap.set(scan, { clearProps: 'transform,opacity' }) // back under the head rule, unseen
    rows.forEach((row) => row.el.classList.remove('is-pending', 'is-probe'))
    busy = null
  }

  // if something happens before the figure has been seen, or while rows are still arriving,
  // everything that was waiting is simply there
  function settle() {
    introduced = true
    io?.disconnect()
    io = null
    rows.forEach((row) => release(row, false))
  }

  // an amount changed: the only way history gets touched
  function touched() {
    settle()
    stopSweep()
    verified = null
    syncButtons()
    refresh('edit')
  }

  function setCents(row, cents) {
    if (row.e.cents === cents) return
    row.e.cents = cents
    touched()
  }

  function putBack(row, focus) {
    if (!row) return
    row.input.value = money(row.e.orig)
    if (focus) row.input.focus({ preventScroll: true })
    setCents(row, row.e.orig)
  }

  function onInput(ev) {
    const row = byInput.get(ev.target)
    if (!row) return
    const { input } = row
    const raw = input.value
    const clean = cleanAmount(raw)
    if (clean !== raw) {
      const caret = cleanAmount(raw.slice(0, input.selectionStart ?? raw.length)).length
      input.value = clean
      try {
        input.setSelectionRange(caret, caret)
      } catch {
        /* not focused */
      }
    }
    setCents(row, toCents(clean))
  }

  function onKey(ev) {
    const row = byInput.get(ev.target)
    if (!row || ev.altKey || ev.ctrlKey || ev.metaKey) return
    const { input, e } = row
    if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
      ev.preventDefault()
      const step = (ev.shiftKey ? 10000 : 1000) * (ev.key === 'ArrowUp' ? 1 : -1)
      const cents = clamp(e.cents + step, 0, MAX_CENTS)
      input.value = money(cents)
      input.setSelectionRange(input.value.length, input.value.length)
      setCents(row, cents)
    } else if (ev.key === 'Enter') {
      ev.preventDefault()
      input.value = money(e.cents)
      if (touch) input.blur()
      else input.select()
    } else if (ev.key === 'Escape' && e.cents !== e.orig) {
      ev.preventDefault()
      ev.stopPropagation()
      putBack(row, false)
      input.select()
    }
  }

  function onFocusIn(ev) {
    const row = byInput.get(ev.target)
    if (!row) return
    focusRow = row
    syncHint()
  }
  function onFocusOut(ev) {
    const row = byInput.get(ev.target)
    if (!row) return
    row.input.value = money(row.e.cents) // what was typed, written the way a ledger writes it
    if (focusRow === row) focusRow = null
    syncHint()
  }

  function onClick(ev) {
    const btn = ev.target.closest?.('button')
    if (!btn || !fig.contains(btn) || btn.getAttribute('aria-disabled') === 'true') return
    if (btn === bVerify) verify()
    else if (btn === bAppend) append()
    else if (btn === bRestore) restore()
    else if (byWas.has(btn)) putBack(byWas.get(btn), true)
  }

  // ---------- verify ----------

  async function verify() {
    if (busy || dead || !ready) return
    settle()
    busy = 'verify'
    verified = null
    syncButtons()
    flush()
    const g = ++gen
    let res
    try {
      res = await compute()
    } catch (err) {
      if (!dead) fail(err)
      return
    }
    if (dead) return
    if (g !== gen || busy !== 'verify') {
      if (busy === 'verify') busy = null
      syncButtons()
      return
    }
    paint(res, 'verify')

    const n = rows.length
    rows.forEach((row) => row.el.classList.add('is-pending'))
    setStatus('busy', [`Verifying · 0 of ${n}`])

    const check = (i) => {
      const row = rows[i]
      if (!row) return
      row.el.classList.remove('is-pending')
      row.el.classList.add('is-probe')
      if (!reduced) later(0.45, () => row.el.classList.remove('is-probe'))
      else row.el.classList.remove('is-probe')
      arrive(row.stamp, 0.45)
      sfx('tick')
      statusForms = [`Verifying · ${i + 1} of ${n}`]
      statusText.textContent = statusForms[0]
    }
    const done = () => {
      sweep = null
      busy = null
      verified = { at: clock() }
      showStatus()
      syncButtons()
      say(
        sum.failing
          ? `Verification failed at entry ${seqNo(entries[firstFailing()].seq)}. ${sum.failing} of ${n} entries don’t verify.`
          : `Verified. ${n} of ${n} entries hold.`,
      )
    }

    if (reduced) {
      rows.forEach((_, i) => check(i))
      return done()
    }
    // one hairline down the sheet; each row is checked as the line crosses its stamp
    // (layout offsets, not client rects: a row may still be sliding from an append)
    const top = list.offsetTop
    const marks = rows.map((row) => {
      const cell = row.stamp.parentElement
      return top + row.el.offsetTop + cell.offsetTop + row.stamp.offsetTop + row.stamp.offsetHeight / 2
    })
    const end = top + list.offsetHeight
    let next = 0
    const pass = (y) => {
      while (next < n && y >= marks[next] - 0.5) check(next++)
    }
    const tl = track(
      gsap.timeline({
        onComplete: () => {
          live.delete(tl)
          done()
        },
      }),
    )
    sweep = tl
    tl.fromTo(
      scan,
      { y: top, opacity: 1 },
      { y: end, duration: n * SWEEP, ease: 'power2.inOut', onUpdate: () => pass(Number(gsap.getProperty(scan, 'y'))) },
    )
      .add(() => pass(Infinity))
      .to(scan, { opacity: 0, duration: 0.3, ease: 'power3.out', clearProps: 'transform,opacity' })
  }

  // ---------- append: legal ----------

  async function append() {
    if (busy || dead || !ready) return
    if (entries.length >= CAP && entries[0].cents !== entries[0].orig) {
      // the oldest row on the page is the altered one, and it is next to scroll out
      const no = seqNo(entries[0].seq)
      setStatus('refused', [
        `Not appended · ${no} is altered and next to scroll out · evidence stays in view`,
        `Not appended · ${no} is altered · evidence stays in view`,
        `Not appended · put ${no} back first`,
        `Refused · put ${no} back`,
      ])
      statusWait = later(3.6, () => {
        statusWait = null
        showStatus()
      })
      sfx('blip')
      say(`Not appended. Entry ${no} is altered and would scroll out of view. Put it back first, or restore.`)
      return
    }
    settle()
    busy = 'append'
    verified = null
    syncButtons()

    const head = entries[entries.length - 1]
    const [desc, cents] = POOL[pool++ % POOL.length]
    const e = { seq: head.seq + 1, time: hhmm(clock()), desc, cents, orig: cents, prev: head.sealed, altered: false }
    try {
      e.sealed = await sha256(canonical(e, e.prev))
    } catch (err) {
      if (!dead) fail(err)
      return
    }
    if (dead) return

    gen++
    const row = makeRow(e)
    const gone = rows.length >= CAP ? rows[0] : null
    const dy = gone ? gone.el.offsetHeight : 0
    entries.push(e)
    rows.push(row)
    list.append(row.el)
    if (gone) {
      entries.shift()
      rows.shift()
      hidden++
      drop(gone.wait)
      gone.el.classList.add('is-ghost')
      gone.el.setAttribute('aria-hidden', 'true')
      gone.input.disabled = true
      gone.was.disabled = true
    }
    markEnds()
    syncNote()

    if (reduced) {
      gone?.el.remove()
    } else {
      if (gone) {
        // the oldest entry scrolls out under the head rule, stretching as it goes; the rest move up one line.
        // One tween per row, and each takes its row all the way home: a row still arriving from the
        // previous append is carried on from wherever it had got to.
        gsap.to(gone.el, { y: -dy, scaleX: 1.5, opacity: 0, duration: 0.6, ease: 'expo.out', overwrite: true, onComplete: () => gone.el.remove() })
        rows.slice(0, -1).forEach((r) => {
          const from = (Number(gsap.getProperty(r.el, 'y')) || 0) + dy
          gsap.fromTo(
            r.el,
            { y: from },
            { y: 0, scaleX: 1, opacity: 1, duration: 0.6, ease: 'expo.out', overwrite: true, clearProps: 'transform,opacity' },
          )
        })
      }
      gsap.fromTo(
        row.el,
        { y: dy, scaleX: 1.5, opacity: 0 },
        { y: 0, scaleX: 1, opacity: 1, duration: 0.6, ease: 'expo.out', overwrite: true, clearProps: 'transform,opacity' },
      )
    }

    await refresh('append')
    if (dead) return
    sfx('tock')
    say(
      `Appended entry ${seqNo(e.seq)}, sealed onto ${seqNo(head.seq)}.` +
        (gone ? ` The oldest entry scrolled out. ${hidden} older entries not shown.` : '') +
        (sum.failing ? ' It inherits the break.' : ''),
    )
    busy = null
    syncButtons()
  }

  // ---------- restore ----------

  async function restore() {
    if (busy || dead || !ready || pristine()) return
    settle()
    busy = 'restore'
    verified = null
    syncButtons()
    const wasBad = sum.failing > 0
    const inPlace = hidden === FIRST - 1 && entries.length === seed.length
    if (inPlace) {
      // same six rows: put the amounts back and let the chain heal where it stands
      rows.forEach((row) => {
        row.e.cents = row.e.orig
        row.input.value = money(row.e.orig)
      })
      await refresh('edit')
    } else {
      entries = seed.map((e) => ({ ...e }))
      hidden = FIRST - 1
      pool = 0
      rebuild(true)
      await refresh('init')
      if (!dead) sfx(wasBad ? 'ok' : 'blip')
    }
    if (dead) return
    say(`Restored the original ${seed.length} entries.`)
    busy = null
    syncButtons()
  }

  // ---------- arrival: the chain seals itself, oldest first, the first time it is seen ----------

  function introduce() {
    if (introduced) return
    introduced = true
    io?.disconnect()
    io = null
    rows.forEach((row, i) => {
      row.hold = later(0.12 + i * 0.07, () => release(row, true))
    })
  }

  // ---------- life ----------

  function fail(err) {
    console.warn('[ledger] hashing failed', err)
    ready = false
    busy = null
    fallback('The hash didn’t compute, so there is nothing honest to show. Reload and I’ll try again.')
  }

  // one line instead of a figure, and nothing left running behind it
  function fallback(text) {
    live.forEach((t) => t.kill())
    live.clear()
    io?.disconnect()
    io = null
    still([fig, ...fig.querySelectorAll('*')])
    entries = []
    rows = []
    hidden = 0
    sweep = statusWait = healWait = null
    sum = { failing: 0, altered: [], first: -1 }
    body.replaceChildren(h('p', { class: 'ledger__fallback', text }))
    foot.remove()
    fig.dataset.chain = 'ok'
    led.className = 'led'
    statusForms = ['Unavailable']
    statusText.textContent = 'Unavailable'
    say(text)
    emit()
  }

  function fitTouch() {
    if (!touch) return
    const size = parseFloat(getComputedStyle(head).fontSize) || 12.5
    fig.style.setProperty('--k', String(Math.max(1, 16 / size)))
  }

  async function init() {
    const now = clock()
    const at = (minutesAgo) => hhmm(new Date(now.getTime() - minutesAgo * 60000))
    try {
      // Forty older entries. Sample data too, sealed for real, never drawn.
      let prev = GENESIS
      for (let seq = 1; seq < FIRST; seq++) {
        const [desc, cents] = POOL[seq % POOL.length]
        prev = await sha256(canonical({ seq, time: at(SEED[0][2] + (FIRST - seq) * 7), desc, cents }, prev))
      }
      const sealed = []
      for (const [i, [desc, cents, ago]] of SEED.entries()) {
        const e = { seq: FIRST + i, time: at(ago), desc, cents, orig: cents, prev, altered: false }
        e.sealed = prev = await sha256(canonical(e, prev))
        sealed.push(e)
      }
      if (dead) return
      seed = sealed
    } catch (err) {
      if (!dead) fail(err)
      return
    }
    entries = seed.map((e) => ({ ...e }))
    rebuild(false)
    // the seals go on the first time the figure is seen; until then the rows wait without them
    const watch = !reduced && typeof IntersectionObserver === 'function'
    if (watch) rows.forEach((row) => row.el.classList.add('is-unseen'))
    else introduced = true
    ready = true
    fitTouch()
    if (!(await refresh('init')) || introduced) return

    // any part of the figure inside the middle of the viewport counts as seen
    io = new IntersectionObserver(
      (hits) => {
        if (hits.some((hit) => hit.isIntersecting)) introduce()
      },
      { rootMargin: '-10% 0px -10% 0px', threshold: 0 },
    )
    io.observe(fig)
  }

  function destroy() {
    if (dead) return
    dead = true
    ac.abort()
    ro?.disconnect()
    io?.disconnect()
    live.forEach((t) => t.kill())
    live.clear()
    still([fig, ...fig.querySelectorAll('*')])
    fig.remove()
  }

  root.append(fig)
  syncHint()
  syncButtons()

  if (canHash()) {
    syncNote()
    const on = { signal: ac.signal }
    fig.addEventListener('input', onInput, on)
    fig.addEventListener('keydown', onKey, on)
    fig.addEventListener('focusin', onFocusIn, on)
    fig.addEventListener('focusout', onFocusOut, on)
    fig.addEventListener('click', onClick, on)
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => {
        fitStatus()
        fitTouch()
      })
      ro.observe(fig)
    }
    init()
  } else {
    // no secure context, no Web Crypto: say so in one line and stay out of the way
    fallback('I hash in your browser, and this one won’t let me. SHA-256 needs a secure context: HTTPS, or localhost.')
  }

  // verify / append / restore do nothing until the chain is sealed, and nothing after destroy()
  return {
    destroy,
    verify,
    append,
    restore,
    // { broken, at, total } as last emitted on 'ledger:state'
    state: () => ({ broken: sum.failing, at: sum.altered.length ? sum.altered[0] : null, total: entries.length, hidden, attempts }),
    // what is on the page, with the exact strings that were hashed
    entries: () =>
      entries.map((e) => ({
        seq: e.seq,
        time: e.time,
        description: e.desc,
        amount: fixed(e.cents),
        sealedAmount: fixed(e.orig),
        prev: e.prev,
        hash: e.sealed,
        canonical: canonical({ ...e, cents: e.orig }, e.prev),
      })),
  }
}
