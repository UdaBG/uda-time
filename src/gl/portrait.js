// The figure in the hero, drawn the way a detector would draw him: as a plate of single
// arrivals of light. Each cell of the plate either has been hit or has not; the brighter a
// part of him is, the more of its cells have been hit. The dots never move. When "now"
// lets go, every row is drawn out into lines, back towards the past (which, on this site,
// is to the left): a point that lasts is a line.
import * as THREE from 'three'

const vert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const frag = /* glsl */ `
  precision highp float;
  uniform sampler2D uMap; // the plate: r = how much light a point sends, g = his silhouette
  uniform float uSmear;   // 0 at rest .. 1 fully drawn out into lines
  uniform float uFrac;    // share of the plane's width the photograph occupies (its right-hand end)
  uniform float uOpacity;
  uniform float uExpose;  // 0 = no light has arrived yet, 1 = exposed; a little more with patience
  uniform float uShift;   // -1 red (receding into the past) .. +1 blue
  uniform float uFloor;   // how far up the bottom fade reaches
  uniform vec2 uPx;       // size of the photograph on screen, in device pixels
  uniform float uCell;    // size of one cell of the plate, in device pixels
  uniform float uDot;     // radius of one arrival, in device pixels
  uniform vec3 uInk;
  uniform vec3 uHot;
  uniform vec3 uCool;
  uniform vec3 uVoid;
  varying vec2 vUv;

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  vec2 plate(vec2 uv) {
    vec2 c = texture2D(uMap, clamp(uv, 0.0, 1.0)).rg;
    return c * step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  }

  // One layer of the plate. Cells of a grid, each holding at most one arrival, somewhere
  // inside it. Three layers at different pitches, laid over each other, have no grid left.
  float arrivals(vec2 p, vec2 cells, float sc, vec2 off, float seed) {
    vec2 g = p * cells * sc + off;
    vec2 id = floor(g);
    vec2 j = (vec2(hash(id + 7.1 + seed), hash(id.yx + 1.7 + seed)) - 0.5) * 0.56;
    vec2 f = fract(g) - 0.5 - j;
    vec2 at = (id + 0.5 + j - off) / (cells * sc);
    float density = plate(at).r * smoothstep(0.0, uFloor, at.y);
    float hit = clamp((density * uExpose - hash(id + 17.0 + seed * 3.0)) * 16.0, 0.0, 1.0);
    float cs = uCell / sc;
    float r = uDot / cs * sqrt(hit);
    float aa = 0.8 / cs;
    return (1.0 - smoothstep(r - aa, r + aa, length(f))) * step(0.001, hit) * (0.72 + 0.28 * hash(id + 5.0 + seed));
  }

  void main() {
    // the photograph sits at the right-hand end of the plane; the rest is room for lines
    vec2 p = vec2((vUv.x - (1.0 - uFrac)) / uFrac, vUv.y);
    vec2 cells = uPx / uCell;

    float gy = p.y * cells.y;
    float row = floor(gy);
    float band = floor(p.y * 24.0 + 0.7 * sin(p.y * 57.0));
    float h1 = hash(vec2(row, 3.0));
    float h2 = hash(vec2(row, 9.0));
    float hb = hash(vec2(band, 5.0));

    // every row lets go at a moment of its own: whole bands first, then single lines
    float start = 0.5 * (0.62 * hb + 0.38 * h1);
    float k = clamp((uSmear - start) / 0.5, 0.0, 1.0);
    float ks = k * k * (3.0 - 2.0 * k);

    // a front sweeps through the row from its leading edge; whatever it has passed is
    // drawn out behind it as a line of the light it is touching
    float front = mix(-0.03, 1.06, ks);
    float beyond = max(front - p.x, 0.0);
    float line = step(0.0005, beyond);

    float a = 0.0;
    float body = 0.0;
    if (line < 0.5) {
      if (p.x <= 1.0 && p.y <= 1.0) {
        a = arrivals(p, cells, 1.0, vec2(0.0), 0.0);
        a = max(a, arrivals(p, cells, 1.27, vec2(13.7, 5.3), 19.0));
        a = max(a, arrivals(p, cells, 0.83, vec2(3.1, 29.9), 31.0));
        // he stands in front of the word behind him: the plate is opaque where he is
        body = plate(p).g * smoothstep(0.0, 0.35, uExpose) * (1.0 - smoothstep(0.55, 0.95, k));
      }
    } else {
      // drawn out, the same light is a line: some rows have one, brighter where he is brighter
      vec2 src = plate(vec2(front, (row + 0.5) / cells.y));
      float density = src.r * smoothstep(0.0, uFloor, p.y);
      float on = clamp((density * 1.7 - hash(vec2(row, 31.0))) * 6.0, 0.0, 1.0) * min(uExpose, 1.0);
      float len = (0.1 + 2.5 * ks) * (0.3 + 0.7 * h2);
      float trail = exp(-beyond / len * 2.2) * (0.55 + 0.45 * h1);
      float aa = 0.8 / uCell;
      a = (1.0 - smoothstep(0.24 - aa, 0.24 + aa, abs(fract(gy) - 0.5))) * on * trail;
    }

    // a row that has been drawn out all the way thins to nothing; lines never end on a hard edge
    a *= 1.0 - smoothstep(0.7, 1.0, k);
    a *= smoothstep(0.0, 0.1, vUv.x);

    vec3 col = uInk;
    col = mix(col, uCool, clamp(uShift, 0.0, 1.0) * 0.85);
    col = mix(col, uHot, clamp(-uShift, 0.0, 1.0) * 0.85);

    float cover = max(a, body);
    gl_FragColor = vec4(col * a + uVoid * (cover - a), cover) * uOpacity;
    if (gl_FragColor.a < 0.004) discard;
  }
`

