// Live spectrogram for one Learn panel — the pitch/spectrogram toggle's
// alternate view to js/bird_viz.js's main strip. Ported from
// wild_tracks_studio/js/studio/viz.js's AnalyserNode technique (frequency
// data read straight off audio that's actually playing), factored into a
// per-canvas/per-player instance instead of studio's single module-level
// canvas — Learn's compare mode needs two independent live analysers
// running at once, one per panel's ClipPlayer.
//
// Unlike js/bird_viz.js, there is no precomputed data to draw from: this
// view only ever shows something while its panel's clip is actually
// playing (see js/learn.js's `.idle` class, toggled on pause/stop).

const COL_W = 2;
const MAIN_H = 130; // matches .viz-main's CSS height, so toggling views doesn't jump

export function initSpectrogram(canvas, player) {
  const g = canvas.getContext('2d');
  let freq = null;

  function bgColor() {
    return getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#f4f6f8';
  }

  function isDarkBg() {
    const bg = bgColor();
    return bg.startsWith('#') && parseInt(bg.slice(1, 3), 16) < 100;
  }

  // Amber heat ramp with real contrast against the theme background:
  // light mode louder = darker/more saturated, dark mode louder = brighter.
  function heat(v, dark) {
    const t = Math.min(1, (v - 0.06) / 0.94);
    if (dark) return `hsl(45, ${40 + t * 30}%, ${18 + t * 64}%)`;
    return `hsl(45, ${35 + t * 30}%, ${88 - t * 58}%)`;
  }

  function resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(canvas.clientWidth * dpr);
    canvas.height = Math.round(MAIN_H * dpr);
    g.fillStyle = bgColor();
    g.fillRect(0, 0, canvas.width, canvas.height);
  }

  function tick() {
    requestAnimationFrame(tick);
    // Canvas starts (or gets toggled) hidden while the panel is in pitch
    // mode — clientWidth is 0 then, so canvas.width/height are 0 and
    // drawImage on a zero-sized canvas throws. Nothing to draw anyway.
    if (canvas.width === 0 || canvas.height === 0) return;
    const an = player.analyser;
    if (!an) {
      g.fillStyle = bgColor();
      g.fillRect(0, 0, canvas.width, canvas.height);
      return;
    }
    if (!freq || freq.length !== an.frequencyBinCount) freq = new Uint8Array(an.frequencyBinCount);
    an.getByteFrequencyData(freq);

    // scroll left
    g.drawImage(canvas, -COL_W, 0);
    g.fillStyle = bgColor();
    g.fillRect(canvas.width - COL_W, 0, COL_W, canvas.height);

    // draw newest column; show 0–12 kHz (where bird sound lives)
    const nyquist = an.context.sampleRate / 2;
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

  addEventListener('resize', resize);
  resize();
  requestAnimationFrame(tick);

  return { resize };
}
