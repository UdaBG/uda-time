// The stage: one transparent WebGL canvas that sits between the giant hero type (behind)
// and the reading layer (in front). It owns the camera, the threads and the hero figure.
import * as THREE from 'three'
import { Threads, FORM } from './threads.js'
import { Portrait } from './portrait.js'
import { state, clamp, damp, lerp } from '../core/state.js'

// All colours on this site are authored as plain sRGB numbers and blended that way,
// exactly like CSS does, so three's colour management stays out of it.
THREE.ColorManagement.enabled = false

const FOV = 40
const CAM_Z = 6
const BONE = [0xe8 / 255, 0xe2 / 255, 0xd4 / 255]
// The drawing buffer stops growing here. Fill cost and memory scale with it. The limit is a
// 4K panel's worth of pixels: a 1920 x 1080 window is still drawn at a full 2x, and only
// windows larger than that (a 5K display, say) are drawn a little below it.
const MAX_PIXELS = 8.3e6

export class Stage {
  constructor(canvas, { portraitUrl, maxDpr } = {}) {
    this.canvas = canvas
    const lowPower = state.touch || (navigator.hardwareConcurrency || 8) <= 4
    this.maxDpr = maxDpr || (lowPower ? 1.5 : 2)

    // No multisampling, and no asking for the discrete GPU: the ribbons antialias themselves
    // (threads.js) and the plate's dots are drawn analytically, so 4x MSAA bought nothing for
    // its fill time and its four-fold buffer, on two draw calls.
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: true,
      premultipliedAlpha: true,
      stencil: false,
    })
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    this.renderer.setClearColor(0x000000, 0)

    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 220)
    this.camera.position.set(0, 0, CAM_Z)

    this.threads = new Threads({
      count: lowPower ? 300 : 620,
      segments: lowPower ? 72 : 110,
    })
    // the figure that the threads form can be moved around the frame as one object
    this.rig = new THREE.Group()
    this.rig.add(this.threads.mesh)
    this.scene.add(this.rig)

    this.portrait = portraitUrl ? new Portrait(portraitUrl) : null
    if (this.portrait) this.scene.add(this.portrait.mesh)

    this.heroSlot = null
    this.fovKick = 0
    this.gain = 1 // master fade for the threads (the intro brings them up)
    this.expose = 1 // how much light has reached the plate in the hero (the intro runs it up from 0)
    this.dwell = 0 // seconds spent standing still in front of it
    this.active = true

    this.resize()
  }

  get worldPerPx() {
    return (2 * CAM_Z * Math.tan((FOV * Math.PI) / 360)) / state.h
  }
  // how far the camera stands from the plane the figures are drawn on, in screen pixels
  get eye() {
    return CAM_Z / this.worldPerPx
  }

  setHeroSlot(el) {
    this.heroSlot = el
    this.placePortrait()
  }

  placePortrait() {
    if (!this.portrait || !this.heroSlot) return
    const r = this.heroSlot.getBoundingClientRect()
    this.portrait.place(r, state.w, state.h, this.worldPerPx, this.dpr || 1)
  }

  resize() {
    // (the threads are normalised to the buffer's pixel ratio, so a lower one costs some
    // sharpness and no brightness)
    const dpr = Math.min(devicePixelRatio || 1, this.maxDpr, Math.sqrt(MAX_PIXELS / Math.max(1, state.w * state.h)))
    this.dpr = dpr
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(state.w, state.h, false)
    this.camera.aspect = state.w / state.h
    this.camera.updateProjectionMatrix()
    this.threads.resize(state.w, state.h, dpr)
    this.placePortrait()
  }

  // p: the director's parameter set for this frame
  update(dt, p) {
    const u = this.threads.u
    // With reduced motion nothing here runs on the clock: the scene's time stands still (no
    // drift, no travelling pulses, no sway), and only the visitor's own scrolling changes it.
    const clock = state.reduced ? 0 : dt
    const t = (u.uTime.value += clock)

    // --- relativity of scrolling -------------------------------------------------
    const beta = state.beta
    const signed = clamp(state.vel / 5200, -1, 1)
    u.uStretch.value = damp(u.uStretch.value, beta, 6, dt)
    // moving forward in the story blueshifts the scene; going back redshifts it
    u.uShift.value = damp(u.uShift.value, clamp(signed * (p.doppler ?? 1) + (p.tint ?? 0), -1, 1), 5, dt)
    u.uTravel.value += state.vel * dt * 0.012 * (p.travel ?? 1) + clock * (p.drift ?? 0.6)
    // aberration: at speed, everything bunches towards the direction of travel
    this.fovKick = damp(this.fovKick, beta * 16 * (p.warp ?? 1), 5, dt)
    const fov = (p.fov ?? FOV) + this.fovKick
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov
      this.camera.updateProjectionMatrix()
    }

    // --- pointer parallax ----------------------------------------------------------
    const ptr = state.pointer
    ptr.sx = damp(ptr.sx, ptr.nx, 3.5, dt)
    ptr.sy = damp(ptr.sy, ptr.ny, 3.5, dt)
    const par = state.touch || state.reduced ? 0 : (p.parallax ?? 1)
    this.camera.position.x = ptr.sx * 0.16 * par
    this.camera.position.y = -ptr.sy * 0.1 * par
    this.camera.position.z = p.camZ ?? CAM_Z
    this.camera.lookAt(0, 0, 0)

    // --- colour: the light of the moment being shown ---------------------------------
    if (p.heat) {
      const k = clamp(dt * 6)
      const c = u.uColor.value
      const h = u.uMine.value
      // the bundle keeps most of the bone of the page; his own thread is the pure colour
      c.r = lerp(c.r, lerp(BONE[0], p.heat[0], 0.72), k)
      c.g = lerp(c.g, lerp(BONE[1], p.heat[1], 0.72), k)
      c.b = lerp(c.b, lerp(BONE[2], p.heat[2], 0.72), k)
      h.r = lerp(h.r, p.heat[0], k)
      h.g = lerp(h.g, p.heat[1], k)
      h.b = lerp(h.b, p.heat[2], k)
      if (this.portrait) this.portrait.uniforms.uInk.value.copy(h)
    }

    // --- formation -----------------------------------------------------------------
    u.uA.value = p.a
    u.uB.value = p.b
    u.uMix.value = p.mix
    u.uStagger.value = p.stagger
    u.uAlpha.value = p.alpha * this.gain
    u.uWidth.value = p.width
    u.uPulse.value = p.pulse
    u.uHero.value = p.hero
    u.uDensity.value = p.density
    u.uTwist.value = p.twist
    u.uRadMin.value = p.radMin
    u.uRadMax.value = p.radMax
    u.uNoise.value = p.noise
    u.uCenter.value.set(p.centerX, p.centerY)
    u.uSplit.value = p.split
    u.uSplitGap.value = p.splitGap
    u.uBundle.value.set(p.bundleH, p.bundleD)
    u.uLaneCount.value = Math.round(p.laneCount)
    u.uLaneGap.value = p.laneGap
    u.uLaneSpread.value = p.laneSpread
    u.uKnotR.value = p.knotR
    u.uConeAngle.value = p.coneAngle
    u.uFuture.value = p.future
    u.uPast.value = p.past
    u.uSpan.value = p.span
    u.uOrder.value = p.order
    // `mineY` is where on the screen his line should lie (viewport halves, 0 = the middle);
    // the shader wants it in the rig's own units
    u.uMineY.value = ((p.mineY - p.y) * this.viewH * 0.5) / Math.max(0.001, p.scale * this.fit)

    this.rig.position.set(p.x * this.viewW * 0.5, p.y * this.viewH * 0.5, p.z)
    // spin is a sway amplitude, so it can be faded to nothing without the figure whipping round
    this.rig.rotation.set(p.rx + Math.sin(t * 0.17) * p.spin * 0.35, p.ry + Math.sin(t * 0.23) * p.spin, p.rz)
    this.rig.scale.setScalar(p.scale * this.fit)

    // --- the figure ----------------------------------------------------------------
    if (this.portrait) {
      const pu = this.portrait.uniforms
      pu.uSmear.value = p.smear
      pu.uOpacity.value = p.figure
      pu.uShift.value = u.uShift.value
      this.portrait.mesh.visible = p.figure > 0.003 && !!pu.uMap.value
      // light keeps arriving for as long as you stand still: the plate gets a little denser
      // (not with reduced motion: there, a page at rest is a picture at rest)
      const still = this.portrait.mesh.visible && p.smear < 0.02 && beta < 0.02 && this.expose >= 1
      this.dwell = still ? Math.min(this.dwell + clock, 60) : damp(this.dwell, 0, 1.5, dt)
      pu.uExpose.value = this.expose * (1 + 0.38 * (1 - Math.exp(-this.dwell / 9)))
      if (this.portrait.mesh.visible) this.placePortrait()
    }

    // (the stage rests only once nothing of it can be seen any more: where a whole bundle
    // crosses in one point, as at the apex of the cone, an alpha of 0.004 is still a bright dot)
    this.active = p.alpha > 0.0001 || (this.portrait?.mesh.visible ?? false)
  }

  // visible world size at z = 0, so chapters can place figures in viewport fractions
  get viewH() {
    return 2 * CAM_Z * Math.tan((FOV * Math.PI) / 360)
  }
  get viewW() {
    return this.viewH * (state.w / state.h)
  }
  // on narrow screens the horizontal figures (river, lanes, cone) need to shrink to fit
  get fit() {
    return clamp(state.w / state.h / 1.25, 0.5, 1)
  }

  render() {
    if (!this.active) {
      if (!this._cleared) {
        this.renderer.clear()
        this._cleared = true
      }
      return
    }
    this._cleared = false
    this.renderer.render(this.scene, this.camera)
  }
}

export { FORM, lerp }