export class Portrait {
  constructor(url, { aspect = 687 / 703, frac = 0.3 } = {}) {
    this.aspect = aspect
    this.frac = frac
    this.uniforms = {
      uMap: { value: null },
      uSmear: { value: 0 },
      uFrac: { value: frac },
      uOpacity: { value: 1 },
      uExpose: { value: 1 },
      uShift: { value: 0 },
      uFloor: { value: 0.16 },
      uPx: { value: new THREE.Vector2(687, 703) },
      uCell: { value: 3.8 },
      uDot: { value: 1.2 },
      uVoid: { value: new THREE.Color('#0b0b0c') },
      uInk: { value: new THREE.Color('#f4eee2') },
      uHot: { value: new THREE.Color('#ff5a1f') },
      uCool: { value: new THREE.Color('#a9c4ff') },
    }
    this.material = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: this.uniforms,
      transparent: true,
      depthTest: true,
      depthWrite: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    })
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material)
    this.mesh.renderOrder = 1
    this.mesh.frustumCulled = false
    this.mesh.visible = false

    this.loaded = new Promise((resolve) => {
      new THREE.TextureLoader().load(
        url,
        (tex) => {
          tex.premultiplyAlpha = false
          tex.minFilter = THREE.LinearFilter
          tex.magFilter = THREE.LinearFilter
          tex.generateMipmaps = false
          tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping
          tex.needsUpdate = true
          this.uniforms.uMap.value = tex
          this.mesh.visible = true
          resolve(true)
        },
        undefined,
        () => resolve(false),
      )
    })
  }

  // Place the photograph over a DOM rectangle (CSS px, viewport space). The plane itself is
  // wider than the photo so that the lines have room to run off to the left.
  place(rect, viewportW, viewportH, worldPerPx, dpr = 1) {
    const planeW = rect.width / this.frac
    const cx = rect.left + rect.width - planeW / 2
    const cy = rect.top + rect.height / 2
    this.mesh.scale.set(planeW * worldPerPx, rect.height * worldPerPx, 1)
    this.mesh.position.set((cx - viewportW / 2) * worldPerPx, -(cy - viewportH / 2) * worldPerPx, 0)
    // the plate has about 310 rows however large he is drawn, and never cells under 2 px
    const h = rect.height * dpr
    const cell = Math.min(7, Math.max(2, h / 312))
    this.uniforms.uPx.value.set(rect.width * dpr, h)
    this.uniforms.uCell.value = cell
    this.uniforms.uDot.value = Math.max(0.8, cell * 0.316)
  }
}
