// 纯 WebGL2 圣诞主题 3D 音频律动背景：圣诞星夜（Christmas Snowfall & Starlight Tree）
// 一次全屏冬夜背景 + 一次加色粒子绘制。

import { createTerrainResponse, stepTerrainResponse } from './terrainResponse.js';

const SPECTRUM_BANDS = 16;
const MAX_PULSES = 4;
const LOW_EQ = [98, 94];

const SPECTRUM_EDGES_HZ = Array.from({ length: SPECTRUM_BANDS + 1 }, (_, i) =>
  40 * Math.pow(6500 / 40, i / SPECTRUM_BANDS)
);

const VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const COMMON = `
uniform float uCenter;
uniform vec2 uResolution;
uniform float uTime;
uniform float uSpectrum[${SPECTRUM_BANDS}];
uniform float uSubBass;
uniform float uBass;
uniform float uMid;
uniform float uHigh;
uniform float uEnergy;
uniform float uBeatPulse;
uniform float uShimmer;
uniform float uWindPhase;
// x: spawnTime, y: strength, z: speed, w: active
uniform vec4 uPulses[${MAX_PULSES}];

float sampleSpec(float t) {
  float f = clamp(t, 0.0, 1.0) * ${SPECTRUM_BANDS - 1}.0;
  int idx = int(floor(f));
  int nextIdx = min(idx + 1, ${SPECTRUM_BANDS - 1});
  return mix(uSpectrum[idx], uSpectrum[nextIdx], f - float(idx));
}

// 计算节拍光浪在树高 h ∈ [0, 1] 处的瞬时点亮能量
float treeWaveBoost(float h) {
  float boost = 0.0;
  for (int i = 0; i < ${MAX_PULSES}; i++) {
    vec4 pl = uPulses[i];
    if (pl.w > 0.5) {
      float age = uTime - pl.x;
      if (age >= 0.0 && age < 2.6) {
        float front = age * pl.z;
        float dist = h - front;
        float env = exp(-dist * dist * 46.0) * exp(-age * 0.72);
        boost += env * pl.y;
      }
    }
  }
  return boost;
}

`;

