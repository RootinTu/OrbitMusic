import React, { Suspense, lazy, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { scheduleOrbitSplashDismiss } from './splashScreen.js';
import { IS_DESKTOP_APP } from './runtimeEnv.js';

const App = lazy(() => import('./App.jsx'));
const LandingPage = lazy(() => import('./LandingPage.jsx'));

// dvh 兜底：Chrome 108 以下、微信 X5、部分安卓 WebView 不认识 100dvh，
// 一旦不认识整条 height 声明就被丢掉，页面会塌成 header 那点高度。
// 这些内核上改用 JS 量出来的视口高度，通过 --app-vh 喂给样式表。
if (typeof CSS !== 'undefined' && CSS.supports && !CSS.supports('height', '100dvh')) {
  const sync = () => {
    const height = window.visualViewport?.height || window.innerHeight;
    document.documentElement.style.setProperty('--app-vh', `${Math.round(height)}px`);
  };
  sync();
  window.addEventListener('resize', sync);
  window.visualViewport?.addEventListener('resize', sync);
}

function shouldStartInWebPlayer() {
  if (IS_DESKTOP_APP) return true;
  if (typeof location === 'undefined') return false;
  const params = new URLSearchParams(location.search);
  return params.has('web') || params.has('app') || params.has('play');
}

function RootEntry() {
  const [showPlayer, setShowPlayer] = useState(shouldStartInWebPlayer);
  return (
    <Suspense fallback={null}>
      {showPlayer ? <App /> : <LandingPage onLaunchWeb={() => setShowPlayer(true)} />}
    </Suspense>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <RootEntry />
  </React.StrictMode>,
);

scheduleOrbitSplashDismiss();
