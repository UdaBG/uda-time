// Sound for WORLDLINE. Opt-in, off by default, and nothing here is a recording: every
// tone is made on the spot from a few oscillators and two buffers of noise.
//
//   the bed     a low A/E drone that Doppler-shifts with the visitor's signed velocity
//               (forward is blue, so it rises; backward is red, so it sinks), a wind that
//               only exists while they move, and a clock that strikes once per second of
//               their own proper time, so it audibly slows down the faster they go
//   one-shots   short, dry sounds for the interface, tuned to the same A as the bed
//
// No AudioContext exists until enable() is called from a user gesture, and every public
// method is safe to call in any state.

const MASTER = 0.22 // modest on purpose
const A1 = 55 // Hz. Everything pitched is a whole-number ratio above this, so nothing is ever out of tune with the bed.
const FOLLOW = 0.12 // s, time constant of everything that follows scroll speed
const DRIFT = 0.7 // s, time constant of a scene change: about two seconds, door to door
const AHEAD = 0.2 // s of clock handed to the audio thread in advance
const LATE = 0.12 // s: a second found this far behind is still struck; a late tick beats a missing one
const PUMP_MS = 30 // how often the scheduler looks
const MAX_VOICES = 14
const GESTURES = ['pointerdown', 'pointerup', 'click', 'keydown', 'touchend']

// Each layer's own level, before the master.
const LEVEL = { drone: 0.075, fifth: 0.4, ninth: 0.005, wind: 1.3, room: 0.05, clock: 0.15, space: 1.2 }

// What a scene does to the bed: multipliers on the levels above, except `open`, which is
// cents added to the drone's lowpass.
const SCENES = {
  void: { drone: 1, open: 0, fifth: 0, ninth: 0, wind: 1, room: 0, clock: 1, space: 1 },
  // a fifth above, and the filter lets more through
  tunnel: { drone: 1.1, open: 800, fifth: 1, ninth: 0, wind: 1.25, room: 0, clock: 0.7, space: 0.6 },
  // drier and quieter: the visitor has an instrument in their hands
  figure: { drone: 0.5, open: -150, fifth: 0, ninth: 0, wind: 0.55, room: 0.35, clock: 0.5, space: 0.1 },
  // almost no drone, just the tone of a quiet room to read in
  paper: { drone: 0.06, open: -400, fifth: 0, ninth: 0, wind: 0.35, room: 1, clock: 0.6, space: 0.25 },
  // one thin sine a major ninth up
  cone: { drone: 0.85, open: 250, fifth: 0, ninth: 1, wind: 0.8, room: 0, clock: 0.9, space: 1 },
}

// One-shots ignore repeats of the same name inside this many milliseconds.
const GAP = { jump: 250 }
const GAP_DEFAULT = 40

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
const quiet = (fn) => {
  try {
    return fn()
  } catch {}
}

// How motion is heard. beta is |v|/c, dir is +1 forward, -1 backward.
const speed = (beta) => Math.min(1, beta / 0.9)
const bend = (beta, dir) => dir * 200 * beta // cents: ±180 at 0.9c
const cutoff = (beta) => 180 * Math.pow(1400 / 180, speed(beta)) // Hz
const windHz = (beta, dir) => 420 * Math.pow(4.2, speed(beta)) * Math.pow(2, 0.3 * dir * beta) // brighter ahead, darker behind

// A small seeded generator. The noise is the same for every visitor, so the levels are too.
function mulberry(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function whiteNoise(ctx, seconds, rnd) {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate)
  const out = buffer.getChannelData(0)
  for (let i = 0; i < out.length; i++) out[i] = rnd() * 2 - 1
  return buffer
}

