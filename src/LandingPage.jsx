import { useEffect, useRef, useState } from 'react';
import { createTerrainGL } from './terrainGL.js';
import { createBeatCorridorGL } from './beatCorridorGL.js';
import { createWaterSurfaceGL } from './waterSurfaceGL.js';
import { createChristmasSnowGL } from './christmasSnowGL.js';
import { canUseTerrainGL } from './runtimeEnv.js';
import {
  fetchLatestReleaseInfo,
  RELEASES_LATEST_URL,
  REPO_URL,
} from './landingRelease.js';
import pkg from '../package.json';
import './landing.css';

const SCENES = [
  { id: 'christmas', label: '圣诞星夜', desc: '3D 螺旋星光圣诞树 · 极光飘雪与冰湖倒影' },
  { id: 'water', label: '镜面水波', desc: '黑曜石月光水面 · 菲涅尔反光与克制涟漪' },
  { id: 'corridor', label: '光门走廊', desc: '螺旋八边形光门 · 节拍冲击波与镜面地板' },
  { id: 'terrain', label: '声波地形', desc: '3D 立体柱阵声场 · 实时频谱起伏扩散' },
];

const FEATURES = [
  {
    eyebrow: 'LIQUID OPTICS',
    title: '液态玻璃光学材质',
    body: '桌面端采用 WebGPU 与 HTML-in-Canvas 实时背景折射，播放栏、歌单与浮层具备细腻的边缘高光与轻微色散。',
  },
  {
    eyebrow: '3D AUDIO REACTIVE',
    title: '四套 WebGL2 律动背景',
    body: '内置圣诞星夜、镜面水波、光门走廊与声波地形四套实时 3D 渲染引擎，随音频低频节拍与旋律能量自然呼吸。',
  },
  {
    eyebrow: 'MUSIC BRIDGE',
    title: '三平台歌单与本地拖放',
    body: '支持 QQ 音乐、网易云音乐、酷狗音乐歌单导入与大歌单 3D 球面分页，也支持本地 FLAC / MP3 / LRC 拖放即播。',
  },
  {
    eyebrow: 'WORD-SYNCED LYRICS',
    title: '逐字高亮与歌词跳转',
    body: '原生解析 QQ QRC、网易云 YRC 与酷狗 KRC 逐字时间轴，支持双语译文一键开关及点击任意歌词行直接跳转。',
  },
  {
    eyebrow: 'WINDOWS NATIVE',
    title: '媒体键 · SMTC · 托盘常驻',
    body: '完整联动 Windows 音量浮层、锁屏媒体卡片、键盘多媒体键与蓝牙耳机按键，支持托盘右键控制与关闭行为自定义。',
  },
  {
    eyebrow: 'VERIFIED UPDATES',
    title: 'Ed25519 签名安全更新',
    body: '内置全链路更新清单数字签名与安装包 SHA-512 完整性校验，新版本发布后一键安全升级。',
  },
];

