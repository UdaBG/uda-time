// The story, as data. One list says what the threads are doing at each point of the page;
// another says what moment in time each point of the page stands for.
import { FORM } from './gl/threads.js'

const mid = (sel, f = 0.5) => [sel, f, 0.5] // f of the way down the element sits at mid-viewport

const HERO = { alpha: 0.3, density: 0.6, width: 1.3, pulse: 1.0, twist: 0.5, radMin: 2.3, radMax: 8.8, noise: 0.46, travel: 0.5, drift: 1.1, figure: 1, smear: 0, parallax: 0 }
const WARP = { alpha: 0.56, width: 1.5, pulse: 1.15, twist: 2.1, radMin: 1.05, radMax: 5.6, noise: 0.26, ry: 0, travel: 3.6, drift: 4.5, tint: -0.3, fov: 50, figure: 0, smear: 1 }
const CALM = { alpha: 0.2, width: 1.2, pulse: 0.8, twist: 0.35, radMin: 3.4, radMax: 9.5, noise: 0.5, travel: 0.4, drift: 0.8 }
// reading chapters with nothing to draw get an empty stage, not a wallpaper of lines
const FIELD = { alpha: 0, width: 1.2, pulse: 0.5, drift: 0.9, density: 0.2 }

// `aim` turns the hero's vortex so that its vanishing point sits behind his head, wherever
// the layout has put him: every line on the first screen converges on the man in it.
// (the knot's radius, in the stage's own units: main.js needs it to size the knot on a phone)
export const KNOT_R = 1.55
// (how long the straightened lines are, in the same units: main.js needs it to know whether,
// centred off to one side, they still cross the whole screen)
export const FREE_SPAN = 18
const TANGLE = { alpha: 0.2, knotR: KNOT_R, x: 0.4, y: 0.02, spin: 0.55, pulse: 0.45, width: 1.15, stagger: 1.5 }
const FREE = { alpha: 0.34, order: 3.1, x: 0, y: 0.02, spin: 0, pulse: 1.1, span: FREE_SPAN, stagger: 1.5 }

