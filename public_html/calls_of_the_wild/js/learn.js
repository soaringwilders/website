// Controller for learn.html — see ref/design_learn_calls_of_the_wild.md for
// the full design. Two symmetric Panels (A always visible, B revealed by the
// "Compare" toggle), each with its own compact bird-picker trigger + ClipPlayer
// + visualizer. Both panels' viz modules are initialized once at startup and
// just have their canvases shown/hidden — simpler than tearing down/rebuilding
// a panel's audio graph and RAF loops every time compare mode is toggled.
//
// The full selector list + fact card live in a single shared modal (opened by
// clicking either panel's compact trigger) rather than inline per panel —
// keeps both panels short enough to sit stacked on screen together without
// scrolling, which is the whole point of a side-by-side comparison tool.

import { loadMetadata, WTS_BASE, toast } from './common.js';
import { ClipPlayer } from './audio.js';
import { initBirdViz } from './bird_viz.js';
import { initSpectrogram } from './spectrogram_viz.js';

const APP = {
  vizMode: 'pitch',
  compareOn: false,
  species: [],
  sortedSpecies: [],
  recordingsBySpecies: null,
  speciesById: null,
  panels: null, // { a, b }
  modalPanel: null, // which panel the open modal is picking for
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// Deterministic pleasant hue per species — same formula as
// wild_tracks_studio's js/studio/state.js speciesColor(), duplicated here
// rather than imported since it's a one-line pure function and the two apps
// otherwise don't share JS modules across their app boundary.
function speciesColor(speciesId) {
  let h = 0;
  for (const ch of speciesId) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h}, 42%, 42%)`;
}

function createPanel(key) {
  const root = document.getElementById(`panel-${key}`);
  return {
    key,
    root,
    triggerEl: root.querySelector('.selector-trigger'),
    minimapCanvas: root.querySelector('.viz-minimap'),
    mainCanvas: root.querySelector('.viz-main'),
    spectrogramCanvas: root.querySelector('.viz-spectrogram'),
    playPauseBtn: root.querySelector('.play-pause-btn'),
    rewindBtn: root.querySelector('.rewind-btn'),
    errorEl: root.querySelector('.clip-error'),
    retryBtn: root.querySelector('.retry-load-btn'),
    player: new ClipPlayer(),
    viz: null,
    spectrogram: null,
    species: null,
    recording: null,
  };
}

function otherPanel(panel) {
  return panel === APP.panels.a ? APP.panels.b : APP.panels.a;
}

// ── Compact trigger (normal view — thumbnail + name only) ───────────────

function wireTrigger(panel) {
  panel.triggerEl.addEventListener('click', () => openSelectorModal(panel));
}

function updateTrigger(panel) {
  const { species: sp, recording: rec } = panel;
  const img = panel.triggerEl.querySelector('img');
  img.src = WTS_BASE + sp.image;
  img.alt = sp.commonName;
  img.onerror = () => { img.onerror = null; img.src = WTS_BASE + 'base_res/img/birds/_generic.jpg'; };
  panel.triggerEl.querySelector('.selector-trigger-name').textContent = sp.commonName;
  panel.triggerEl.querySelector('.selector-trigger-variant').textContent = rec.label;
}

// ── Shared bird-picker modal ─────────────────────────────────────────────

function wireModal() {
  const backdrop = document.getElementById('selector-modal');
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeSelectorModal(); });
  document.getElementById('selector-modal-close').addEventListener('click', closeSelectorModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !backdrop.hidden) closeSelectorModal();
  });
}

function openSelectorModal(panel) {
  APP.modalPanel = panel;
  document.getElementById('selector-modal-title').textContent =
    `Choose Bird ${panel.key.toUpperCase()}`;
  renderModalList(panel);
  const factEl = document.getElementById('selector-modal-fact');
  if (panel.species && panel.recording) {
    renderFactCard(factEl, panel.species, panel.recording);
  } else {
    factEl.innerHTML = '<p class="small muted">Pick a bird to see its call up close.</p>';
  }
  document.getElementById('selector-modal').hidden = false;
}

function closeSelectorModal() {
  document.getElementById('selector-modal').hidden = true;
  APP.modalPanel = null;
}

function renderModalList(panel) {
  const listEl = document.getElementById('selector-modal-list');
  listEl.textContent = '';
  for (const sp of APP.sortedSpecies) {
    const title = document.createElement('div');
    title.className = 'lib-group-title';
    title.textContent = sp.commonName;
    listEl.appendChild(title);
    for (const rec of APP.recordingsBySpecies.get(sp.id) ?? []) {
      listEl.appendChild(modalRow(panel, sp, rec));
    }
  }
}

function modalRow(panel, sp, rec) {
  const el = document.createElement('div');
  el.className = 'sample-item';
  if (panel.recording && panel.recording.id === rec.id) el.classList.add('selected');
  el.dataset.recordingId = rec.id;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.title = `${sp.commonName} — ${rec.label}`;

  const swatch = document.createElement('div');
  swatch.className = 'swatch';
  swatch.style.background = speciesColor(sp.id);

  const titles = document.createElement('div');
  titles.className = 'titles';
  const spEl = document.createElement('div');
  spEl.className = 'sp';
  spEl.textContent = sp.commonName;
  const variant = document.createElement('div');
  variant.className = 'variant';
  variant.textContent = rec.label;
  titles.append(spEl, variant);
  el.append(swatch, titles);

  // Hovering/focusing previews the fact card without committing; clicking
  // (or Enter/Space) commits the pick and closes the modal.
  const preview = () => renderFactCard(document.getElementById('selector-modal-fact'), sp, rec);
  el.addEventListener('mouseenter', preview);
  el.addEventListener('focus', preview);

  const commit = () => { selectRecording(panel, sp, rec); closeSelectorModal(); };
  el.addEventListener('click', commit);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); commit(); }
  });
  return el;
}

async function selectRecording(panel, sp, rec) {
  panel.species = sp;
  panel.recording = rec;
  updateTrigger(panel);

  panel.errorEl.hidden = true;
  panel.playPauseBtn.disabled = true;
  panel.rewindBtn.disabled = true;
  panel.viz.clear();
  try {
    // Pitch/segment analysis JSON is optional cosmetic data (bird_viz.js
    // swallows its own load errors) — never let a missing one block selection.
    panel.viz.load(WTS_BASE + rec.file.replace(/\.mp3$/i, '.json'));
    await panel.player.load(WTS_BASE + rec.file);
    panel.playPauseBtn.disabled = false;
    panel.rewindBtn.disabled = false;
    updatePlayButton(panel);
  } catch (err) {
    console.error('Failed to load recording:', err);
    panel.errorEl.hidden = false;
  }
}

// ── Fact card (adapted from wild_tracks_studio's library.js; used only
// inside the shared modal now, not inline per panel) ────────────────────

function renderFactCard(card, sp, rec) {
  const stats = [
    ['Habitat', sp.habitatPrimary],
    ['Diet', sp.dietPrimary],
    ['Mass', sp.massAvg ? `${sp.massAvg} g avg` : null],
  ].filter(([, val]) => val);

  card.innerHTML = `
    <div class="fc-tip-body">
      <div class="fc-tip-img-wrap"><img src="${esc(WTS_BASE + sp.image)}" alt="${esc(sp.commonName)}"></div>
      <h3>${esc(sp.commonName)}</h3>
      <div class="fc-sci">${esc(sp.scientificName)} <span class="muted">· ${esc(rec.label)}</span></div>
      <div class="fc-taxon small muted">${esc([sp.order, sp.family].filter(Boolean).join(' · '))}</div>
      <p class="fc-fact small">${esc(sp.fact)}</p>
      <div class="fact-stats" style="margin-top: 0.4rem">
        ${stats.map(([label, val]) => `<span class="fact-stat"><span class="fact-stat-label">${esc(label)}</span>${esc(val)}</span>`).join('')}
      </div>
      <div class="status" style="margin-top: 0.3rem"><span class="chip static">🌍 ${esc(sp.conservationStatus)}</span></div>
      <div class="credit" style="margin-top: 0.4rem">Recording: ${esc(rec.attribution.recordist)} · ${esc(rec.attribution.source)} · ${esc(rec.attribution.license)}</div>
    </div>
  `;
  const img = card.querySelector('img');
  img.onerror = () => { img.onerror = null; img.src = WTS_BASE + 'base_res/img/birds/_generic.jpg'; };

  if (sp.detail && window.BirdDetail) {
    const profileBtn = document.createElement('button');
    profileBtn.className = 'btn small';
    profileBtn.style.marginTop = '0.6rem';
    profileBtn.textContent = 'Full bird profile →';
    profileBtn.addEventListener('click', () => window.BirdDetail.open(sp.detail));
    card.appendChild(profileBtn);
  }
}

// ── Transport ────────────────────────────────────────────────────────

function wireTransport(panel) {
  panel.playPauseBtn.addEventListener('click', () => togglePlay(panel));
  panel.rewindBtn.addEventListener('click', () => {
    panel.player.rewind();
    updatePlayButton(panel);
  });
  panel.retryBtn.addEventListener('click', () => {
    if (panel.recording) selectRecording(panel, panel.species, panel.recording);
  });
  panel.player.onended = () => updatePlayButton(panel);
}

// Compare mode plays exclusively: starting one panel auto-pauses the other,
// so the two clips never overlap into noise.
function togglePlay(panel) {
  if (panel.player.playing) {
    panel.player.pause();
  } else {
    const other = otherPanel(panel);
    if (other && !other.root.hidden && other.player.playing) {
      other.player.pause();
      updatePlayButton(other);
    }
    panel.player.play();
  }
  updatePlayButton(panel);
}

function updatePlayButton(panel) {
  const playing = panel.player.playing;
  panel.playPauseBtn.textContent = playing ? '⏸' : '▶';
  panel.playPauseBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  panel.spectrogramCanvas.classList.toggle('idle', !playing);
}

// ── Viz mode toggle (shared between both panels) ────────────────────────

function wireVizToggle() {
  document.getElementById('viz-toggle').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-viz]');
    if (btn) setVizMode(btn.dataset.viz);
  });
}

function setVizMode(mode) {
  APP.vizMode = mode;
  for (const btn of document.querySelectorAll('#viz-toggle [data-viz]')) {
    const on = btn.dataset.viz === mode;
    btn.classList.toggle('toggled', on);
    btn.setAttribute('aria-selected', String(on));
  }
  for (const panel of [APP.panels.a, APP.panels.b]) {
    panel.mainCanvas.hidden = mode !== 'pitch';
    panel.spectrogramCanvas.hidden = mode !== 'spectrogram';
  }
  // Canvases just toggled visibility — their intrinsic pixel size was 0
  // while hidden, so force both viz modules to re-measure and resize now
  // that clientWidth/clientHeight are real again.
  requestAnimationFrame(() => dispatchEvent(new Event('resize')));
}

// ── Compare toggle ───────────────────────────────────────────────────

function wireCompareToggle() {
  const btn = document.getElementById('compare-toggle');
  btn.addEventListener('click', () => {
    APP.compareOn = !APP.compareOn;
    APP.panels.b.root.hidden = !APP.compareOn;
    btn.textContent = APP.compareOn ? '− Remove comparison' : '+ Compare with another bird';
    if (!APP.compareOn && APP.panels.b.player.playing) {
      APP.panels.b.player.pause();
      updatePlayButton(APP.panels.b);
    }
    if (APP.compareOn) requestAnimationFrame(() => dispatchEvent(new Event('resize')));
  });
}

// ── Init ─────────────────────────────────────────────────────────────

async function init() {
  const { species, recordingsBySpecies, speciesById } = await loadMetadata();
  APP.species = species;
  APP.recordingsBySpecies = recordingsBySpecies;
  APP.speciesById = speciesById;
  APP.sortedSpecies = [...species].sort((a, b) => a.commonName.localeCompare(b.commonName));

  if (APP.sortedSpecies.length < 2) {
    toast('Not enough playable species found — check metadata.json and hints.js.');
    return;
  }

  APP.panels = { a: createPanel('a'), b: createPanel('b') };
  for (const panel of Object.values(APP.panels)) {
    panel.viz = initBirdViz(panel.minimapCanvas, panel.mainCanvas, panel.player);
    panel.spectrogram = initSpectrogram(panel.spectrogramCanvas, panel.player);
    wireTransport(panel);
    wireTrigger(panel);
  }

  wireVizToggle();
  wireCompareToggle();
  wireModal();

  const [first, second] = APP.sortedSpecies;
  await selectRecording(APP.panels.a, first, APP.recordingsBySpecies.get(first.id)[0]);
  await selectRecording(APP.panels.b, second, APP.recordingsBySpecies.get(second.id)[0]);
}

window.APP = APP;
init();
