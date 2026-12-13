// A point on the page, described relative to an element, resolved to a scroll position.
//   [sel, q]     -> the element is q of the way through its pinned travel
//                   (0: its top meets the viewport top, 1: its bottom meets the viewport bottom)
//   [sel, f, o]  -> element top + f * element height - o * viewport height
export function anchorY(at) {
  const [sel, a, b] = at
  const el = typeof sel === 'string' ? document.querySelector(sel) : sel
  if (!el) return null
  const r = el.getBoundingClientRect()
  const top = r.top + scrollY
  const vh = innerHeight
  const y = b === undefined ? top + a * Math.max(0, r.height - vh) : top + a * r.height - b * vh
  return Math.max(0, y)
}
