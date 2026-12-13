// Threads — the worldlines.
// Every thread is a screen-space ribbon whose path is computed on the GPU from
// (seed, t). The same few hundred threads are re-formed into each chapter's figure
// by blending between "formations", so the whole story is one continuous line.
import * as THREE from 'three'

export const FORM = {
  TUNNEL: 0, // threads run in depth around the camera axis (hero, jumps)
  RIVER: 1, // one horizontal bundle that can split into two timelines and re-merge
  LANES: 2, // strict parallel lanes that never touch
  KNOT: 3, // a tangled ball
  STRAIGHT: 4, // perfectly ordered parallel lines
  CONE: 5, // past + future light cone through a single point
  FIELD: 6, // quiet, deep, slow — for reading
}

const vert = /* glsl */ `
  precision highp float;

  attribute float aT;
  attribute float aSide;
  attribute vec4 aSeed;
  attribute float aIdn;
  attribute float aRank;

  uniform float uTime;
  uniform float uTravel;
  uniform vec2 uRes;
  uniform int uA;
  uniform int uB;
  uniform float uMix;
  uniform float uStagger;
  uniform float uSeg;

  uniform float uTwist;
  uniform float uRadMin;
  uniform float uRadMax;
  uniform float uNoise;
  uniform vec2 uCenter;

  uniform float uSplit;
  uniform float uSplitGap;
  uniform vec2 uBundle;
  uniform float uLaneCount;
  uniform float uLaneGap;
  uniform float uLaneSpread;
  uniform float uKnotR;
  uniform vec3 uKnotCenter;
  uniform float uConeAngle;
  uniform float uFuture;
  uniform float uPast;
  uniform vec3 uConeCenter;
  uniform float uSpan;
  uniform float uOrder;
  uniform float uMineY;

  uniform float uWidth;
  uniform float uRatio;
  uniform float uAlpha;
  uniform float uGain;
  uniform float uDensity;
  uniform float uHero;
  uniform float uPulse;
  uniform float uStretch;
  uniform float uShift;
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform vec3 uCool;
  uniform vec3 uMine;

  varying float vSide;
  varying vec4 vLight;

  const float TAU = 6.28318530718;

  // The story's alphas were tuned by eye on a 4x multisampled buffer. There, a ribbon thinner
  // than a pixel was lit from an edge term extrapolated past its own sides and came out
  // brighter than its geometry says: several times brighter when thin and faint, hardly at
  // all when wide or already bright. This is that response, measured on such a buffer and
  // fitted (w: the ribbon's width in px of a 2x buffer; x: the light it carries, per channel),
  // so the same numbers still give the same picture now that nothing leans on multisampling.
  vec4 seen(float w, vec4 x) {
    w = max(w, 0.3);
    x = max(x, 0.0);
    float lift = 0.185 * pow(w, -3.8);
    float knee = 0.94 * pow(w, 1.85);
    return x * (1.0 + lift / (1.0 + pow(x / knee, vec4(0.95 + 1.6 * w))));
  }

  float wob(float x, float ph) {
    return sin(x + ph) * 0.6 + sin(x * 2.17 + ph * 1.7) * 0.3 + sin(x * 4.31 + ph * 2.9) * 0.1;
  }

  vec3 fTunnel(float t, vec4 s, float idn) {
    float z = mix(5.2, -74.0, t);
    float zz = z + uTravel;
    float ang = s.x * TAU + uTwist * z * 0.045 + uTime * 0.02 * (0.4 + s.z);
    float rad = mix(uRadMin, uRadMax, pow(s.y, 0.75));
    rad *= 1.0 + 0.16 * sin(zz * 0.11 + s.w * TAU);
    vec2 n = vec2(wob(zz * 0.09, s.x * 40.0), wob(zz * 0.08, s.y * 53.0 + 2.0)) * uNoise;
    return vec3(cos(ang) * rad + n.x + uCenter.x, sin(ang) * rad + n.y + uCenter.y, z);
  }

  vec3 fRiver(float t, vec4 s, float idn) {
    float x = (t - 0.5) * uSpan;
    vec2 c = vec2(s.y, s.z) - 0.5;
    float grp = step(0.5, s.x) * 2.0 - 1.0;
    float win = smoothstep(-3.4, -1.3, x) * (1.0 - smoothstep(1.3, 3.4, x));
    float y = c.x * uBundle.x * (1.0 - 0.45 * uSplit * win) + grp * uSplit * uSplitGap * win;
    y += 0.045 * wob(x * 1.1 + uTime * 0.25, s.w * TAU);
    float z = c.y * uBundle.y + 0.05 * wob(x * 0.9 - uTime * 0.2, s.x * 31.0);
    return vec3(x, y, z);
  }

  vec3 fLanes(float t, vec4 s, float idn) {
    float x = (t - 0.5) * uSpan;
    float lane = floor(s.x * uLaneCount);
    float y = (lane - (uLaneCount - 1.0) * 0.5) * uLaneGap + (s.y - 0.5) * uLaneGap * uLaneSpread;
    float z = (s.z - 0.5) * 0.5;
    return vec3(x, y, z);
  }

  vec3 fKnot(float t, vec4 s, float idn) {
    // a ball of yarn: each thread wanders over a sphere at its own frequencies
    float u = t * TAU;
    float f1 = 1.0 + floor(s.x * 4.0);
    float f2 = 2.0 + floor(s.y * 5.0);
    float f3 = 1.0 + floor(s.z * 3.0);
    float th = f1 * u + s.w * TAU + uTime * 0.04 * (s.z - 0.5);
    float ph = f2 * u + s.x * TAU;
    float r = uKnotR * (0.5 + 0.5 * abs(sin(f3 * u * 0.5 + s.y * TAU)));
    r *= 0.72 + 0.28 * s.z;
    vec3 k = r * vec3(sin(th) * cos(ph), sin(th) * sin(ph), cos(th));
    return k + uKnotCenter;
  }

  vec3 fStraight(float t, vec4 s, float idn) {
    float x = (t - 0.5) * uSpan;
    float y = (fract(idn + 0.5) - 0.5) * uOrder;
    // his own line can be asked to run somewhere particular (along a rule on the page, say)
    y = mix(y, uMineY, step(idn, 0.0001));
    return vec3(x, y, (s.z - 0.5) * 0.12);
  }

  vec3 fCone(float t, vec4 s, float idn) {
    float ang = s.x * TAU + uTime * 0.035;
    float onSurface = step(0.42, s.y);
    float slope = mix(mix(0.08, 0.92, s.z), 1.0, onSurface) * uConeAngle;
    float h = (t - 0.5) * 2.0;
    h = clamp(h, -uPast, uFuture) * 2.6;
    float r = abs(h) * slope;
    return vec3(cos(ang) * r, h, sin(ang) * r) + uConeCenter;
  }

  vec3 fField(float t, vec4 s, float idn) {
    // quiet and deep, for reading: long slow swells, most threads far away
    float x = (t - 0.5) * uSpan * 2.2;
    float z = -5.0 - s.y * 22.0;
    float y = (fract(idn + 0.5) - 0.5) * 16.0;
    y += 0.9 * sin(x * 0.16 + s.w * TAU + uTime * 0.05) + 0.35 * sin(x * 0.41 - uTravel * 0.03 + s.x * 17.0);
    return vec3(x, y, z);
  }

  vec3 formation(int id, float t, vec4 s, float idn) {
    if (id == 0) return fTunnel(t, s, idn);
    if (id == 1) return fRiver(t, s, idn);
    if (id == 2) return fLanes(t, s, idn);
    if (id == 3) return fKnot(t, s, idn);
    if (id == 4) return fStraight(t, s, idn);
    if (id == 5) return fCone(t, s, idn);
    return fField(t, s, idn);
  }

  float heroFlag;

  vec3 P(float t) {
    vec4 s = aSeed;
    vec3 a = formation(uA, t, s, aIdn);
    vec3 b = formation(uB, t, s, aIdn);
    float m = clamp(uMix * (1.0 + uStagger) - s.w * uStagger, 0.0, 1.0);
    m = m * m * (3.0 - 2.0 * m);
    return mix(a, b, m);
  }

  void main() {
    heroFlag = step(aIdn, 0.0001) * uHero;
    float dt = 1.0 / uSeg;
    float t0 = aT;
    vec3 p0 = P(t0);
    vec3 p1 = P(t0 + dt);

    vec4 v0 = viewMatrix * modelMatrix * vec4(p0, 1.0);
    vec4 v1 = viewMatrix * modelMatrix * vec4(p1, 1.0);
    vec4 c0 = projectionMatrix * v0;
    vec4 c1 = projectionMatrix * v1;

    vec2 s0 = c0.xy / max(c0.w, 0.0001) * uRes;
    vec2 s1 = c1.xy / max(c1.w, 0.0001) * uRes;
    vec2 d = s1 - s0;
    float dl = length(d);
    d = dl > 0.0001 ? d / dl : vec2(1.0, 0.0);
    vec2 nrm = vec2(-d.y, d.x);

    float depth = max(-v0.z, 0.05);
    float persp = clamp(6.0 / depth, 0.35, 3.2);
    // The width is authored in px of a 2x buffer. A ribbon under 2 px of this buffer would
    // miss pixel centres and break into dashes, so it is never drawn thinner than that, and
    // the light the widening adds is taken back out below: one picture at any pixel ratio.
    float w0 = uWidth * persp * mix(1.0, 2.6, heroFlag);
    float wpx = w0 * uRatio;
    float w = max(wpx, 2.0);
    c0.xy += nrm * aSide * w / uRes * c0.w;
    gl_Position = c0;

    // depth fade: far threads dissolve, very near ones thin out
    float fog = (1.0 - smoothstep(14.0, 78.0, depth)) * smoothstep(0.2, 1.6, depth);

    // pulses of light travelling along the thread, i.e. the direction of time
    float sp = 0.035 + 0.05 * aSeed.z;
    float ph = fract(aT * (1.5 + 2.5 * aSeed.x) - uTime * sp - uTravel * 0.03 + aSeed.w);
    float tail = mix(0.12, 0.55, clamp(uStretch, 0.0, 1.0));
    float pulse = smoothstep(0.0, tail, ph) * (1.0 - smoothstep(tail, tail + 0.04, ph));
    float body = 0.34 + 0.66 * aSeed.y;

    // threads fade at both of their own ends
    float ends = smoothstep(0.0, 0.03, aT) * (1.0 - smoothstep(0.97, 1.0, aT));

    // quiet chapters thin the bundle out: only the first uDensity share of the threads is drawn
    float vis = clamp((uDensity - aRank) * 28.0, 0.0, 1.0);
    float a = uAlpha * fog * ends * vis * (body * 0.55 + pulse * uPulse);
    // his own line keeps a floor of light under it, and the floor leaves with the bundle: it
    // must not be the one thing still on screen when the rest has faded out
    a = mix(a, uAlpha * fog * ends * 1.9 + 0.25 * fog * ends * smoothstep(0.0, 0.05, uAlpha), heroFlag);

    vec3 col = uColor;
    col = mix(col, uCool, clamp(uShift, 0.0, 1.0) * 0.85);
    col = mix(col, uHot, clamp(-uShift, 0.0, 1.0) * 0.85);
    col = mix(col, uMine, heroFlag);

    vSide = aSide;
    // (a thinner bundle gets more light per thread; his own line is one line either way)
    vLight = seen(w0, a * vec4(col, 1.0)) * (wpx / w) * mix(uGain, 1.0, heroFlag);
  }
`