// 树体与倒影共用同一组种子，直接通过顶点编号生成，无逐帧粒子上传。
const TREE_COUNT = 24000;
const TREE_VERT = `#version 300 es
precision highp float;
${COMMON}
out vec3 light;
out float reflection;

float rand(float p) {
  vec3 p3 = fract(p * vec3(.1031,.1030,.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  int index = gl_VertexID % ${TREE_COUNT};
  reflection = float(gl_VertexID / ${TREE_COUNT});
  float i = float(index);
  float a = rand(i), b = rand(i+271.0), c = rand(i+181.0);
  float spin = uTime * .21 + uWindPhase * .11;
  bool garland = index < 4600;
  bool jewel = index >= 4600 && index < 4920;
  bool dust = index >= 22400;
  float h = 1.0 - pow(1.0-a, .68);
  float angle = b * 6.283185 + spin;
  float radial = .48 + .52 * sqrt(c);

  // 下垂的分层枝梢，金色双丝带沿着树冠旋转。
  if (garland) {
    h = i / 4600.0;
    angle = h * 35.0 + spin;
    radial = 1.03 + .026*sin(i*3.14159/2.0) + (b-.5)*.048;
    h += (c-.5)*.016;
  } else if (dust) {
    h = fract(a + uTime * (.022 + .024*c));
    radial = 1.12 + c * .85;
    angle += h * 5.0;
  } else {
    float tier = floor(h*10.0);
    float tip = fract(h*10.0);
    float branch = sin(angle*13.0-spin*13.0+tier*4.0);
    radial *= 1.0 - .27*tip + .065*branch;
    h += (.33 - radial*.42 + .08*branch) * .093;
    if (jewel) radial = .97;
  }
  h = clamp(h,0.0,1.0);
  float spec = sampleSpec(h);
  float wave = treeWaveBoost(h);
  float r = .253 * pow(1.0-h,.82) * radial;
  r *= 1.0 + .055*uBeatPulse + .095*spec + .115*wave;
  float z = cos(angle)*r;
  vec2 p = vec2(sin(angle)*r, -.18 + .52*h - z*.094);
  p.x *= 1.85/(1.85-z);
  p.y = -.22 + (p.y+.22)*1.85/(1.85-z);
  float front = .6 + .4*cos(angle);
  float twinkle = pow(.5+.5*sin(i*2.3+uTime*(1.6+4.0*c)), 6.0);
  vec3 gold = mix(vec3(1.,.39,.075), vec3(1.,.86,.47), b);
  light = mix(vec3(.03,.34,.27),vec3(.42,.92,.84),c*c)*.47;
  float size = 2.1 + 3.8*b;
  if (garland) {
    light = gold * .72;
    size = 4.0 + c*4.0;
  } else if (jewel) {
    light = c < .32 ? vec3(1.,.036,.06) : gold;
    size = 13.0 + 12.0*a;
  } else if (dust) {
    light = gold * (.18+twinkle) * sin(h*3.14159);
    size = 3.5 + 6.0*b;
  } else if (b > .94) {
    light = gold;
  }
  light *= (.26+.74*front) * (.66 + twinkle*(.83+uShimmer*2.5) + spec*1.18 + wave*2.25);
  if (reflection > .5) {
    float d = p.y + .22;
    p.x += (.002+.032*d)*sin(i*45.1+uTime*2.0+d*48.);
    p.y = -.22 - d*.84;
    light *= .28*exp(-d*6.0);
    size *= 1.6;
  }
  p.x += uCenter;
  gl_Position = vec4(p*2.0*vec2(uResolution.y/uResolution.x,1.),0.,1.);
  gl_PointSize = max(1.5, size * (1.0 + .43*wave + .15*spec) * uResolution.y / 900.0);
}
`;

const TREE_FRAG = `#version 300 es
precision highp float;
in vec3 light;
in float reflection;
out vec4 fragColor;
void main() {
  vec2 q = gl_PointCoord*2.0-1.0;
  q.y *= 1.0+reflection*3.0;
  float r = dot(q,q);
  float glow = exp(-r*29.) + .17*exp(-r*5.);
  fragColor = vec4(light*glow,0.);
}
`;