function buildSimulatedAudio(time, prevBeatIdx, sceneId) {
  const bpm = sceneId === 'water' ? 78 : sceneId === 'christmas' ? 88 : 112;
  const period = 60 / bpm;
  const beatIdx = Math.floor(time / period);
  const phase = (time % period) / period;
  const isNewBeat = beatIdx !== prevBeatIdx && time > 0.1;
  const isStrong = beatIdx % 2 === 0;
  const onset = isNewBeat ? (isStrong ? 0.92 : 0.56) : 0;
  const onsetHigh = isNewBeat && !isStrong ? 0.68 : (Math.sin(time * 4.4) > 0.955 ? 0.58 : 0);
  const kickEnv = Math.exp(-phase * 5.2) * (isStrong ? 0.86 : 0.52);

  const bins = new Uint8Array(512);
  const melodyA = 18 + Math.round((Math.sin(time * 1.15) * 0.5 + 0.5) * 38);
  const melodyB = 36 + Math.round((Math.cos(time * 0.78) * 0.5 + 0.5) * 34);
  for (let i = 0; i < 512; i += 1) {
    let v = 0;
    if (i < 12) v += (0.24 + kickEnv * 0.66) * Math.exp(-i * 0.22);
    const d1 = (i - melodyA) / 9;
    const d2 = (i - melodyB) / 14;
    v += Math.exp(-d1 * d1) * (0.36 + 0.34 * Math.max(0, Math.sin(time * 1.7)));
    v += Math.exp(-d2 * d2) * (0.26 + 0.22 * Math.max(0, Math.cos(time * 1.1)));
    if (i >= 90 && i < 260) {
      v += (0.06 + onsetHigh * 0.3) * Math.exp(-(i - 90) / 85) * (0.5 + 0.5 * Math.sin(i * 0.28 + time * 3.4));
    }
    bins[i] = Math.max(0, Math.min(255, Math.round(v * 255)));
  }

  const energy = Math.min(1, 0.24 + kickEnv * 0.42 + 0.16 * (Math.sin(time * 0.95) * 0.5 + 0.5));
  return {
    beatIdx,
    input: {
      time,
      dt: 1 / 60,
      bins,
      sampleRate: 44100,
      energy,
      kickEnvelope: kickEnv,
      onset,
      onsetHigh,
      playing: true,
      interacting: false,
    },
  };
}

