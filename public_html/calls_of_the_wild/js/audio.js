// Single-clip playback.
//
// Unlike wild_tracks_studio's js/audio.js (multi-track song Transport), a
// Round here only ever plays one clip at a time, so this is a much smaller
// buffer-source -> gain -> destination graph.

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
    this.gain = null;
    this.playing = false;
    this.startedAt = 0;
    this.startPos = 0;
    this.onended = null;
  }

  _ensureGraph() {
    const ac = audioContext();
    if (!this.gain) {
      this.gain = ac.createGain();
      // Live spectrogram tap (js/spectrogram_viz.js) — created lazily here
      // rather than only when needed, since a Learn panel may switch into
      // spectrogram mode after a clip is already loaded.
      this.analyser = ac.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.6;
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

  // Loads a clip without starting playback — for pages like learn.html where
  // selecting a bird populates the visualizer/fact card but must never
  // autoplay audio.
  async load(url) {
    this.stop();
    this._ensureGraph();
    this.buffer = await loadClip(url);
    this.startPos = 0;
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

  seek(sec) {
    if (!this.buffer) return;
    const wasPlaying = this.playing;
    const clamped = Math.max(0, Math.min(this.buffer.duration, sec));
    this.pause();
    this.startPos = clamped;
    if (wasPlaying) this._start(clamped);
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