// `decoupled`: once the visitor has finished chapter 03, it stays finished.
// `narrow`: a phone-width layout (one column; figures sized and placed for it).
// `stacked`: the three rules are laid out as one column, text above figure.
// `holdCone`: on a narrow layout, whether the footer is long enough for the receipt to be
// lying over the cone's apex before the page ends.
// `coneEnd`: on a narrow layout that still has room beside the receipt, where in that room
// the cone ends up ({ x, y } in viewport halves) and over how much of the page's last
// stretch it appears (`lead`, in viewport heights).
// `knotSpot`: on a narrow layout, where the knot stands and how large ({ x, y, scale }): in the
// gap between the sentence under the heading and the counters, whatever that gap is (or, on a
// phone held sideways, beside the heading). A short, wide window gets one too, although it is
// not narrow: there the knot stands to the right of all the words, and `knotSpot.stay` says
// where the lines it becomes are centred, so that it comes undone where it stands instead of
// travelling to the middle of the screen across the heading (`knotSpot.span`: how long those
// lines have to be to reach the far edge of the screen from there).
// `knotLine`: the height (viewport halves) of the rule above chapter 03's counters. Once the
// knot is undone his own line comes to rest exactly on that rule, so the numbers hang from
// the worldline and it never runs through a sentence.
export const buildStory = (aim = { rx: 0, ry: -0.27 }, { decoupled = false, narrow = false, stacked = narrow, holdCone = true, coneEnd = null, knotSpot = null, knotLine = 0 } = {}) => {
  const stay = typeof knotSpot?.stay === 'number' ? { x: knotSpot.stay, span: knotSpot.span ?? FREE_SPAN } : null
  const FREED = { ...FREE, mineY: knotLine, ...stay }
  // (on a phone there is no right-hand half to stand the knot in: it sits in the middle,
  // under the heading and its sentence, sized to the room there is)
  const TANGLED = { ...TANGLE, mineY: knotLine, ...(narrow || knotSpot ? { x: knotSpot?.x ?? 0, y: knotSpot?.y ?? -0.17, scale: knotSpot?.scale ?? 1 } : null) }
  // (stacked, the text runs edge to edge, so the ruled page behind rule i is drawn at half strength)
  const q = stacked ? 0.5 : 1
  // The three rules are for reading, so nothing runs behind their sentences: the river and
  // the lanes travel in the seams *between* the blocks, and ride up the page with them.
  const SEAM_2 = ['#rule-2', 1] // between rule ii and rule iii
  const SEAM_3 = ['#rule-3', 1] // between rule iii and chapter 03
  const RIVER = { bundleH: 0.2, bundleD: 0.4, pulse: 1.1, splitGap: 0.3, parallax: 0 }
  const RIBBON = { laneCount: 6, laneGap: 0.085, laneSpread: 0.12, pulse: 0.9, hero: 0, parallax: 0 }
  // where the light cone stands: in the right-hand margin, or (phone) in the gap left for it
  const CONE = narrow ? { x: 0, y: -1.4, rx: 0.3, coneAngle: 0.62, scale: 0.6 } : { x: 0.46, y: -0.04, rx: 0.3, coneAngle: 0.66 }
  // ...and where it is when the page ends, on a narrow layout: underneath the receipt (a
  // phone, where the paper is as wide as the screen), or small, in the room beside it
  const UNDER = { alpha: 0.4, past: 1, future: 1, x: 0.16, y: 0.1, rx: 0.34, coneAngle: 0.7, pulse: 1.0 }
  const BESIDE = coneEnd && { ...UNDER, x: coneEnd.x, y: coneEnd.y, coneAngle: 0.62, scale: 0.6 }
  return [
  // now · he sits inside a slow, sparse vortex
  { at: ['#now', 0], form: FORM.TUNNEL, p: { ...HERO, ...aim } },
  { at: ['#now', 0.08], form: FORM.TUNNEL, p: { ...HERO, ...aim } },
  // leaving the present: the figure is drawn out into streaks, row by row
  { at: ['#now', 0.64], form: FORM.TUNNEL, p: { ...HERO, alpha: 0.5, density: 1.04, twist: 1.15, radMin: 1.7, radMax: 7.2, travel: 1.7, drift: 2.6, tint: -0.3, fov: 43, smear: 1, rx: aim.rx * 0.45, ry: aim.ry * 0.45 } },
  // ...and the vortex tightens around where he was
  { at: ['#now', 0.96], form: FORM.TUNNEL, p: { ...WARP, alpha: 0.5, twist: 1.6, travel: 2.6, tint: -0.3, fov: 46 } },
  // rewind: the tunnel. It reddens by itself: the colour of everything follows the playhead
  { at: ['#rewind', 0.08], form: FORM.TUNNEL, p: WARP },
  { at: ['#rewind', 0.9], form: FORM.TUNNEL, p: WARP },
  // undated · arriving: everything slows and opens out around the print
  { at: ['#origin', 0.3], form: FORM.TUNNEL, p: CALM },
  { at: ['#origin', 0.59], form: FORM.TUNNEL, p: CALM },
  { at: ['#origin', 0.96], form: FORM.TUNNEL, p: { ...CALM, alpha: 0 } },
  // 01 · the figure on the page is the editing timeline; the stage keeps out of its way
  { at: mid('#cut', 0.3), form: FORM.LANES, p: { alpha: 0, laneCount: 3, laneGap: 1.3, laneSpread: 0.045, pulse: 0.7, span: 18, z: -1.2 } },
  { at: mid('#cut', 0.82), form: FORM.LANES, p: { alpha: 0, laneCount: 3, laneGap: 1.3, laneSpread: 0.045, pulse: 0.7, span: 18, z: -1.2 } },
  // 02 · intro
  { at: mid('.chapter__in--intro', 0.5), form: FORM.FIELD, p: FIELD },
  // i. the ruled page of a ledger (every line the same: nobody's entry is special)
  { at: mid('#rule-1', 0.36), form: FORM.STRAIGHT, p: { alpha: 0.26 * q, order: 11, pulse: 0.7, span: 18, hero: 0 } },
  { at: mid('#rule-1', 0.7), form: FORM.STRAIGHT, p: { alpha: 0.26 * q, order: 11, pulse: 0.7, span: 18, hero: 0 } },
  // (the page is put away before rule ii arrives, so nothing drifts across its heading)
  { at: mid('#rule-1', 1), form: FORM.STRAIGHT, p: { alpha: 0, order: 11, pulse: 0.7, span: 18, hero: 0 } },
  // ii. one river that can become two (the sync figure drives `split`). It comes up the page
  // in the seam under rule ii, and is gone again before that seam reaches the top.
  { at: mid('#rule-2', 0.12), form: FORM.RIVER, ride: SEAM_2, p: { ...RIVER, alpha: 0 } },
  { at: mid('#rule-2', 0.3), form: FORM.RIVER, ride: SEAM_2, p: { ...RIVER, alpha: 0.05 } },
  { at: mid('#rule-3', 0.3), form: FORM.RIVER, ride: SEAM_2, p: { ...RIVER, alpha: 0.05 } },
  { at: mid('#rule-3', 0.48), form: FORM.RIVER, ride: SEAM_2, p: { ...RIVER, alpha: 0 } },
  // iii. six lanes that never touch, in the seam under rule iii (all four keys hang off
  // rule iii, so they keep their order whatever the layout does)
  { at: mid('#rule-3', 0.52), form: FORM.LANES, ride: SEAM_3, p: { ...RIBBON, alpha: 0 } },
  { at: mid('#rule-3', 0.66), form: FORM.LANES, ride: SEAM_3, p: { ...RIBBON, alpha: 0.09 } },
  { at: ['#rule-3', 1, 0.3], form: FORM.LANES, ride: SEAM_3, p: { ...RIBBON, alpha: 0.09 } },
  // 03 · everything coupled to everything else, decoupled by scrolling (and it stays that way)
  { at: ['#knot', 0], form: decoupled ? FORM.STRAIGHT : FORM.KNOT, p: decoupled ? FREED : TANGLED },
  { at: ['#knot', 0.14], form: decoupled ? FORM.STRAIGHT : FORM.KNOT, p: decoupled ? FREED : TANGLED },
  // (done by 72% of the way through, so the cleared frame holds for a while before the
  // scene lets go)
  { at: ['#knot', 0.72], form: FORM.STRAIGHT, p: FREED, ease: 'linear' },
  { at: ['#knot', 1], form: FORM.STRAIGHT, p: { alpha: 0.3, order: 3.1, pulse: 1.1, span: FREE_SPAN, mineY: knotLine, ...stay } },
  // one request through three systems: again the figure on the page draws it, not the stage
  { at: mid('.chapter__in--trace', 0.5), form: FORM.LANES, p: { alpha: 0, laneCount: 3, laneGap: 1.05, laneSpread: 0.045, pulse: 1.2, span: 18 } },
  // now · builds, instruments
  { at: mid('#builds', 0.35), form: FORM.FIELD, p: FIELD },
  { at: mid('#stack', 0.6), form: FORM.FIELD, p: FIELD },
  // off the clock: paper covers the stage
  { at: ['#offclock', 0, 0.2], form: FORM.FIELD, p: { ...FIELD, alpha: 0 } },
  { at: ['#offclock', 1, 0.9], form: FORM.CONE, p: { ...CONE, alpha: 0, past: 1, future: 0.02 } },
  // next · the light cone: the past converges on now, the future opens
  ...(narrow
    ? [
        // A phone has no margin to stand the cone in, so the layout leaves a gap for it under
        // the sentence that points at it, and the cone rides in that gap as the page scrolls:
        // each key puts the apex where the middle of the gap is at that moment.
        { at: ['.next__gap', 0.5, 1.2], form: FORM.CONE, p: { ...CONE, y: -1.4, alpha: 0.4, past: 1, future: 0.02, pulse: 0.9 }, ease: 'linear' },
        { at: ['.next__gap', 0.5, 0.55], form: FORM.CONE, p: { ...CONE, y: -0.1, alpha: 0.42, past: 1, future: 1, pulse: 1.0 }, ease: 'linear' },
        { at: ['.next__gap', 0.5, 0.16], form: FORM.CONE, p: { ...CONE, y: 0.68, alpha: 0.1, past: 1, future: 1, pulse: 1.0 }, ease: 'linear' },
        { at: ['.contact', 1, 0.62], form: FORM.CONE, p: { ...CONE, y: 0.68, alpha: 0, past: 1, future: 1, pulse: 1.0 } },
        // ...and comes back for the last screen. Either way it stays dark until the contact
        // rows are out of its way: beside the receipt it appears over the page's last stretch,
        // under the receipt it develops only once the paper is lying over its apex.
        ...(BESIDE
          ? [...(coneEnd.lead ? [{ at: ['#next', 1, 1 + coneEnd.lead], form: FORM.CONE, p: { ...BESIDE, alpha: 0 } }] : []), { at: ['#next', 1, 1], form: FORM.CONE, p: BESIDE }]
          : [...(holdCone ? [{ at: ['[data-receipt]', 0, 0.45], form: FORM.CONE, p: { ...UNDER, alpha: 0 } }] : []), { at: ['#next', 1, 1], form: FORM.CONE, p: UNDER }]),
      ]
    : [
        { at: ['#next', 0, 0.45], form: FORM.CONE, p: { ...CONE, alpha: 0.4, past: 1, future: 0.02, pulse: 0.9 } },
        { at: ['#next', 0.42, 0.5], form: FORM.CONE, p: { ...CONE, alpha: 0.42, past: 1, future: 1, pulse: 1.0 } },
        { at: ['#next', 1, 1], form: FORM.CONE, p: { alpha: 0.4, past: 1, future: 1, x: 0.46, y: 0.1, rx: 0.34, coneAngle: 0.7, pulse: 1.0 } },
      ]),
  ]
}

