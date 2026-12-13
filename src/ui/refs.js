// Cross-references. An instrument in the stack list carries the chapters it turned up in as
// small numbers (plain links: they work without this file). Pointing at an instrument, or at
// one of its numbers, lights those chapters' clips on the timeline, and every other
// instrument that was in the room at the time.

export function initRefs() {
  const spec = document.querySelector('.spec')
  const tools = spec
    ? [...spec.querySelectorAll('[data-ref]')].map((el) => ({
        el,
        ids: el.dataset.ref.split(' '),
        links: [...el.querySelectorAll('a[data-goto]')],
      }))
    : []
  const tl = () => document.querySelector('.tl')

  // null clears; otherwise the chapters to light
  let shown = ''
  function show(ids) {
    const key = ids ? ids.join(' ') : ''
    if (key === shown) return
    shown = key
    const on = !!ids
    spec?.classList.toggle('is-reffing', on && tools.length > 0)
    tl()?.classList.toggle('is-reffing', on)
    for (const t of tools) {
      t.el.classList.toggle('is-ref', on && t.ids.some((id) => ids.includes(id)))
      for (const a of t.links) a.classList.toggle('is-ref', on && ids.includes(a.dataset.goto))
    }
    for (const clip of document.querySelectorAll('.tl .clip')) {
      clip.classList.toggle('is-ref', on && ids.includes(clip.dataset.goto) && !clip.classList.contains('clip--ghost'))
    }
  }

  // what a thing under the pointer refers to: one chapter for a number, all of its own for a name
  const refsOf = (target) => {
    const a = target.closest?.('.refs a[data-goto]')
    if (a) return [a.dataset.goto]
    const holder = target.closest?.('[data-ref]')
    return holder ? holder.dataset.ref.split(' ') : null
  }

  // a touch has no hover: a tap on a name holds its references until the next tap elsewhere
  let held = null
  let pointer = 'mouse'
  document.addEventListener('pointerdown', (e) => (pointer = e.pointerType || 'mouse'), { passive: true })

  for (const zone of document.querySelectorAll('.spec, .build[data-ref]')) {
    zone.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return
      show(refsOf(e.target) || held)
    })
    zone.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return
      show(held)
    })
    zone.addEventListener('focusin', (e) => show(refsOf(e.target) || held))
    zone.addEventListener('focusout', () => show(held))
  }
  document.addEventListener('click', (e) => {
    if (pointer === 'mouse') return
    const holder = e.target.closest?.('.spec [data-ref]')
    // (a tap on a number is a jump to that chapter, which hud.js handles)
    if (holder && !e.target.closest('a')) {
      const ids = holder.dataset.ref.split(' ')
      held = held && held.join(' ') === ids.join(' ') ? null : ids
    } else held = null
    show(held)
  })
}