// Pink-ish noise (Paul Kellet's filter over white), two unrelated channels so it sits wide.
// The tail is folded into the head, so the loop has no seam to tick on.
function pinkNoise(ctx, seconds, rnd) {
  const rate = ctx.sampleRate
  const len = Math.floor(rate * seconds)
  const fold = Math.floor(rate * 0.06)
  const buffer = ctx.createBuffer(2, len, rate)
  const raw = new Float32Array(len + fold)
  for (let ch = 0; ch < 2; ch++) {
    let b0 = 0
    let b1 = 0
    let b2 = 0
    let b3 = 0
    let b4 = 0
    let b5 = 0
    let b6 = 0
    let power = 0
    for (let i = -4096; i < raw.length; i++) {
      const w = rnd() * 2 - 1
      b0 = 0.99886 * b0 + w * 0.0555179
      b1 = 0.99332 * b1 + w * 0.0750759
      b2 = 0.969 * b2 + w * 0.153852
      b3 = 0.8665 * b3 + w * 0.3104856
      b4 = 0.55 * b4 + w * 0.5329522
      b5 = -0.7616 * b5 - w * 0.016898
      const y = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362
      b6 = w * 0.115926
      if (i >= 0) {
        raw[i] = y
        power += y * y
      }
    }
    const k = 0.25 / Math.sqrt(power / raw.length) // rms of a quarter, whatever the dice said
    const out = buffer.getChannelData(ch)
    for (let i = 0; i < len; i++) {
      if (i < fold) {
        const a = (i / fold) * Math.PI * 0.5
        out[i] = k * (raw[i] * Math.sin(a) + raw[len + i] * Math.cos(a))
      } else out[i] = k * raw[i]
    }
  }
  return buffer
}

// A made-up space for the clock to tick in: noise that dies away over a second and a half
// and grows darker as it goes. Each channel holds exactly one unit of energy, so the send
// level alone decides how wet things are.
function spaceImpulse(ctx, seconds, rnd) {
  const rate = ctx.sampleRate
  const len = Math.floor(rate * seconds)
  const buffer = ctx.createBuffer(2, len, rate)
  const pole = (hz) => 1 - Math.exp((-2 * Math.PI * hz) / rate)
  const thin = pole(260)
  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch)
    let low = 0
    let mud = 0
    let energy = 0
    for (let i = 0; i < len; i++) {
      const t = i / rate
      low += pole(1100 + 7000 * Math.exp(-t * 3.2)) * (rnd() * 2 - 1 - low)
      mud += thin * (low - mud)
      const y = (low - mud) * Math.exp((-6.9 * t) / (seconds * 0.9)) * Math.min(1, t / 0.015)
      out[i] = y
      energy += y * y
    }
    const k = 1 / Math.sqrt(energy)
    for (let i = 0; i < len; i++) out[i] *= k
  }
  return buffer
}