export const story = buildStory()

// ---------------------------------------------------------------------------------------
// Time. The dock at the bottom is his CV drawn as an editing timeline; these anchors say
// which moment each scroll position stands for. `now` is the visitor's actual present.

export const ORIGIN_T = 2022.5 // "date unknown": drawn off the left end of the ruler
export const FUTURE_SPAN = 0.8 // how much not-yet-rendered future the ruler shows, in years

export const timeAnchors = (now) => [
  [['#now', 0], now],
  [['#rewind', 0.06], now],
  [['#rewind', 0.8], ORIGIN_T], // (early enough for "????" to be read before the scene fades)
  [['#origin', 1], ORIGIN_T],
  [['#cut', 0, 0.55], 2023.0],
  [['#cut', 1, 0.5], 2024.0],
  [['#onfix', 1, 0.5], 2025.36],
  [['#ifs', 1, 0.5], now],
  [['#offclock', 1, 1], now],
  [['#next', 0.3, 0.5], now],
  [['#next', 1, 1], now + FUTURE_SPAN * 0.8],
]

// Dates are drawn only as precisely as they are known. The record gives years for Tringledo
// and OnFixSuite, so those clips have soft ends that span the whole year in question; the
// start at IFS has a month (May 2025), so its edge is hard. The move from intern to Associate
// Software Engineer there is known only as "2026", and one employer is one clip, so it is not
// drawn as a cut: the chapter slug and the short version carry it in words.
export const clips = (now) => [
  { lane: 0, from: ORIGIN_T - 0.18, to: 2022.97, label: 'Undated', when: 'date unknown', kind: 'hatch', goto: 'origin' },
  { lane: 0, from: 2023.0, to: 2025.0, label: 'Tringledo', when: '2023 to 2024', goto: 'cut', softIn: 1, softOut: 1 },
  { lane: 0, from: 2025.33, to: now, label: 'IFS R&D', when: 'May 2025 to now', goto: 'ifs', open: true },
  { lane: 1, from: 2024.0, to: now, label: 'OnFixSuite', when: '2024 to now', goto: 'onfix', open: true, softIn: 1 },
  { lane: 1, from: now + 0.012, to: now + FUTURE_SPAN, label: 'Not rendered yet', kind: 'future', goto: 'next' },
  { lane: 2, from: ORIGIN_T - 0.18, to: now, label: 'Univ. of Kelaniya · BSc (Hons) Software Engineering', when: 'in progress', kind: 'ghost', softIn: 0.5, open: true, goto: 'next' },
]

// where a click on the timeline (or a nav link) should land for each chapter
export const GOTO = {
  now: ['#now', 0],
  rewind: ['#rewind', 0.3],
  origin: ['#origin', 0.5],
  cut: ['#cut', 0, 0.1],
  onfix: ['#onfix', 0, 0.1],
  ifs: ['#knot', 0.02],
  builds: ['#builds', 0, 0.1],
  stack: ['#stack', 0, 0.1],
  offclock: ['#offclock', 0.02],
  next: ['#next', 0, 0.12],
}

export const chapters = {
  now: 'Now',
  rewind: 'Rewinding',
  origin: 'The oldest frame',
  cut: '01 · Tringledo',
  onfix: '02 · OnFixSuite',
  ifs: '03 · IFS R&D',
  builds: 'Now · Builds',
  stack: 'Now · Stack',
  offclock: 'Off the clock',
  next: 'Not rendered yet',
}