const FRAG = `#version 300 es
precision highp float;
${COMMON}
out vec4 fragColor;
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}


vec3 renderStarTree(vec2 p) {
  vec3 col = vec3(0.);
  const float baseY = -.22;
  const float height = .556;
  float h = clamp((p.y+.19)/.54,0.,1.);
  float x = p.x / (.042+.22*(1.-h));
  col += vec3(.05,.45,.35) * exp(-x*x*1.8) * (.19+.19*sampleSpec(h)) * (1.-smoothstep(.29,.36,p.y));
  // 树顶伯利恒十字星芒
  vec2 starPos = vec2(0.0, baseY + height + 0.028);
  vec2 sp = p - starPos;
  float sd = length(sp);
  float topWave = treeWaveBoost(0.98);
  float starPower = 0.85 + uBeatPulse * 0.75 + topWave * 1.15 + uShimmer * 0.35;

  float starCore = 0.00028 / (sd * sd + 0.00022);
  float starHalo = 0.0045 / (sd * sd + 0.0048);
  // 锐利细十字星芒
  float rayH = exp(-abs(sp.y) * 210.0) * exp(-abs(sp.x) * 14.0);
  float rayV = exp(-abs(sp.x) * 210.0) * exp(-abs(sp.y) * 12.0);
  vec2 spDiag = vec2(sp.x + sp.y, sp.x - sp.y) * 0.7071;
  float rayD = (exp(-abs(spDiag.y) * 260.0) * exp(-abs(spDiag.x) * 26.0)
              + exp(-abs(spDiag.x) * 260.0) * exp(-abs(spDiag.y) * 26.0)) * 0.45;
  vec3 starCol = mix(vec3(1.0, 0.90, 0.70), vec3(1.0, 0.98, 0.94), 0.45);
  col += starCol * (starCore * 0.42 + starHalo * 0.26 + (rayH + rayV + rayD) * 0.62) * starPower;

  return col;
}

// 无限平滑网格 3D 景深飘雪层（Bokeh Snow）
float snowLayer(vec2 uv, float scale, float fallSpeed, float windAmp, float bokehSoftness, float seed) {
  vec2 st = uv * scale;
  float drift = uWindPhase * windAmp + sin(uTime * 0.45 + seed * 3.1) * 0.35;
  st.x -= drift;
  st.y += uTime * fallSpeed;

  vec2 rnd = hash22(floor(st) + seed * 17.3);
  vec2 offset = (rnd - .5)*.68;
  offset.x += .065*sin(uTime + rnd.y*24.);
  float d = length(fract(st)-.5-offset);
  float r = mix(.009,.039,fract(rnd.x*13.7));
  return (1.-smoothstep(r*.2,r+bokehSoftness*.55,d)) * (.45+.35*sin(uTime*2.+rnd.y*40.));
}

// 冬夜双色柔光极光绸带
vec3 renderAurora(vec2 uv) {
  if (uv.y < -0.25) return vec3(0.0);
  float bandY = 0.26 + sin(uv.x * 2.1 + uTime * 0.22) * 0.08 + sin(uv.x * 4.3 - uTime * 0.16) * 0.035;
  float dist = uv.y - bandY;
  // 向上柔和拖尾的极光帘幕
  float curtain = exp(-max(-dist, 0.0) * 14.0) * exp(-max(dist, 0.0) * 4.2);
  float shimmer = 0.65 + 0.35 * sin(uv.x * 7.5 + uTime * 0.55 + sin(uv.y * 4.0));
  float curtain2 = exp(-pow(abs(uv.y - (0.14 + cos(uv.x * 1.7 - uTime * 0.18) * 0.06)) * 6.5, 2.0));

  vec3 emerald = vec3(0.14, 0.48, 0.44);
  vec3 goldMist = vec3(0.58, 0.44, 0.26);
  float gain = 0.16 + uBass * 0.14 + uMid * 0.12 + uEnergy * 0.08;
  return (emerald * curtain * shimmer * 0.85 + goldMist * curtain2 * 0.42) * gain;
}

// 远景微光星空
vec3 renderStars(vec2 uv) {
  if (uv.y < -0.20) return vec3(0.0);
  vec2 grid = uv * 42.0;
  vec2 id = floor(grid);
  vec2 f = fract(grid) - 0.5;
  vec2 rnd = hash22(id + 91.7);
  if (rnd.x < 0.84) return vec3(0.0);
  float d = length(f - (rnd - 0.5) * 0.65);
  float star = 1.0 - smoothstep(0.01, 0.09, d);
  float tw = 0.55 + 0.45 * sin(uTime * (1.5 + rnd.y * 2.5) + rnd.x * 30.0);
  float skyFade = smoothstep(-0.20, 0.16, uv.y);
  vec3 tint = mix(vec3(0.80, 0.88, 1.0), vec3(1.0, 0.90, 0.76), rnd.y);
  return tint * star * tw * skyFade * (0.24 + uHigh * 0.22 + uShimmer * 0.25);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution) / max(uResolution.y, 1.0);
  const float horizonY = -0.22;

  // 1. 午夜黑曜石冬夜渐变底色
  vec3 zenith = vec3(0.028, 0.038, 0.062);
  vec3 horizonCol = vec3(0.052, 0.066, 0.096);
  vec3 col = mix(horizonCol, zenith, smoothstep(horizonY, 0.55, uv.y));

  if (uv.y >= horizonY) {
    // 夜空：繁星 + 极光 + 3D 螺旋星光圣诞树
    col += renderStars(uv);
    col += renderAurora(uv);
    col += renderStarTree(uv - vec2(uCenter,0.));
  } else {
    // 2. 底部黑曜石冰湖镜面：倒映极光与星光圣诞树
    float depth = max(horizonY - uv.y, 0.001);
    float perspZ = 0.14 / (depth + 0.045);

    // 柔和冰面微纹波（低频略微扰动）
    float rippleX = sin(uv.x * 22.0 + perspZ * 2.4 + uTime * 1.1) * (0.004 + uSubBass * 0.005)
                  + sin(uv.x * 46.0 - uTime * 1.6 + perspZ * 5.0) * 0.0018;
    float rippleY = cos(perspZ * 3.8 - uTime * 0.9) * (0.0025 + uBass * 0.003);

    vec2 reflUv = vec2(uv.x + rippleX * smoothstep(0.0, 0.22, depth), horizonY + depth + rippleY);
    vec3 iceBase = mix(vec3(0.042, 0.052, 0.072), vec3(0.018, 0.022, 0.032), smoothstep(0.0, 0.34, depth));
    vec3 reflSky = renderAurora(reflUv) * 0.65;
    vec3 reflTree = renderStarTree(reflUv - vec2(uCenter,0.));

    float fade = exp(-depth * 3.6);
    float fresnel = mix(0.28, 0.72, exp(-depth * 5.5));
    col = iceBase + (reflSky + reflTree) * fade * fresnel;

    // 树底冰面暖金落影光晕
    float footDist = length(vec2((uv.x-uCenter) * 0.85, (uv.y - horizonY) * 3.8));
    float footGlow = exp(-footDist * footDist * 6.5) * (0.16 + uSubBass * 0.18 + uBeatPulse * 0.16);
    col += vec3(0.92, 0.74, 0.46) * footGlow;
  }

  // 地平线极细冰雾分界微光
  float horizonMist = exp(-abs(uv.y - horizonY) * 62.0) * (0.10 + uEnergy * 0.08);
  col += vec3(0.56, 0.70, 0.86) * horizonMist;

  // 3. 三层景深散景飘雪（远/中/近）
  float snowFar  = snowLayer(uv, 22.5, 0.16, 0.18, 0.025, 1.0);
  float snowMid  = snowLayer(uv, 10.8,  0.25, 0.34, 0.045, 2.0);
  float snowNear = snowLayer(uv, 3.6,  0.38, 0.56, 0.095, 3.0);
  float snowGlow = 1.0 + uShimmer * 0.42 + uHigh * 0.18;
  vec3 snowCol = vec3(0.88, 0.94, 1.00);
  vec3 warmSnow = vec3(1.00, 0.93, 0.82);
  col += snowCol * snowFar * 0.24 * snowGlow;
  col += snowCol * snowMid * 0.36 * snowGlow;
  col += mix(snowCol, warmSnow, 0.28) * snowNear * 0.32 * snowGlow;

  // 4. 克制边缘暗角 + 柔和色调映射（保持 ORBIT 高级深空质感）
  float vig = 1.0 - smoothstep(0.24, 1.32, length(uv * vec2(0.82, 1.0)));
  col *= (0.58 + 0.42 * vig);
  col = col / (1.0 + col * 0.42);
  col = pow(max(col, 0.0), vec3(0.94));

  fragColor = vec4(col, 1.0);
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`christmas shader compile failed: ${info}`);
  }
  return shader;
}

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);

export function createChristmasSnowGL(canvas, options = {}) {
  const mobile = Boolean(options.mobile);
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    powerPreference: 'default',
  });
  if (!gl || gl.isContextLost?.() === true) return null;

  const createPass = (vertex, fragment) => {
    const program = gl.createProgram();
    try {
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = compileShader(gl, type, source);
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      const uniforms = {};
      for (const name of ['uResolution','uTime','uCenter','uSubBass','uBass','uMid','uHigh',
        'uEnergy','uBeatPulse','uShimmer','uWindPhase','uSpectrum','uPulses']) {
        uniforms[name] = gl.getUniformLocation(program, ['uSpectrum','uPulses'].includes(name) ? name+'[0]' : name);
      }
      return { program, uniforms };
    } catch (error) {
      gl.deleteProgram(program);
      throw error;
    }
  };
  const sky = createPass(VERT, FRAG);
  let tree;
  try {
    tree = createPass(TREE_VERT, TREE_FRAG);
  } catch (error) {
    gl.deleteProgram(sky.program);
    throw error;
  }
  const vao = gl.createVertexArray();
  const spectrum = new Float32Array(SPECTRUM_BANDS);
  const pulseData = new Float32Array(MAX_PULSES * 4);
  let pulseCursor = 0;
  let lastPulseTime = -99;

  const lowResponse = createTerrainResponse();
  let smoothSub = 0;
  let smoothBass = 0;
  let smoothMid = 0;
  let smoothHigh = 0;
  let smoothEnergy = 0;
  let smoothBeat = 0;
  let smoothShimmer = 0;
  let windPhase = 0;
  let viewportWidth = 0;
  let viewportHeight = 0;

  gl.disable(gl.DEPTH_TEST);


  function spawnPulse(time, strength) {
    const slot = pulseCursor % MAX_PULSES;
    pulseCursor += 1;
    pulseData[slot * 4] = time;
    pulseData[slot * 4 + 1] = strength;
    pulseData[slot * 4 + 2] = 0.68 + strength * 0.26;
    pulseData[slot * 4 + 3] = 1;
  }

  function resize(width, height, dpr) {
    const effectiveDpr = Math.max(0.75, Math.min(mobile ? 1.0 : 1.25, Number(dpr) || 1));
    const w = Math.max(1, Math.round(width * effectiveDpr));
    const h = Math.max(1, Math.round(height * effectiveDpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    if (w !== viewportWidth || h !== viewportHeight) {
      viewportWidth = w;
      viewportHeight = h;
      gl.viewport(0, 0, w, h);
    }
  }

  function frame(input) {
    const delta = Math.max(0, Math.min(0.1, Number.isFinite(input.dt) ? input.dt : 1 / 60));
    const bins = input.bins;
    const binCount = bins ? bins.length : 0;
    const binHz = (input.sampleRate || 44100) / (binCount * 2 || 1024);

    let subRaw = 0;
    let bassRaw = 0;
    let midRaw = 0;
    let highRaw = 0;

    const specRise = 1 - Math.exp(-15.0 * delta);
    const specFall = 1 - Math.exp(-5.0 * delta);

    if (input.playing && binCount) {
      const bandAvg = (loHz, hiHz) => {
        const from = Math.min(binCount - 1, Math.max(0, Math.floor(loHz / binHz)));
        const to = Math.min(binCount, Math.max(from + 1, Math.ceil(hiHz / binHz)));
        let sum = 0;
        for (let k = from; k < to; k += 1) sum += bins[k];
        return clamp01(sum / (to - from) / 255);
      };
      subRaw = bandAvg(35, 95);
      bassRaw = bandAvg(95, 260);
      midRaw = bandAvg(260, 2200);
      highRaw = bandAvg(2200, 8000);

      for (let b = 0; b < SPECTRUM_BANDS; b += 1) {
        const raw = bandAvg(SPECTRUM_EDGES_HZ[b], SPECTRUM_EDGES_HZ[b + 1]);
        const target = Math.pow(raw, 1.15);
        spectrum[b] += (target - spectrum[b]) * (target > spectrum[b] ? specRise : specFall);
      }
    } else {
      for (let b = 0; b < SPECTRUM_BANDS; b += 1) {
        spectrum[b] *= Math.exp(-3.8 * delta);
      }
    }

    const low = stepTerrainResponse(lowResponse, {
      subBass: subRaw,
      bass: bassRaw,
      onset: input.onset,
      playing: input.playing,
      dt: delta,
      eq: LOW_EQ,
      profile: 'default',
    });

    const rise = 1 - Math.exp(-15.0 * delta);
    const fall = 1 - Math.exp(-4.6 * delta);
    smoothSub += (low.subBass - smoothSub) * (low.subBass > smoothSub ? rise : fall);
    smoothBass += (low.bass - smoothBass) * (low.bass > smoothBass ? rise : fall);
    smoothMid += (midRaw - smoothMid) * (midRaw > smoothMid ? rise : fall);
    smoothHigh += (highRaw - smoothHigh) * (highRaw > smoothHigh ? rise : fall);

    const targetEnergy = input.playing ? clamp01(input.energy || 0) : 0;
    smoothEnergy += (targetEnergy - smoothEnergy) * (targetEnergy > smoothEnergy ? rise : fall);

    const targetBeat = input.playing ? clamp01(Math.max(low.kickEnvelope, input.kickEnvelope || 0)) : 0;
    smoothBeat += (targetBeat - smoothBeat) * (targetBeat > smoothBeat ? rise : fall);

    // 高频铃铛 / 钢琴起音激发柔和雪光与微风轻扬
    const shimmerTarget = input.playing ? clamp01((input.onsetHigh || 0) * 0.85 + highRaw * 0.35) : 0;
    smoothShimmer += (shimmerTarget - smoothShimmer) * (shimmerTarget > smoothShimmer ? 1 - Math.exp(-18 * delta) : 1 - Math.exp(-3.5 * delta));
    windPhase += delta * (0.28 + smoothEnergy * 0.42 + smoothShimmer * 0.35);

    // 克制的节拍光浪触发（最低间隔 0.72s，自树底顺螺旋攀升点亮树顶星芒）
    const pulseCooldown = Number(options.pulseCooldown) || 0.72;
    if (input.playing && low.impulseStrength > 0.16 && input.time - lastPulseTime > pulseCooldown) {
      lastPulseTime = input.time;
      spawnPulse(input.time, clamp01(0.42 + low.impulseStrength * 0.65));
    }

    for (let i = 0; i < MAX_PULSES; i += 1) {
      if (pulseData[i * 4 + 3] > 0.5 && input.time - pulseData[i * 4] > 3.2) {
        pulseData[i * 4 + 3] = 0;
      }
    }

    gl.bindVertexArray(vao);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    const aspect = (viewportWidth || canvas.width || 1) / (viewportHeight || canvas.height || 1);
    const center = options.offset ? Math.max(0, Math.min(aspect * .235, aspect * .5 - .31)) : 0;
    function bind({ program, uniforms: U }) {
      gl.useProgram(program);
      gl.uniform1f(U.uCenter, center);
      gl.uniform2f(U.uResolution, viewportWidth || canvas.width || 1, viewportHeight || canvas.height || 1);
      gl.uniform1f(U.uTime, input.time);
      gl.uniform1fv(U.uSpectrum, spectrum);
      gl.uniform1f(U.uSubBass, smoothSub);
      gl.uniform1f(U.uBass, smoothBass);
      gl.uniform1f(U.uMid, smoothMid);
      gl.uniform1f(U.uHigh, smoothHigh);
      gl.uniform1f(U.uEnergy, smoothEnergy);
      gl.uniform1f(U.uBeatPulse, smoothBeat);
      gl.uniform1f(U.uShimmer, smoothShimmer);
      gl.uniform1f(U.uWindPhase, windPhase);
      gl.uniform4fv(U.uPulses, pulseData);
    }
    bind(sky);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    bind(tree);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArrays(gl.POINTS, 0, TREE_COUNT * 2);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(null);
  }

  let disposed = false;

  return {
    resize,
    frame,
    dispose({ loseContext = false } = {}) {
      if (disposed) return;
      disposed = true;
      gl.useProgram?.(null);
      gl.bindVertexArray?.(null);
      gl.deleteVertexArray?.(vao);
      gl.deleteProgram(sky.program);
      gl.deleteProgram(tree.program);
      if (loseContext) {
        gl.getExtension?.('WEBGL_lose_context')?.loseContext?.();
      }
    },
  };
}