export function createAudio() {
  let ctx = null
  let g = null // the nodes and params we keep hold of once the graph exists
  let top = 20000 // highest frequency worth asking a filter or oscillator for
  let on = false // what the visitor asked for; the context itself may still be waking
  let dead = false
  let scene = 'void'

  // motion, as last reported by the page
  let beta = 0
  let dir = 1
  let gamma = 1
  let properIn = 0
  let properAt = -Infinity
  const sent = { beta: -1, dir: 1 }

  // the clock
  let pumpId = 0
  let pumpedAt = 0
  let proper = 0.4 // seconds on the visitor's own clock
  let struck = 0 // the last whole second already handed to the audio thread

  let sleepId = 0
  let wokeAt = -Infinity
  let complaints = 0
  const live = new Set() // one-shot voices still sounding
  const lastHit = new Map()

  const grumble = (err) => {
    if (complaints++ < 3) console.warn('[audio]', err)
  }

  // ---------------------------------------------------------------- small parts

  const hz = (f) => clamp(f, 20, top)

  const gainTo = (value, dest) => {
    const node = ctx.createGain()
    node.gain.value = value
    if (dest) node.connect(dest)
    return node
  }

  const filter = (type, f, q) => {
    const node = ctx.createBiquadFilter()
    node.type = type
    node.frequency.value = hz(f)
    node.Q.value = q
    return node
  }

  // Every envelope starts and ends on silence, so nothing can click.
  // `back` plays it the other way round: a swell that stops dead.
  const shape = (param, t, peak, attack, dur, back) => {
    if (back) {
      param.setValueAtTime(peak * 0.001, t)
      param.exponentialRampToValueAtTime(peak, t + dur)
      param.linearRampToValueAtTime(0, t + dur + 0.003)
    } else {
      param.setValueAtTime(0, t)
      param.linearRampToValueAtTime(peak, t + attack)
      param.exponentialRampToValueAtTime(peak * 0.001, t + dur)
      param.linearRampToValueAtTime(0, t + dur + 0.004)
    }
  }

  // A voice is one sound: an output gain, the sources feeding it, and everything between.
  // When its last source ends the whole lot is disconnected, so nothing accumulates.
  const voice = (dest, level, pan) => {
    const out = gainTo(level)
    const v = { out, nodes: [out], sources: [], left: 0 }
    if (pan && ctx.createStereoPanner) {
      const side = ctx.createStereoPanner()
      side.pan.value = pan
      out.connect(side)
      side.connect(dest)
      v.nodes.push(side)
    } else out.connect(dest)
    live.add(v)
    return v
  }

  const drop = (v, stop) => {
    if (!live.delete(v)) return
    for (const source of v.sources) {
      source.onended = null
      if (stop) quiet(() => source.stop())
    }
    for (const node of v.nodes) quiet(() => node.disconnect())
  }

  const keep = (v, source, ...nodes) => {
    v.left++
    v.sources.push(source)
    v.nodes.push(source, ...nodes)
    source.onended = () => {
      if (--v.left <= 0) drop(v)
    }
  }

  const hush = () => {
    for (const v of [...live]) drop(v, true)
  }

  // An oscillator under its own envelope. `to` glides the pitch there within `glide` seconds.
  const tone = (v, t, o) => {
    const osc = ctx.createOscillator()
    const env = gainTo(0, o.into || v.out)
    osc.type = o.type || 'sine'
    if (o.to) {
      const glide = o.glide || o.dur
      if (o.back) {
        osc.frequency.setValueAtTime(hz(o.to), t)
        osc.frequency.setValueAtTime(hz(o.to), t + Math.max(0, o.dur - glide))
        osc.frequency.exponentialRampToValueAtTime(hz(o.f), t + o.dur)
      } else {
        osc.frequency.setValueAtTime(hz(o.f), t)
        osc.frequency.exponentialRampToValueAtTime(hz(o.to), t + glide)
      }
    } else osc.frequency.value = hz(o.f)
    shape(env.gain, t, o.peak, o.attack || 0.002, o.dur, o.back)
    osc.connect(env)
    osc.start(t)
    osc.stop(t + o.dur + 0.02)
    keep(v, osc, env)
  }

  // A slice of white noise through one filter (and, with `cap`, a lowpass to take the fizz off), under its own envelope.
  const burst = (v, t, o) => {
    const src = ctx.createBufferSource()
    const band = filter(o.type, o.f, o.q)
    const env = gainTo(0, o.into || v.out)
    src.buffer = g.white
    shape(env.gain, t, o.peak, o.attack || 0.0004, o.dur, o.back)
    src.connect(band)
    if (o.cap) {
      const cap = filter('lowpass', o.cap, -3)
      band.connect(cap)
      cap.connect(env)
      v.nodes.push(cap)
    } else band.connect(env)
    src.start(t, Math.random() * 0.8)
    src.stop(t + o.dur + 0.02)
    keep(v, src, band, env)
  }

  // A struck click: a few milliseconds of band-passed noise for the contact, and a sine
  // that drops into pitch for the body. The clock and the interface share it.
  const click = (dest, t, o) => {
    const v = voice(dest, o.level, o.pan)
    const f = o.f * (0.985 + Math.random() * 0.03) // no two strikes land in quite the same place
    const contact = o.dur * 0.6
    burst(v, o.back ? t + o.dur - contact : t, { type: 'bandpass', f: f * 1.5, q: 1.4, dur: contact, peak: 0.9, back: o.back })
    if (o.body !== 0) tone(v, t, { f: f * 1.2, to: f, glide: 0.012, dur: o.dur, peak: o.body || 0.6, attack: 0.0008, back: o.back })
  }

  // A soft thump, then a short blip that glides a fifth: up for in, down for out.
  const plug = (t, a, p, from, to) => {
    const v = voice(g.sfx, 0.4 * a)
    tone(v, t, { f: 170 * p, to: 68 * p, glide: 0.07, dur: 0.11, peak: 1 })
    burst(v, t, { type: 'lowpass', f: 900 * p, q: 0, dur: 0.018, peak: 0.3 })
    tone(v, t + 0.045, { f: from * p, to: to * p, glide: 0.05, dur: 0.07, peak: 0.55, attack: 0.003 })
  }

  // ---------------------------------------------------------------- one-shots
  // t is when it starts, a the caller's gain (0..1), p their pitch multiplier.

  const recipes = {
    tick: (t, a, p) => click(g.sfx, t, { f: 2640 * p, dur: 0.025, level: 0.5 * a }),
    tock: (t, a, p) => click(g.sfx, t, { f: 1760 * p, dur: 0.035, level: 0.46 * a }),
    hover: (t, a, p) => click(g.sfx, t, { f: 2200 * p, dur: 0.016, level: 0.07 * a, body: 0.3 }),

    cut(t, a, p) {
      const v = voice(g.sfx, 0.6 * a)
      burst(v, t, { type: 'highpass', f: 2600 * p, q: 3, cap: 8000 * p, dur: 0.04, peak: 1, attack: 0.0003 })
    },

    ok(t, a, p) {
      const v = voice(g.sfx, 0.3 * a)
      tone(v, t, { f: 880 * p, dur: 0.09, peak: 0.85, attack: 0.004 })
      tone(v, t + 0.07, { f: 1320 * p, dur: 0.09, peak: 1, attack: 0.004 })
    },

    bad(t, a, p) {
      const v = voice(g.sfx, 0.22 * a)
      const dull = filter('lowpass', 520 * p, 2)
      dull.connect(v.out)
      v.nodes.push(dull)
      tone(v, t, { type: 'sawtooth', f: 110 * p, dur: 0.22, peak: 1, attack: 0.003, into: dull })
      tone(v, t, { type: 'sawtooth', f: (110 * 16 * p) / 15, dur: 0.22, peak: 0.9, attack: 0.003, into: dull })
    },

    plug: (t, a, p) => plug(t, a, p, 660, 990),
    unplug: (t, a, p) => plug(t, a, p, 990, 660),

    sync(t, a, p) {
      const v = voice(g.sfx, 0.26 * a)
      ;[660, 880, 1320].forEach((f, i) => tone(v, t + i * 0.055, { f: f * p, dur: 0.05, peak: 0.8 + i * 0.1 }))
    },

    blip(t, a, p) {
      const v = voice(g.sfx, 0.28 * a)
      tone(v, t, { f: 880 * p, dur: 0.05, peak: 1 })
    },

    // A time jump: a band of noise falls away, turns, and leaves upward. Two bandpasses
    // in a row, so what moves is a shape with edges and not a general brightening.
    jump(t, a, p) {
      const v = voice(g.sfx, 2.2 * a)
      const src = ctx.createBufferSource()
      const bands = [filter('bandpass', 2600 * p, 1.7), filter('bandpass', 2600 * p, 1.7)]
      const env = gainTo(0, v.out)
      src.buffer = g.pink
      src.loop = true
      for (const band of bands) {
        band.frequency.setValueAtTime(hz(2600 * p), t)
        band.frequency.exponentialRampToValueAtTime(hz(230 * p), t + 0.27)
        band.frequency.exponentialRampToValueAtTime(hz(3800 * p), t + 0.7)
      }
      env.gain.setValueAtTime(0, t)
      env.gain.linearRampToValueAtTime(0.7, t + 0.05)
      env.gain.linearRampToValueAtTime(0.4, t + 0.27)
      env.gain.linearRampToValueAtTime(1, t + 0.52)
      env.gain.exponentialRampToValueAtTime(0.001, t + 0.7)
      env.gain.linearRampToValueAtTime(0, t + 0.71)
      src.connect(bands[0])
      bands[0].connect(bands[1])
      bands[1].connect(env)
      src.start(t, Math.random() * 1.2)
      src.stop(t + 0.73)
      keep(v, src, ...bands, env)
    },

    // A sheet drawn out from under the pile: a quarter of a second of soft noise that
    // brightens as it comes free. One wide band, and a cap over it so that it is paper
    // and not hiss. Kept low: only the hover peaks lower.
    paper(t, a, p) {
      const v = voice(g.sfx, 0.5 * a)
      const src = ctx.createBufferSource()
      const band = filter('bandpass', 900 * p, 0.8)
      const cap = filter('lowpass', 4200 * p, -3)
      const env = gainTo(0, v.out)
      src.buffer = g.pink
      band.frequency.setValueAtTime(hz(900 * p), t)
      band.frequency.exponentialRampToValueAtTime(hz(2400 * p), t + 0.25)
      shape(env.gain, t, 1, 0.1, 0.25)
      src.connect(band)
      band.connect(cap)
      cap.connect(env)
      src.start(t, Math.random() * 1.2)
      src.stop(t + 0.27)
      keep(v, src, band, cap, env)
    },
  }

  // ---------------------------------------------------------------- the graph

  function build() {
    const AC = window.AudioContext || window.webkitAudioContext
    ctx = new AC()
    top = ctx.sampleRate * 0.45
    g = { bend: [], sources: [] }
    sent.beta = -1 // a new graph is at rest until it is told otherwise
    const rnd = mulberry(0x5eed)
    const s = SCENES[scene]
    const lite = (navigator.hardwareConcurrency || 8) <= 4 || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches)

    // Master: two faders into one gentle compressor. The bed's fader opens slowly; the
    // one-shots have their own, so a confirmation played right after enable() is not
    // swallowed by the fade.
    const glue = ctx.createDynamicsCompressor()
    glue.threshold.value = -16
    glue.knee.value = 14
    glue.ratio.value = 2.5
    glue.attack.value = 0.012
    glue.release.value = 0.28
    glue.connect(ctx.destination)
    g.master = gainTo(0, glue)
    g.sfx = gainTo(0, glue)
    const bed = gainTo(1, g.master)

    // The drone sits behind a lowpass that opens with speed: two stages, 24 dB an octave,
    // so that at rest almost nothing above the fundamentals gets out.
    g.lowpass = [filter('lowpass', cutoff(0), -3), filter('lowpass', cutoff(0), 5)]
    for (const stage of g.lowpass) stage.detune.value = s.open
    g.droneAmp = gainTo(LEVEL.drone)
    const drone = gainTo(s.drone, bed)
    g.lowpass[0].connect(g.lowpass[1])
    g.lowpass[1].connect(g.droneAmp)
    g.droneAmp.connect(drone)

    // every pitched thing in the bed takes the Doppler bend on its detune
    const osc = (type, f, cents, level, dest) => {
      const node = ctx.createOscillator()
      node.type = type
      node.frequency.value = f * Math.pow(2, cents / 1200)
      node.connect(gainTo(level, dest))
      g.bend.push(node.detune)
      g.sources.push(node)
    }
    // The body: A1 and the E a pure fifth above it, each a sine and a triangle a few cents
    // apart, so each beats once every four or five seconds.
    osc('sine', A1, -3, 0.6, g.lowpass[0])
    osc('triangle', A1, 3, 0.15, g.lowpass[0])
    osc('triangle', A1 * 1.5, -2, 0.2, g.lowpass[0])
    osc('sine', A1 * 1.5, 3, 0.3, g.lowpass[0])
    // The reed: sines and triangles have next to nothing up where the filter opens, so it
    // would open on silence. Two quiet saws carry the overtones it lets through at speed,
    // a cent apart so that those overtones drift against each other.
    osc('sawtooth', A1, 5, 0.5, g.lowpass[0])
    osc('sawtooth', A1 * 1.5, 4, 0.42, g.lowpass[0])

    // tunnel: the fifth again, an octave up
    const fifth = gainTo(s.fifth * LEVEL.fifth, g.lowpass[0])
    osc('triangle', A1 * 3, 2, 1, fifth)

    // cone: B, a major ninth over the A three octaves down, breathing very slowly
    const ninth = gainTo(s.ninth * LEVEL.ninth, bed)
    const breath = gainTo(0.62, ninth)
    osc('sine', A1 * 18, 0, 1, breath)
    const lung = ctx.createOscillator()
    lung.frequency.value = 0.07
    lung.connect(gainTo(0.38, breath.gain))
    g.sources.push(lung)

    // Wind, and the tone of a quiet room, both cut from the same two seconds of noise.
    g.white = whiteNoise(ctx, 1, rnd)
    g.pink = pinkNoise(ctx, 2, rnd)
    const air = ctx.createBufferSource()
    air.buffer = g.pink
    air.loop = true
    g.sources.push(air)
    const thin = filter('highpass', 380, -3) // the wind keeps out of the drone's octaves,
    const soft = filter('lowpass', 5000, -3) // and is air, not hiss
    g.windBand = filter('bandpass', windHz(0, 1), 1)
    g.windAmp = gainTo(0)
    const wind = gainTo(s.wind, bed)
    air.connect(thin)
    thin.connect(g.windBand)
    g.windBand.connect(soft)
    soft.connect(g.windAmp)
    g.windAmp.connect(wind)
    const roomBand = filter('bandpass', 240, 0.45)
    const room = gainTo(s.room * LEVEL.room, bed)
    air.connect(roomBand)
    roomBand.connect(room)

    // The clock, and somewhere for it to tick. Small machines get it dry.
    g.clock = gainTo(s.clock * LEVEL.clock, bed)
    let space = null
    if (!lite) {
      space = gainTo(s.space * LEVEL.space)
      const hall = ctx.createConvolver()
      hall.normalize = false
      hall.buffer = spaceImpulse(ctx, 1.6, rnd)
      g.clock.connect(space)
      space.connect(hall)
      hall.connect(bed)
    }

    // what a scene moves: [param, its key in SCENES, the level that key multiplies]
    g.scene = [
      [drone.gain, 'drone', 1],
      [g.lowpass[0].detune, 'open', 1],
      [g.lowpass[1].detune, 'open', 1],
      [fifth.gain, 'fifth', LEVEL.fifth],
      [ninth.gain, 'ninth', LEVEL.ninth],
      [wind.gain, 'wind', 1],
      [room.gain, 'room', LEVEL.room],
      [g.clock.gain, 'clock', LEVEL.clock],
    ]
    if (space) g.scene.push([space.gain, 'space', LEVEL.space])

    for (const source of g.sources) source.start()

    document.addEventListener('visibilitychange', onVisibility)
    ctx.addEventListener('statechange', nudge)
    for (const type of GESTURES) window.addEventListener(type, nudge, { capture: true, passive: true })
  }

  function scrap() {
    clearInterval(pumpId)
    clearTimeout(sleepId)
    pumpId = sleepId = 0
    quiet(() => {
      document.removeEventListener('visibilitychange', onVisibility)
      for (const type of GESTURES) window.removeEventListener(type, nudge, { capture: true })
    })
    hush()
    const old = ctx
    const parts = g
    ctx = g = null
    if (!old) return
    quiet(() => old.removeEventListener('statechange', nudge))
    const close = () => {
      for (const source of parts ? parts.sources : []) quiet(() => source.stop())
      quiet(() => old.state !== 'closed' && old.close && Promise.resolve(old.close()).catch(() => {}))
    }
    // if it is sounding, let it fall silent before the context goes
    if (old.state === 'running' && parts && parts.master) {
      quiet(() => {
        parts.master.gain.setTargetAtTime(0, old.currentTime, 0.02)
        parts.sfx.gain.setTargetAtTime(0, old.currentTime, 0.02)
      })
      setTimeout(close, 140)
    } else close()
  }

  // ---------------------------------------------------------------- motion and scenes

  const drive = (t) => {
    if (Math.abs(beta - sent.beta) < 0.002 && dir === sent.dir && !(beta === 0 && sent.beta !== 0)) return
    sent.beta = beta
    sent.dir = dir
    const cents = bend(beta, dir)
    for (const param of g.bend) param.setTargetAtTime(cents, t, FOLLOW)
    for (const stage of g.lowpass) stage.frequency.setTargetAtTime(cutoff(beta), t, FOLLOW)
    g.droneAmp.gain.setTargetAtTime(LEVEL.drone * (1 + 1.5 * speed(beta)), t, FOLLOW)
    g.windBand.frequency.setTargetAtTime(hz(windHz(beta, dir)), t, FOLLOW)
    g.windAmp.gain.setTargetAtTime(LEVEL.wind * speed(beta), t, FOLLOW)
  }

  const colour = (tau) => {
    const s = SCENES[scene]
    const t = ctx.currentTime
    for (const [param, key, level] of g.scene) param.setTargetAtTime(s[key] * level, t, tau)
  }

  // ---------------------------------------------------------------- the clock

  // One second of proper time. A dilated second is also a longer, lower one, and a
  // visitor travelling backwards hears it the wrong way round: a swell that ends on the
  // second, so it has to start that much early.
  const strike = (t, second) => {
    const tock = second & 1
    const slow = Math.pow(gamma, -0.2)
    const dur = (tock ? 0.045 : 0.034) / slow
    const back = dir < 0 && beta > 0.05
    click(g.clock, back ? Math.max(ctx.currentTime + 0.005, t - dur) : t, {
      f: (tock ? 1240 : 1860) * slow,
      dur,
      level: tock ? 1.15 : 1,
      pan: tock ? 0.22 : -0.22,
      back,
    })
  }

  // The lookahead scheduler. Timers are too loose to tick on, so every pass works out
  // where the visitor's clock stands and hands the audio thread any second that falls
  // inside the next AHEAD seconds, with its exact time. A second the page stalled through
  // is struck at once if it is only just gone, and otherwise skipped: never a late burst.
  const pump = () => {
    try {
      if (!ctx || !g || ctx.state !== 'running') return
      const now = ctx.currentTime
      const dt = clamp(now - pumpedAt, 0, 0.25)
      pumpedAt = now
      drive(now)

      // the page's own count of proper time if it shares one, ours if it doesn't
      const wall = performance.now()
      if (wall - properAt < 250) proper = properIn + (wall - properAt) / 1000 / gamma
      else proper += dt / gamma

      const whole = Math.floor(proper)
      if (whole + 1 < struck) struck = whole // the count was wound back
      if (whole > struck) {
        const behind = (proper - whole) * gamma
        struck = whole
        if (behind < LATE && live.size < MAX_VOICES) strike(now + 0.005, whole)
      }
      const due = (whole + 1 - proper) * gamma // wall seconds to the next one: gamma per second of proper time
      if (whole + 1 > struck && due < AHEAD) {
        struck = whole + 1
        if (live.size < MAX_VOICES) strike(now + Math.max(0.005, due), whole + 1)
      }
    } catch (err) {
      grumble(err)
    }
  }

  // ---------------------------------------------------------------- waking and sleeping

  const resume = () => {
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return Promise.resolve()
    let asked
    try {
      asked = Promise.resolve(ctx.resume()).catch(() => {})
    } catch {
      return Promise.resolve()
    }
    // without a real gesture the browser may never answer, and nobody should wait on that
    return Promise.race([asked, new Promise((done) => setTimeout(done, 700))])
  }

  const wake = (tau) => {
    clearTimeout(sleepId)
    sleepId = 0
    const t = ctx.currentTime
    g.master.gain.setTargetAtTime(MASTER, t, tau)
    g.sfx.gain.setTargetAtTime(MASTER, t, 0.005)
    if (!pumpId) {
      wokeAt = performance.now()
      pumpedAt = t
      pumpId = setInterval(pump, PUMP_MS)
    }
    return resume()
  }

  const sleep = (tau, after) => {
    clearInterval(pumpId)
    clearTimeout(sleepId)
    pumpId = 0
    const t = ctx.currentTime
    g.master.gain.setTargetAtTime(0, t, tau)
    g.sfx.gain.setTargetAtTime(0, t, tau)
    sleepId = setTimeout(() => {
      sleepId = 0
      if (!ctx || (on && !document.hidden)) return
      hush()
      quiet(() => Promise.resolve(ctx.suspend()).catch(() => {}))
    }, after)
  }

  // A context can be left suspended or interrupted behind our back (autoplay rules, a
  // phone call on iOS). Any gesture, or any change of its state, is a chance to bring it back.
  function nudge() {
    if (on && ctx && !sleepId && !document.hidden && ctx.state !== 'running') resume()
  }

  function onVisibility() {
    try {
      if (!ctx || !g || !on) return
      if (document.hidden) sleep(0.04, 200)
      else wake(0.25)
    } catch (err) {
      grumble(err)
    }
  }

  // ---------------------------------------------------------------- public

  async function enable() {
    if (dead) return false
    try {
      if (!ctx) build()
      on = true
      if (!document.hidden) await wake(0.3) // about 1.2 s to full level
    } catch (err) {
      grumble(err)
      if (!g || !g.scene) {
        // the graph never finished: there is nothing to turn on
        on = false
        scrap()
      }
    }
    return on
  }

  function disable() {
    if (!on) return
    on = false
    try {
      if (ctx && g) sleep(0.08, 420) // 45 dB down by the time it suspends
    } catch (err) {
      grumble(err)
    }
  }

  return {
    get enabled() {
      return on
    },

    enable,
    disable,

    async toggle() {
      if (on) {
        disable()
        return false
      }
      return enable()
    },

    // Called every frame, so it only takes notes; the scheduler passes them on.
    // `proper` is optional: hand over the page's own count of proper time (seconds) and
    // the clock strikes exactly when that count rolls over a whole second.
    setMotion(m) {
      try {
        if (!m) return
        beta = typeof m.beta === 'number' && m.beta > 0 ? Math.min(m.beta, 0.985) : 0
        gamma = 1 / Math.sqrt(1 - beta * beta)
        dir = typeof m.dir === 'number' && m.dir < 0 ? -1 : 1
        // a count too large to add a thirtieth of a second to would stop the clock for good, so it is not taken
        if (typeof m.proper === 'number' && Math.abs(m.proper) < 1e9) {
          properIn = m.proper
          properAt = performance.now()
        }
      } catch {}
    },

    setScene(name) {
      try {
        const next = typeof name === 'string' && has(SCENES, name) ? name : 'void'
        if (next === scene) return
        scene = next
        // asleep, or still fading in, there is nobody to hear a crossfade: just be there
        const audible = on && ctx && ctx.state === 'running' && performance.now() - wokeAt > 600
        if (ctx && g) colour(audible ? DRIFT : 0.03)
      } catch (err) {
        grumble(err)
      }
    },

    sfx(name, opts) {
      try {
        if (!on || !g || ctx.state !== 'running' || typeof name !== 'string' || !has(recipes, name)) return
        const now = performance.now()
        const since = now - (lastHit.get(name) ?? -Infinity)
        if (since < (GAP[name] || GAP_DEFAULT) || live.size >= MAX_VOICES) return
        const a = opts && typeof opts.gain === 'number' ? clamp(opts.gain, 0, 1) : 1
        const p = opts && typeof opts.pitch === 'number' && opts.pitch > 0 ? clamp(opts.pitch, 0.25, 4) : 1
        if (!(a > 0)) return
        lastHit.set(name, now)
        // a run of the same sound (months flying past the playhead) is a ratchet, not a
        // row of full-size ticks: the closer together they land, the smaller each one is
        const thin = clamp(0.45 + (0.55 * (since - GAP_DEFAULT)) / 120, 0.45, 1)
        recipes[name](ctx.currentTime + 0.008, a * thin, p)
      } catch (err) {
        grumble(err)
        hush() // a half-built voice must not be left hanging
      }
    },

    dispose() {
      dead = true
      on = false
      quiet(scrap)
    },
  }
}