export default function LandingPage({ onLaunchWeb }) {
  const [sceneIndex, setSceneIndex] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [release, setRelease] = useState(() => ({
    version: pkg.version,
    tag: `v${pkg.version}`,
    publishedDate: '',
    releaseUrl: RELEASES_LATEST_URL,
    setup: null,
    portable: null,
    zip: null,
  }));
  const canvasRef = useRef(null);
  const rendererRef = useRef(null);
  const sceneId = SCENES[sceneIndex].id;

  useEffect(() => {
    document.body.classList.add('orbit-landing-body');
    return () => { document.body.classList.remove('orbit-landing-body'); };
  }, []);

  useEffect(() => {
    let alive = true;
    fetchLatestReleaseInfo({ fallbackVersion: pkg.version }).then(info => {
      if (alive && info) setRelease(info);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !canUseTerrainGL()) {
      canvas.style.display = 'none';
      return undefined;
    }

    let cancelled = false;
    let frameId = 0;
    let swapTimer = 0;
    let fadeTimer = 0;
    let prevBeatIdx = -1;
    let startTs = 0;
    let lastTs = 0;

    const resize = () => {
      const renderer = rendererRef.current;
      if (!renderer || !canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      renderer.resize(window.innerWidth, window.innerHeight, dpr);
    };

    const mount = () => {
      if (cancelled) return;
      if (rendererRef.current) {
        rendererRef.current.dispose();
        rendererRef.current = null;
      }
      try {
        const next = sceneId === 'corridor'
          ? createBeatCorridorGL(canvas, { mobile: false })
          : sceneId === 'terrain'
            ? createTerrainGL(canvas, { mobile: false })
            : sceneId === 'christmas'
              ? createChristmasSnowGL(canvas, { mobile: false })
              : createWaterSurfaceGL(canvas, { mobile: false });
        rendererRef.current = next;
        canvas.style.display = 'block';
        resize();
      } catch {
        canvas.style.display = 'none';
        return;
      }

      fadeTimer = requestAnimationFrame(() => {
        if (!cancelled) setSwitching(false);
      });

      const tick = now => {
        if (cancelled || !rendererRef.current) return;
        if (!document.hidden) {
          if (!startTs) startTs = now;
          const elapsed = (now - startTs) / 1000;
          const dt = lastTs ? Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000)) : 1 / 60;
          lastTs = now;
          const step = buildSimulatedAudio(elapsed, prevBeatIdx, sceneId);
          prevBeatIdx = step.beatIdx;
          step.input.dt = dt;
          rendererRef.current.frame(step.input);
        } else {
          lastTs = 0;
        }
        frameId = requestAnimationFrame(tick);
      };
      frameId = requestAnimationFrame(tick);
    };

    if (rendererRef.current) {
      setSwitching(true);
      swapTimer = setTimeout(mount, 170);
    } else {
      mount();
    }

    window.addEventListener('resize', resize);
    return () => {
      cancelled = true;
      clearTimeout(swapTimer);
      cancelAnimationFrame(fadeTimer);
      cancelAnimationFrame(frameId);
      window.removeEventListener('resize', resize);
    };
  }, [sceneId]);

  useEffect(() => () => {
    if (rendererRef.current) {
      rendererRef.current.dispose();
      rendererRef.current = null;
    }
  }, []);

  const primaryUrl = release.setup?.url || release.releaseUrl || RELEASES_LATEST_URL;
  const primaryMeta = [
    release.version ? `v${release.version}` : '',
    'Windows 10 / 11 (x64)',
    release.setup?.sizeText || '',
  ].filter(Boolean).join(' · ');

  return (
    <div className="orbit-landing">
      <div className="landing-bg" aria-hidden="true">
        <canvas ref={canvasRef} className={`landing-gl-canvas ${switching ? 'is-switching' : ''}`} />
        <div className="landing-vignette" />
      </div>

      <header className="landing-nav">
        <a className="landing-brand" href="#top" onClick={e => e.preventDefault()}>
          <img src="./icons/orbit-192.png" alt="ORBIT Music" width="32" height="32" />
          <span>ORBIT</span>
          <em className="landing-ver">{release.tag || `v${pkg.version}`}</em>
        </a>
        <div className="landing-nav-actions">
          <button type="button" className="landing-link-btn" onClick={onLaunchWeb}>在线试听 ↗</button>
          <a className="landing-link-btn" href={REPO_URL} target="_blank" rel="noreferrer">GitHub</a>
          <a className="landing-nav-cta" href={primaryUrl} target="_blank" rel="noreferrer">下载桌面版</a>
        </div>
      </header>

      <main className="landing-main" id="top">
        <section className="landing-hero">
          <div className="landing-pill">
            <span className="landing-dot" />
            <span>私人音乐频率 · WINDOWS DESKTOP EDITION</span>
          </div>
          <h1 className="landing-title">
            在音乐宇宙里漫游，<br />
            <span>听见光的折射与涟漪。</span>
          </h1>
          <p className="landing-subtitle">
            ORBIT Music 是一款面向 Windows 的液态玻璃 3D 桌面音乐播放器。
            融合 WebGPU 实时背景折射、四套 WebGL2 音频律动背景、三平台音乐桥与逐字高亮歌词，让每一首歌都拥有专属空间。
          </p>

          <div className="landing-cta-group">
            <a className="landing-primary-btn" href={primaryUrl} target="_blank" rel="noreferrer">
              <span className="landing-primary-label">下载 Windows 安装版</span>
              <span className="landing-primary-meta">{primaryMeta}</span>
            </a>
            <button type="button" className="landing-secondary-btn" onClick={onLaunchWeb}>
              先在线体验网页版 <span>↗</span>
            </button>
          </div>

          <div className="landing-alt-links">
            {release.portable && (
              <a href={release.portable.url} target="_blank" rel="noreferrer">
                便携免安装版 (.exe){release.portable.sizeText ? ` · ${release.portable.sizeText}` : ''}
              </a>
            )}
            {release.zip && (
              <a href={release.zip.url} target="_blank" rel="noreferrer">
                绿色解压版 (.zip){release.zip.sizeText ? ` · ${release.zip.sizeText}` : ''}
              </a>
            )}
            <a href={release.releaseUrl} target="_blank" rel="noreferrer">
              查看全部版本与更新日志 →
            </a>
          </div>

          <div className="landing-scene-bar" role="group" aria-label="实时预览 3D 律动背景">
            <span className="landing-scene-tag">✦ 实时 3D 背景预览</span>
            <div className="landing-scene-tabs">
              {SCENES.map((scene, index) => (
                <button
                  key={scene.id}
                  type="button"
                  className={index === sceneIndex ? 'is-active' : ''}
                  onClick={() => setSceneIndex(index)}
                >
                  {scene.label}
                </button>
              ))}
            </div>
            <span className="landing-scene-desc">{SCENES[sceneIndex].desc}</span>
          </div>
        </section>

        <section className="landing-section" aria-labelledby="features-heading">
          <div className="landing-section-head">
            <span className="landing-eyebrow">WHY DESKTOP</span>
            <h2 id="features-heading">为沉浸聆听而生的桌面体验</h2>
            <p>桌面端解锁了浏览器无法提供的完整 WebGPU 实时折射、音乐桥登录与系统级媒体控制。</p>
          </div>
          <div className="landing-grid">
            {FEATURES.map(item => (
              <article className="landing-card" key={item.title}>
                <span className="landing-card-eyebrow">{item.eyebrow}</span>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-section" aria-labelledby="download-heading">
          <div className="landing-section-head">
            <span className="landing-eyebrow">DOWNLOAD · {release.tag || `v${pkg.version}`}</span>
            <h2 id="download-heading">选择适合你的 Windows 版本</h2>
            <p>支持 Windows 10 / 11 (64-bit)，所有正式安装包均经过 Ed25519 清单签名与 SHA-512 校验。</p>
          </div>

          <div className="landing-downloads">
            <article className="landing-dl-card is-recommended">
              <div className="landing-dl-top">
                <span className="landing-dl-badge">推荐</span>
                {release.setup?.sizeText && <span className="landing-dl-size">{release.setup.sizeText}</span>}
              </div>
              <h3>标准安装版 (Setup)</h3>
              <p>支持自定义安装目录、桌面快捷方式与内置一键自动更新，日常使用首选。</p>
              <a className="landing-dl-btn" href={release.setup?.url || release.releaseUrl} target="_blank" rel="noreferrer">
                下载安装程序 (.exe)
              </a>
            </article>

            <article className="landing-dl-card">
              <div className="landing-dl-top">
                <span className="landing-dl-badge subtle">免安装</span>
                {release.portable?.sizeText && <span className="landing-dl-size">{release.portable.sizeText}</span>}
              </div>
              <h3>单文件便携版 (Portable)</h3>
              <p>单个可执行文件，下载后双击即开，适合 U 盘随身携带或临时体验。</p>
              <a className="landing-dl-btn ghost" href={release.portable?.url || release.releaseUrl} target="_blank" rel="noreferrer">
                下载便携版 (.exe)
              </a>
            </article>

            <article className="landing-dl-card">
              <div className="landing-dl-top">
                <span className="landing-dl-badge subtle">绿色包</span>
                {release.zip?.sizeText && <span className="landing-dl-size">{release.zip.sizeText}</span>}
              </div>
              <h3>完整解压版 (ZIP)</h3>
              <p>完整解压至任意目录后运行 <code>ORBIT Music.exe</code>，启动速度最快、零安装痕迹。</p>
              <a className="landing-dl-btn ghost" href={release.zip?.url || release.releaseUrl} target="_blank" rel="noreferrer">
                下载压缩包 (.zip)
              </a>
            </article>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div>
          <strong>ORBIT Music</strong>
          <span> · {release.tag || `v${pkg.version}`}{release.publishedDate ? ` · ${release.publishedDate}` : ''}</span>
        </div>
        <div className="landing-footer-links">
          <button type="button" onClick={onLaunchWeb}>在线试听网页版</button>
          <a href={`${REPO_URL}/blob/main/CHANGELOG.md`} target="_blank" rel="noreferrer">更新记录</a>
          <a href={REPO_URL} target="_blank" rel="noreferrer">GitHub 仓库</a>
        </div>
      </footer>
    </div>
  );
}
