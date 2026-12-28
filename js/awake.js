// Keep the screen on while Selah listens. iPhone/iPad stop the mic in a web app as soon as the screen locks,
// so this matters more than it looks. Two ways at once, because the Wake Lock API does not always hold
// (older iOS in Home Screen apps, or it gets released when the page is briefly covered):
// 1) navigator.wakeLock, asked for again whenever it is released;
// 2) a tiny muted video that keeps playing (Safari keeps the display awake while a video with a sound track plays).
let want = false, lock = null, video = null, onState = () => {};

function makeVideo(){
  const v = document.createElement('video');
  v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', ''); v.setAttribute('muted', '');
  v.muted = true; v.preload = 'auto'; v.src = 'media/awake.mp4';
  // No loop attribute: Safari lets the screen sleep for looping videos, so rewind by hand instead.
  v.addEventListener('timeupdate', () => { if (v.currentTime > 2) v.currentTime = 0.2; });
  v.addEventListener('ended', () => { v.currentTime = 0; v.play().catch(() => {}); });
  v.style.cssText = 'position:fixed;left:0;bottom:0;width:8px;height:8px;opacity:0.01;pointer-events:none;z-index:-1';
  document.body.appendChild(v);
  return v;
}
async function askLock(){
  if (!want || lock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { lock = null; if (want) setTimeout(askLock, 500); });
  } catch { lock = null; }
}
async function playVideo(){
  if (!want) return;
  if (!video) video = makeVideo();
  try { await video.play(); return true; } catch { return false; }
}

export const awake = {
  set onChange(f){ onState = f; },
  get on(){ return want; },
  get how(){ return lock ? 'lock' : video && !video.paused ? 'video' : 'none'; },
  // Call from a tap when you can: the video may need one to start.
  async start(){
    want = true;
    await askLock();
    const ok = await playVideo();
    onState(awake.how, ok);
  },
  stop(){
    want = false;
    if (lock) { const l = lock; lock = null; l.release().catch(() => {}); }
    if (video) video.pause();
    onState('none', true);
  },
  // After the page comes back (unlock, app switch), ask again.
  async refresh(){ if (want) { await askLock(); await playVideo(); onState(awake.how, true); } },
};
const back = () => { if (document.visibilityState === 'visible') awake.refresh(); };
document.addEventListener('visibilitychange', back); window.addEventListener('pageshow', back); window.addEventListener('focus', back);
// Any tap is a chance to start the video if Safari refused it before (it can need a tap).
document.addEventListener('pointerdown', () => { if (want && video && video.paused) video.play().catch(() => {}); }, true);
