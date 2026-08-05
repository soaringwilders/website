// Single-clip playback + live spectrogram.
//
// Unlike wild_tracks_studio's js/audio.js (multi-track song Transport), a
// Round here only ever plays one clip at a time, so this is a much smaller
// buffer-source -> analyser -> destination graph. The spectrogram drawing
// algorithm itself (scrolling canvas, amber heat ramp keyed off the theme
// background) is carried over from wild_tracks_studio/js/studio/viz.js.

let ctx = null;

export function audioContext() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

const bufferCache = new Map();

export async function loadClip(url) {
  if (bufferCache.has(url)) return bufferCache.get(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: HTTP ${res.status}`);
  const arr = await res.arrayBuffer();
  const buf = await audioContext().decodeAudioData(arr);
  bufferCache.set(url, buf);
  return buf;
}

export class ClipPlayer {
  constructor() {
    this.buffer = null;
    this.source = null;
    this.analyser = null;
    this.gain = null;
    this.playing = false;
    this.startedAt = 0;
    this.startPos = 0;
    this.onended = null;
  }

  _ensureGraph() {
    const ac = audioContext();
    if (!this.analyser) {
      this.analyser = ac.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.6;
      this.gain = ac.createGain();
      this.gain.connect(this.analyser);
      this.analyser.connect(ac.destination);
    }
  }

  async loadAndPlay(url) {
    this.stop();
    this._ensureGraph();
    this.buffer = await loadClip(url);
    this._start(0);
  }

  _start(fromSec) {
    const ac = audioContext();
    const src = ac.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.gain);
    src.onended = () => {
      if (this.source === src && this.playing) {
        this.playing = false;
        this.startPos = 0;
        this.onended?.();
      }
    };
    src.start(0, fromSec);
    this.source = src;
    this.startedAt = ac.currentTime;
    this.startPos = fromSec;
    this.playing = true;
  }

  play() {
    if (!this.buffer || this.playing) return;
    const pos = this.position();
    this._start(pos >= this.buffer.duration - 0.05 ? 0 : pos);
  }

  pause() {
    if (!this.playing) return;
    this.startPos = this.position();
    this.playing = false;
    if (this.source) {
      try { this.source.onended = null; this.source.stop(); } catch { /* already stopped */ }
      this.source = null;
    }
  }

  rewind() {
    const wasPlaying = this.playing;
    this.pause();
    this.startPos = 0;
    if (wasPlaying) this._start(0);
  }

  position() {
    if (!this.buffer) return 0;
    if (!this.playing) return this.startPos;
    return Math.min(this.buffer.duration, this.startPos + (audioContext().currentTime - this.startedAt));
  }

  duration() {
    return this.buffer ? this.buffer.duration : 0;
  }

  stop() {
    if (this.source) {
      try { this.source.onended = null; this.source.stop(); } catch { /* already stopped */ }
      this.source = null;
    }
    this.playing = false;
    this.startPos = 0;
    this.buffer = null;
  }
}

// ── Spectrogram (adapted from wild_tracks_studio/js/studio/viz.js) ──────

export function initSpectrogram(canvas, player) {
  const g = canvas.getContext('2d');
  let freq = null;
  const COL_W = 2;

  function bgColor() {
    return getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#f4f6f8';
  }

  function isDarkBg() {
    const bg = bgColor();
    return bg.startsWith('#') && parseInt(bg.slice(1, 3), 16) < 100;
  }

  function heat(v, dark) {
    const t = Math.min(1, (v - 0.06) / 0.94);
    if (dark) return `hsl(45, ${40 + t * 30}%, ${18 + t * 64}%)`;
    return `hsl(45, ${35 + t * 30}%, ${88 - t * 58}%)`;
  }

  function sizeCanvas() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(canvas.clientWidth * dpr);
    canvas.height = Math.round(130 * dpr);
    g.fillStyle = bgColor();
    g.fillRect(0, 0, canvas.width, canvas.height);
  }

  function tick() {
    requestAnimationFrame(tick);
    const an = player.analyser;
    if (!an || !player.playing) {
      g.fillStyle = bgColor();
      g.fillRect(0, 0, canvas.width, canvas.height);
      return;
    }
    if (!freq || freq.length !== an.frequencyBinCount) freq = new Uint8Array(an.frequencyBinCount);
    an.getByteFrequencyData(freq);

    g.drawImage(canvas, -COL_W, 0);
    g.fillStyle = bgColor();
    g.fillRect(canvas.width - COL_W, 0, COL_W, canvas.height);

    const nyquist = audioContext().sampleRate / 2;
    const maxBin = Math.min(freq.length - 1, Math.floor((12000 / nyquist) * freq.length));
    const h = canvas.height;
    const dark = isDarkBg();
    for (let y = 0; y < h; y++) {
      const bin = Math.floor(((h - 1 - y) / h) * maxBin);
      const v = freq[bin] / 255;
      if (v < 0.06) continue;
      g.fillStyle = heat(v, dark);
      g.fillRect(canvas.width - COL_W, y, COL_W, 1);
    }
  }

  sizeCanvas();
  addEventListener('resize', sizeCanvas);
  requestAnimationFrame(tick);
}
