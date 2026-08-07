// Pitch/rhythm visualizer — replaces the old live spectrogram on play.html.
//
// Adapted from misc/rhythm_viz/visualizer.html: a full-clip minimap (click to
// seek) above a scrolling glyph strip that follows the playhead, karaoke
// style. Unlike the prototype, this reads position/duration from a
// ClipPlayer (Web Audio buffer source) instead of an <audio> element, and
// the pitch/segment data comes from a JSON file pre-computed offline by
// misc/rhythm_viz/birdsong_analyzer.py (one per sample, same basename).

const SEGMENT_COLOR_VARS = {
  phrase: '--viz-phrase',
  series: '--viz-series',
  warble: '--viz-warble',
  trill: '--viz-trill',
  mixed: '--viz-mixed',
};

const SEGMENT_NOTES = {
  phrase: '♪',
  series: '♫',
  warble: '♬',
  trill: '≈',
  mixed: '≋',
};

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function pitchToMidi(pitch) {
  const match = typeof pitch === 'string' && pitch.match(/([A-G]#?)(\d+)/);
  if (!match) return 69;
  const [, note, octave] = match;
  return (parseInt(octave, 10) + 1) * 12 + NOTE_NAMES.indexOf(note);
}

const MINIMAP_H = 40;
const MAIN_H = 130;
const GLYPH_W = 18;
const MARGIN = 16;

export function initBirdViz(minimapCanvas, mainCanvas, player) {
  const mmCtx = minimapCanvas.getContext('2d');
  const mainCtx = mainCanvas.getContext('2d');
  let data = null;

  // Read once per redraw (not once per glyph) — getComputedStyle is not
  // free, and a single frame draws dozens of glyphs.
  function readPalette() {
    const style = getComputedStyle(document.documentElement);
    const read = (varName, fallback) => style.getPropertyValue(varName).trim() || fallback;
    const colors = {};
    for (const [type, varName] of Object.entries(SEGMENT_COLOR_VARS)) {
      colors[type] = read(varName, '#8c949e');
    }
    colors.danger = read('--danger', '#c0564e');
    colors.textMuted = read('--text-muted', '#8c949e');
    return colors;
  }

  function resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    minimapCanvas.width = Math.round(minimapCanvas.clientWidth * dpr);
    minimapCanvas.height = Math.round(MINIMAP_H * dpr);
    mmCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    mainCanvas.width = Math.round(mainCanvas.clientWidth * dpr);
    mainCanvas.height = Math.round(MAIN_H * dpr);
    mainCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redraw();
  }

  function midiRangeOf(slices) {
    const midis = slices.map((s) => (s.pitch ? pitchToMidi(s.pitch) : null)).filter((m) => m !== null);
    if (midis.length === 0) return null;
    const min = Math.min(...midis);
    const max = Math.max(...midis);
    return { min, max, range: max - min + 1 };
  }

  function drawMinimap() {
    const w = minimapCanvas.clientWidth;
    const h = MINIMAP_H;
    mmCtx.clearRect(0, 0, w, h);
    if (!data) return;

    const { slices, segments, metadata } = data;
    const duration = metadata.duration_sec;
    const range = midiRangeOf(slices);
    const palette = readPalette();
    const margin = 3;
    const playW = w - 2 * margin;
    const playH = h - 2 * margin;

    slices.forEach((slice) => {
      const segment = slice.segment_id ? segments[slice.segment_id] : null;
      if (!segment) return;
      const x = margin + (slice.time / duration) * playW;
      const color = palette[segment.type] || palette.mixed;
      let barH;
      let y;
      if (slice.pitch && range) {
        const normalized = (pitchToMidi(slice.pitch) - range.min) / range.range;
        barH = Math.max(2, normalized * playH);
        y = margin + playH - barH;
      } else {
        // No pitch estimate for this slice (silence, or unvoiced/percussive
        // sound) — still show a low rhythm tick so the segment's timing
        // reads on the overview, matching the main strip's placeholder.
        barH = 3;
        y = margin + playH - barH;
      }
      mmCtx.fillStyle = color;
      mmCtx.fillRect(x, y, 2, barH);
    });

    const t = player.position();
    const x = margin + (t / duration) * playW;
    mmCtx.strokeStyle = palette.danger;
    mmCtx.lineWidth = 2;
    mmCtx.beginPath();
    mmCtx.moveTo(x, 0);
    mmCtx.lineTo(x, h);
    mmCtx.stroke();
  }

  function bounce(isActive) {
    if (!isActive || !player.playing) return { scale: 1, offsetY: 0 };
    const phase = (Date.now() % 400) / 400;
    const amount = Math.abs(Math.sin(phase * Math.PI * 2));
    return { scale: 1 + amount * 0.3, offsetY: amount * 10 };
  }

  function drawMain() {
    const w = mainCanvas.clientWidth;
    const h = MAIN_H;
    mainCtx.clearRect(0, 0, w, h);
    if (!data || data.slices.length === 0) return;

    const { slices, segments, metadata } = data;
    const range = midiRangeOf(slices);
    const palette = readPalette();
    const playW = w - 2 * MARGIN;
    const playH = h - 2 * MARGIN;

    // Grid
    mainCtx.strokeStyle = palette.textMuted + '33';
    mainCtx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = MARGIN + (playH / 4) * i;
      mainCtx.beginPath();
      mainCtx.moveTo(MARGIN, y);
      mainCtx.lineTo(w - MARGIN, y);
      mainCtx.stroke();
    }

    const currentTime = player.position();
    const sliceSize = metadata.slice_size;
    const currentIdx = Math.floor(currentTime / sliceSize);
    const visibleSlices = Math.max(1, Math.floor(playW / GLYPH_W));
    const scrollOffset = Math.max(0, currentIdx - Math.floor(visibleSlices / 2));

    slices.forEach((slice, i) => {
      if (i < scrollOffset || i >= scrollOffset + visibleSlices) return;
      const x = MARGIN + (i - scrollOffset) * GLYPH_W;
      const segment = slice.segment_id ? segments[slice.segment_id] : null;
      if (!segment) return;
      const color = palette[segment.type] || palette.mixed;
      const isActive = Math.abs(currentTime - slice.time) < sliceSize * 1.5;

      if (slice.pitch && range) {
        const normalized = (pitchToMidi(slice.pitch) - range.min) / range.range;
        const y = MARGIN + playH - normalized * playH;
        const b = bounce(isActive);
        const glyphH = 26 * b.scale;
        const glyphW = GLYPH_W * 0.6 * b.scale;
        const glyphY = y - glyphH / 2 - b.offsetY;

        mainCtx.globalAlpha = isActive ? 1 : 0.6;
        mainCtx.fillStyle = color;
        mainCtx.fillRect(x - glyphW / 2, glyphY, glyphW, glyphH);

        // Outline + light fill reads on every segment color (gold, teal,
        // violet, ...) without needing a per-color contrast lookup.
        const noteY = glyphY + glyphH / 2;
        mainCtx.font = `${Math.max(10, glyphH * 0.6)}px sans-serif`;
        mainCtx.textAlign = 'center';
        mainCtx.textBaseline = 'middle';
        mainCtx.lineWidth = 2;
        mainCtx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
        mainCtx.strokeText(SEGMENT_NOTES[segment.type] || '♪', x, noteY);
        mainCtx.fillStyle = '#ffffff';
        mainCtx.fillText(SEGMENT_NOTES[segment.type] || '♪', x, noteY);
        mainCtx.globalAlpha = 1;
      } else {
        // Silence or unvoiced sound within a segment — low rhythm tick.
        mainCtx.globalAlpha = isActive ? 0.9 : 0.4;
        mainCtx.fillStyle = color;
        mainCtx.fillRect(x - 3, MARGIN + playH - 14, 6, 14);
        mainCtx.globalAlpha = 1;
      }
    });

    const playheadX = MARGIN + Math.min(Math.floor(visibleSlices / 2), currentIdx - scrollOffset) * GLYPH_W;
    mainCtx.strokeStyle = palette.danger;
    mainCtx.lineWidth = 2;
    mainCtx.beginPath();
    mainCtx.moveTo(playheadX, MARGIN - 8);
    mainCtx.lineTo(playheadX, h - MARGIN + 8);
    mainCtx.stroke();
  }

  function redraw() {
    drawMinimap();
    drawMain();
  }

  function seekFromEvent(canvas, event) {
    if (!data) return;
    const rect = canvas.getBoundingClientRect();
    const percent = (event.clientX - rect.left) / rect.width;
    player.seek(percent * data.metadata.duration_sec);
  }

  minimapCanvas.addEventListener('click', (e) => seekFromEvent(minimapCanvas, e));
  mainCanvas.addEventListener('click', (e) => seekFromEvent(mainCanvas, e));
  addEventListener('resize', resize);
  resize();

  (function loop() {
    requestAnimationFrame(loop);
    redraw();
  })();

  return {
    async load(jsonUrl) {
      data = null;
      redraw();
      try {
        const res = await fetch(jsonUrl);
        if (!res.ok) throw new Error(`${jsonUrl}: HTTP ${res.status}`);
        data = await res.json();
      } catch (err) {
        console.error('Failed to load bird viz data:', err);
        data = null;
      }
      redraw();
    },
    clear() {
      data = null;
      redraw();
    },
  };
}
