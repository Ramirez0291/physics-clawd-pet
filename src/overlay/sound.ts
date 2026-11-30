// 右键宠物时的“按压玩具鸭子”音效。
// 优先播放 public/sounds/duck-squeak.ogg（Wikimedia Commons 的真实橡皮鸭叫声，
// CC BY-SA 4.0，作者 Dragonhawk12，见 public/sounds/ATTRIBUTION.md）；
// 如果 Ogg 在某个 WebView 里播不了，再退回到 WebAudio 合成的一声“吱”。

const SAMPLE_URL = '/sounds/duck-squeak.ogg';
const THROTTLE_MS = 150;

let sample: HTMLAudioElement | null = null;
let ctx: AudioContext | null = null;
let lastPlay = 0;

function sampleAudio(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  if (!sample) {
    sample = new Audio(SAMPLE_URL);
    sample.preload = 'auto';
    sample.volume = 0.75;
  }
  return sample;
}

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** 合成兜底：高音锯齿波 + 快速音高包络 + 带通滤波 */
function synthSqueak(): void {
  const ac = audio();
  if (!ac) return;

  const t = ac.currentTime;
  const end = t + 0.24;

  const osc = ac.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(760, t);
  osc.frequency.exponentialRampToValueAtTime(1680, t + 0.045);
  osc.frequency.exponentialRampToValueAtTime(1180, t + 0.11);
  osc.frequency.exponentialRampToValueAtTime(520, t + 0.21);

  const vibrato = ac.createOscillator();
  vibrato.type = 'sine';
  vibrato.frequency.setValueAtTime(32, t);
  const vibratoGain = ac.createGain();
  vibratoGain.gain.setValueAtTime(38, t);
  vibrato.connect(vibratoGain).connect(osc.frequency);

  const band = ac.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.setValueAtTime(1750, t);
  band.Q.setValueAtTime(2.4, t);

  const high = ac.createBiquadFilter();
  high.type = 'highpass';
  high.frequency.setValueAtTime(480, t);

  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.32, t + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.22, t + 0.1);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  osc.connect(band).connect(high).connect(gain).connect(ac.destination);
  osc.start(t);
  osc.stop(end);
  vibrato.start(t);
  vibrato.stop(end);

  const noiseLen = Math.max(1, Math.floor(ac.sampleRate * 0.045));
  const buffer = ac.createBuffer(1, noiseLen, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < noiseLen; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / noiseLen);
  const noise = ac.createBufferSource();
  noise.buffer = buffer;
  const noiseFilter = ac.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.setValueAtTime(2600, t);
  noiseFilter.Q.setValueAtTime(1.2, t);
  const noiseGain = ac.createGain();
  noiseGain.gain.setValueAtTime(0.06, t);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  noise.connect(noiseFilter).connect(noiseGain).connect(ac.destination);
  noise.start(t);

  window.setTimeout(() => {
    try {
      osc.disconnect();
      vibrato.disconnect();
      vibratoGain.disconnect();
      band.disconnect();
      high.disconnect();
      gain.disconnect();
      noise.disconnect();
      noiseFilter.disconnect();
      noiseGain.disconnect();
    } catch {
      // 已经断开就算了
    }
  }, 400);
}

export function playDuckSqueak(now = performance.now()): void {
  if (now - lastPlay < THROTTLE_MS) return;
  lastPlay = now;

  const audioEl = sampleAudio();
  if (!audioEl) {
    synthSqueak();
    return;
  }
  try {
    audioEl.currentTime = 0;
    const played = audioEl.play();
    if (played) played.catch(() => synthSqueak());
  } catch {
    synthSqueak();
  }
}
