// Game controller for play.html — see ref/design_calls_of_the_wild_v1.md
// for the full Round/Session state machine this implements.

import { loadMetadata, WTS_BASE, toast } from './common.js';
import { ClipPlayer } from './audio.js';
import { initBirdViz } from './bird_viz.js';
import { recordResult } from './progress.js';

const APP = {

  CONFIG: Object.freeze({
    WRONG_GUESS_MS: 420,
    FANFARE_HOLD_MS: 550,
    FANFARE_TOTAL_MS: 950,
    HINT_REFLOW_MS: 500,
  }),

  species: [],
  recordingsBySpecies: null,
  player: new ClipPlayer(),
  viz: null,
  factTip: null,
  progressTip: null,
  session: null, // { order: [speciesId...], index, results: [] }
  round: null,   // { species, recording, remainingHintIdx: [], shownOrder: [], hops, resolved }

  async init() {
    this.player.onended = () => this._updatePlayButton();
    document.getElementById('play-pause-btn').addEventListener('click', () => this.togglePlay());
    document.getElementById('rewind-btn').addEventListener('click', () => this.rewind());
    document.getElementById('hint-btn').addEventListener('click', () => this.showHint());
    document.getElementById('giveup-btn').addEventListener('click', () => this.giveUp());
    document.getElementById('play-again-btn').addEventListener('click', () => this.startSession());
    document.getElementById('retry-load-btn').addEventListener('click', () => this._loadRoundClip());
    document.getElementById('skip-round-btn').addEventListener('click', () => this._skipUnloadableRound());

    this.factTip = window.HoverTooltip.create('cotw-fact-tip');
    this.progressTip = window.HoverTooltip.create('cotw-progress-tip');
    this.progressTip.bind(document.getElementById('session-dots'), () => this._progressTipHTML());

    const { species, recordingsBySpecies } = await loadMetadata();
    this.species = species;
    this.recordingsBySpecies = recordingsBySpecies;

    if (this.species.length < 2) {
      toast('Not enough playable species found — check metadata.json and hints.js.');
      return;
    }

    this.viz = initBirdViz(document.getElementById('viz-minimap'), document.getElementById('viz-main'), this.player);
    this._buildGuessNames();
    this.startSession();
  },

  // ── Session lifecycle ────────────────────────────────────────────────
  startSession() {
    document.getElementById('session-summary').hidden = true;
    document.getElementById('game-area').hidden = false;
    this.session = { order: this._shuffled(this.species.map((s) => s.id)), index: 0, results: [] };
    this._renderSessionDots();
    this.startRound();
  },

  startRound() {
    const speciesId = this.session.order[this.session.index];
    const species = this.species.find((s) => s.id === speciesId);
    this.round = {
      species,
      recording: null,
      remainingHintIdx: this._shuffled(HINTS[species.commonName].map((_, i) => i)),
      shownOrder: [],
      hops: 0, // hint reveals + wrong guesses, each costs one hop
      resolved: false,
    };
    this._renderSessionDots();
    this._resetGuessNames();
    this._resetHintCloud();
    this._updateHintButton();
    document.getElementById('giveup-btn').disabled = false;
    document.getElementById('round-complete-bar').hidden = true;
    this._loadRoundClip();
  },

  async _loadRoundClip() {
    document.getElementById('clip-error').hidden = true;
    document.getElementById('play-pause-btn').disabled = true;
    document.getElementById('rewind-btn').disabled = true;
    this.viz.clear();
    try {
      const recs = this.recordingsBySpecies.get(this.round.species.id);
      const rec = recs[Math.floor(Math.random() * recs.length)];
      this.round.recording = rec;
      // Analysis JSON is optional cosmetic data (js/bird_viz.js swallows its
      // own load errors) — never let a missing/failed one block the round.
      this.viz.load(WTS_BASE + rec.file.replace(/\.mp3$/i, '.json'));
      await this.player.loadAndPlay(WTS_BASE + rec.file);
      document.getElementById('play-pause-btn').disabled = false;
      document.getElementById('rewind-btn').disabled = false;
      this._updatePlayButton();
    } catch (err) {
      document.getElementById('clip-error').hidden = false;
      document.getElementById('ambient-bg').classList.remove('playing');
    }
  },

  _skipUnloadableRound() {
    this.session.order.splice(this.session.index, 1);
    if (this.session.order.length === 0) {
      toast('No playable clips left in this session.');
      this._showSessionSummary();
      return;
    }
    if (this.session.index >= this.session.order.length) this.session.index = 0;
    this._renderSessionDots();
    this.startRound();
  },

  nextRound() {
    this.session.index += 1;
    if (this.session.index >= this.session.order.length) {
      this._showSessionSummary();
    } else {
      this.startRound();
    }
  },

  // ── Transport ────────────────────────────────────────────────────────
  togglePlay() {
    if (this.player.playing) this.player.pause();
    else this.player.play();
    this._updatePlayButton();
  },

  rewind() {
    this.player.rewind();
    this._updatePlayButton();
  },

  _updatePlayButton() {
    const btn = document.getElementById('play-pause-btn');
    btn.textContent = this.player.playing ? '⏸' : '▶';
    btn.setAttribute('aria-label', this.player.playing ? 'Pause' : 'Play');
    document.getElementById('ambient-bg').classList.toggle('playing', this.player.playing);
  },

  // ── Hints ────────────────────────────────────────────────────────────
  showHint() {
    if (this.round.resolved || this.round.remainingHintIdx.length === 0) return;
    const idx = this.round.remainingHintIdx.pop();
    this.round.shownOrder.push(idx);
    this.round.hops += 1;
    this._addHintBubble(idx);
    this._updateHintButton();
  },

  _updateHintButton() {
    const btn = document.getElementById('hint-btn');
    const remaining = this.round.remainingHintIdx.length;
    btn.disabled = this.round.resolved || remaining === 0;
    btn.textContent = remaining === 0 ? 'No more hints' : 'Show me a hint';
  },

  _resetHintCloud() {
    document.getElementById('hint-cloud').innerHTML = '';
  },

  // Appends one new hint bubble with a slow, dramatic fade-in, while the
  // existing bubbles glide smoothly to their new positions (FLIP technique:
  // record positions before the new bubble reflows the layout, then undo
  // the jump with an inverse transform and let it transition back to 0).
  _addHintBubble(idx) {
    const cloud = document.getElementById('hint-cloud');
    const existing = [...cloud.children];
    // Clear the previous "latest" emphasis first, so its (minor) width
    // change from losing bold text is captured in the FLIP reflow too.
    existing.forEach((el) => el.classList.remove('hint-bubble-latest'));
    const firstRects = existing.map((el) => el.getBoundingClientRect());

    const bubble = document.createElement('div');
    bubble.className = 'hint-bubble';
    bubble.textContent = HINTS[this.round.species.commonName][idx];
    cloud.appendChild(bubble);

    existing.forEach((el, i) => {
      const last = el.getBoundingClientRect();
      const first = firstRects[i];
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (!dx && !dy) return;
      el.style.transition = 'none';
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      el.getBoundingClientRect(); // force reflow before re-enabling transition
      requestAnimationFrame(() => {
        el.style.transition = `transform ${this.CONFIG.HINT_REFLOW_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
        el.style.transform = '';
      });
    });

    requestAnimationFrame(() => bubble.classList.add('hint-bubble-show', 'hint-bubble-latest'));
  },

  // ── Guessing ─────────────────────────────────────────────────────────
  _buildGuessNames() {
    const wrap = document.getElementById('guess-names');
    wrap.innerHTML = '';
    for (const sp of this._sortedSpecies()) {
      const btn = document.createElement('button');
      btn.className = 'chip guess-name';
      btn.type = 'button';
      btn.dataset.speciesId = sp.id;
      btn.textContent = sp.commonName;
      this.factTip.bind(btn, () => this._factCardHTML(sp), () => this.guess(sp.id));
      wrap.appendChild(btn);
    }
  },

  _sortedSpecies() {
    return [...this.species].sort((a, b) => a.commonName.localeCompare(b.commonName));
  },

  _factCardHTML(sp) {
    const e = this._esc;
    return `
      <div class="fc-tip-body">
        <div class="fc-tip-img-wrap"><img src="${e(WTS_BASE + sp.image)}" alt=""></div>
        <h3>${e(sp.commonName)}</h3>
        <div class="fc-sci">${e(sp.scientificName)}</div>
        <div class="fc-taxon small muted">${e([sp.order, sp.family].filter(Boolean).join(' · '))}</div>
        <p class="fc-fact small">${e(sp.fact)}</p>
      </div>
    `;
  },

  _esc(s) {
    return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  },

  _resetGuessNames() {
    for (const btn of document.querySelectorAll('.guess-name')) {
      btn.classList.remove('wrong', 'correct');
      btn.disabled = false;
    }
  },

  guess(speciesId) {
    if (!this.round || this.round.resolved) return;
    const btn = document.querySelector(`.guess-name[data-species-id="${speciesId}"]`);
    if (!btn) return;
    if (speciesId === this.round.species.id) {
      btn.classList.add('correct');
      this._resolveRound('guessed');
    } else {
      this.round.hops += 1;
      btn.classList.remove('wrong');
      // eslint-disable-next-line no-unused-expressions
      void btn.offsetWidth; // restart animation if clicked repeatedly
      btn.classList.add('wrong');
      setTimeout(() => btn.classList.remove('wrong'), this.CONFIG.WRONG_GUESS_MS);
    }
  },

  giveUp() {
    if (!this.round || this.round.resolved) return;
    this._resolveRound('revealed');
  },

  // ── Resolution & reveal ──────────────────────────────────────────────
  _resolveRound(outcome) {
    this.round.resolved = true;
    const hopsUsed = this.round.hops;
    const species = this.round.species;
    recordResult(species.id, outcome, hopsUsed);
    this.session.results.push({ species, outcome, hops: hopsUsed });

    this.player.pause();
    this._updatePlayButton();
    this.factTip.hide();
    document.getElementById('hint-btn').disabled = true;
    document.getElementById('giveup-btn').disabled = true;
    for (const btn of document.querySelectorAll('.guess-name')) btn.disabled = true;

    this._renderSessionDots();

    if (outcome === 'guessed') {
      this._showMatchFanfare(() => this._finishReveal(outcome, hopsUsed));
    } else {
      this._finishReveal(outcome, hopsUsed);
    }
  },

  // A brief celebratory toast that fades into the fact-card reveal —
  // acknowledging the correct guess before the modal takes over.
  _showMatchFanfare(onDone) {
    const el = document.createElement('div');
    el.className = 'match-fanfare';
    el.innerHTML = `
      <span class="fanfare-deco" style="--i:0">🎉</span>
      <span class="fanfare-text">You matched the bird!</span>
      <span class="fanfare-deco" style="--i:1">✨</span>
    `;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => el.classList.add('fade-out'), this.CONFIG.FANFARE_HOLD_MS);
    setTimeout(() => {
      el.remove();
      onDone();
    }, this.CONFIG.FANFARE_TOTAL_MS);
  },

  _finishReveal(outcome, hopsUsed) {
    this._renderRoundComplete(outcome, hopsUsed);
    this._openReveal(outcome, hopsUsed);
  },

  _renderRoundComplete(outcome, hopsUsed) {
    const bar = document.getElementById('round-complete-bar');
    const isLast = this.session.index === this.session.order.length - 1;
    const resultText = outcome === 'guessed'
      ? `Correct — ${hopsUsed} hop${hopsUsed === 1 ? '' : 's'} used.`
      : 'Revealed.';
    bar.innerHTML = `
      <span>${resultText}</span>
      <button class="btn btn-primary" id="inline-next-btn">${isLast ? 'See session summary →' : 'Next bird →'}</button>
    `;
    bar.hidden = false;
    document.getElementById('inline-next-btn').addEventListener('click', () => this.nextRound(), { once: true });
  },

  _openReveal(outcome, hopsUsed) {
    window.BirdDetail.open(this.round.species.detail);
    const body = document.getElementById('bd-panel-body');
    const cta = document.createElement('div');
    cta.className = 'cotw-reveal-cta';
    const resultHtml = outcome === 'guessed'
      ? `Guessed correctly after ${hopsUsed} hop${hopsUsed === 1 ? '' : 's'}!`
      : `<span class="cotw-revealed">Revealed</span> — better luck next time.`;
    const isLast = this.session.index === this.session.order.length - 1;
    cta.innerHTML = `
      <div class="cotw-reveal-result">${resultHtml}</div>
      <button class="btn btn-primary" id="cotw-next-btn">${isLast ? 'See session summary →' : 'Next bird →'}</button>
    `;
    body.prepend(cta);
    document.getElementById('cotw-next-btn').addEventListener('click', () => {
      window.BirdDetail.close();
      this.nextRound();
    }, { once: true });
  },

  // ── Session progress UI ──────────────────────────────────────────────
  _renderSessionDots() {
    const wrap = document.getElementById('session-dots');
    wrap.innerHTML = '';
    this.session.order.forEach((speciesId, i) => {
      const dot = document.createElement('span');
      dot.className = 'session-dot';
      const result = this.session.results.find((r) => r.species.id === speciesId);
      if (result) {
        dot.classList.add('done');
        if (result.outcome === 'revealed') dot.classList.add('revealed');
      } else if (i === this.session.index) {
        dot.classList.add('current');
      }
      wrap.appendChild(dot);
    });
    document.getElementById('round-counter').textContent =
      `Round ${this.session.index + 1} of ${this.session.order.length}`;
  },

  _progressTipHTML() {
    const total = this.session.order.length;
    const results = this.session.results;
    if (results.length === 0) {
      return `<div class="progress-tip-body"><div class="pt-row"><strong>0</strong> of ${total} rounds played</div></div>`;
    }
    const correct = results.filter((r) => r.outcome === 'guessed').length;
    const revealed = results.filter((r) => r.outcome === 'revealed').length;
    const hops = results.reduce((sum, r) => sum + r.hops, 0);
    return `
      <div class="progress-tip-body">
        <div class="pt-row"><strong>${results.length}</strong> of ${total} rounds played</div>
        <div class="pt-row">${correct} correct · ${revealed} revealed</div>
        <div class="pt-row">${hops} hop${hops === 1 ? '' : 's'} used</div>
      </div>
    `;
  },

  // ── Session summary ──────────────────────────────────────────────────
  _showSessionSummary() {
    document.getElementById('game-area').hidden = true;
    const panel = document.getElementById('session-summary');
    panel.hidden = false;
    const list = document.getElementById('summary-list');
    list.innerHTML = '';
    for (const r of this.session.results) {
      const row = document.createElement('div');
      row.className = 'summary-row';
      const badge = r.outcome === 'revealed'
        ? `<span class="summary-badge revealed">Revealed</span>`
        : `<span class="summary-badge ${r.hops === 0 ? 'great' : ''}">${r.hops} hop${r.hops === 1 ? '' : 's'}</span>`;
      row.innerHTML = `<div class="summary-thumb"><img src="${WTS_BASE}${r.species.image}" alt=""></div><span class="name">${r.species.commonName}</span>${badge}`;
      list.appendChild(row);
    }
    const guessedCount = this.session.results.filter((r) => r.outcome === 'guessed').length;
    document.getElementById('summary-headline').textContent =
      `${guessedCount} of ${this.session.results.length} birds guessed correctly.`;
  },

  // ── Utils ────────────────────────────────────────────────────────────
  _shuffled(arr) {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  },
};

window.APP = APP;
APP.init();