const frag = /* glsl */ `
  precision highp float;
  varying float vSide;
  varying vec4 vLight;
  void main() {
    // clamped: a multisampled buffer extrapolates vSide past the ribbon's edges
    float e = clamp(1.0 - abs(vSide), 0.0, 1.0);
    // premultiplied light: adds over dark, and stays a valid colour for the compositor
    gl_FragColor = vLight * (e * e * (3.0 - 2.0 * e));
  }
`

// what the look was tuned with: a 2x buffer, and this many threads
const TUNED_RATIO = 2
const TUNED_COUNT = 620

export class Threads {
  constructor({ count = TUNED_COUNT, segments = 110 } = {}) {
    this.count = count
    this.segments = segments

    const base = new THREE.InstancedBufferGeometry()
    const n = (segments + 1) * 2
    const aT = new Float32Array(n)
    const aSide = new Float32Array(n)
    const pos = new Float32Array(n * 3)
    for (let i = 0; i <= segments; i++) {
      aT[i * 2] = aT[i * 2 + 1] = i / segments
      aSide[i * 2] = -1
      aSide[i * 2 + 1] = 1
    }
    const idx = []
    for (let i = 0; i < segments; i++) {
      const a = i * 2
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
    base.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    base.setAttribute('aT', new THREE.BufferAttribute(aT, 1))
    base.setAttribute('aSide', new THREE.BufferAttribute(aSide, 1))
    base.setIndex(idx)

    // deterministic seeds: the same visitor sees the same threads every time
    let s = 20260417
    const rnd = () => {
      s = (s + 0x6d2b79f5) | 0
      let t = Math.imul(s ^ (s >>> 15), 1 | s)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const seeds = new Float32Array(count * 4)
    const idn = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      seeds[i * 4] = rnd()
      seeds[i * 4 + 1] = rnd()
      seeds[i * 4 + 2] = rnd()
      seeds[i * 4 + 3] = rnd()
      idn[i] = i / (count - 1)
    }
    // thread zero is his: keep it central and calm in every formation
    seeds[0] = 0.5
    seeds[1] = 0.5
    seeds[2] = 0.5
    seeds[3] = 0.0
    base.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4))
    base.setAttribute('aIdn', new THREE.InstancedBufferAttribute(idn, 1))
    // rank: a bit-reversed order, so that any first fraction of the threads is evenly spread
    const rank = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      let r = 0
      for (let b = 0; b < 10; b++) if (i & (1 << b)) r |= 1 << (9 - b)
      rank[i] = r / 1024
    }
    base.setAttribute('aRank', new THREE.InstancedBufferAttribute(rank, 1))
    base.instanceCount = count

    this.uniforms = {
      uTime: { value: 0 },
      uTravel: { value: 0 },
      uRes: { value: new THREE.Vector2(1, 1) },
      uA: { value: FORM.TUNNEL },
      uB: { value: FORM.TUNNEL },
      uMix: { value: 0 },
      uStagger: { value: 0.6 },
      uSeg: { value: segments },

      uTwist: { value: 1 },
      uRadMin: { value: 1.6 },
      uRadMax: { value: 7.5 },
      uNoise: { value: 0.35 },
      uCenter: { value: new THREE.Vector2(0, 0) },

      uSplit: { value: 0 },
      uSplitGap: { value: 0.82 },
      uBundle: { value: new THREE.Vector2(0.9, 0.7) },
      uLaneCount: { value: 6 },
      uLaneGap: { value: 0.52 },
      uLaneSpread: { value: 0.34 },
      uKnotR: { value: 1.35 },
      uKnotCenter: { value: new THREE.Vector3(0, 0, 0) },
      uConeAngle: { value: 0.78 },
      uFuture: { value: 1 },
      uPast: { value: 1 },
      uConeCenter: { value: new THREE.Vector3(0, 0, 0) },
      uSpan: { value: 16 },
      uOrder: { value: 3.3 },
      uMineY: { value: 0 },
      uDensity: { value: 1.04 },

      uWidth: { value: 1.5 },
      uRatio: { value: 1 }, // this buffer's pixel ratio over the tuned one
      uAlpha: { value: 0.5 },
      // light per thread: a thinner bundle (low-power devices) still adds up to the same scene
      uGain: { value: TUNED_COUNT / count },
      uHero: { value: 1 },
      uPulse: { value: 0.9 },
      uStretch: { value: 0 },
      uShift: { value: 0 },
      uColor: { value: new THREE.Color('#e8e2d4') },
      uHot: { value: new THREE.Color('#ff5420') },
      uCool: { value: new THREE.Color('#a9c4ff') },
      uMine: { value: new THREE.Color('#fff6ea') },
    }

    const material = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: this.uniforms,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneFactor,
    })

    this.mesh = new THREE.Mesh(base, material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 10
  }

  // plain numeric params that GSAP can tween; applied to uniforms every frame
  get u() {
    return this.uniforms
  }

  setForm(a, b = a, mix = 0) {
    this.uniforms.uA.value = a
    this.uniforms.uB.value = b
    this.uniforms.uMix.value = mix
  }

  resize(w, h, dpr) {
    this.uniforms.uRes.value.set(w * dpr, h * dpr)
    this.uniforms.uRatio.value = dpr / TUNED_RATIO
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
