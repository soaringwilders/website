// Controller for my-birds.html — the 14-species lifetime checklist.

import { loadMetadata, WTS_BASE } from './common.js';
import { getAllStats, resetAllProgress } from './progress.js';

const APP = {

  CONFIG: Object.freeze({}),

  species: [],

  async init() {
    document.getElementById('reset-btn').addEventListener('click', () => this.resetProgress());
    const { species } = await loadMetadata();
    this.species = [...species].sort((a, b) => a.commonName.localeCompare(b.commonName));
    this.render();
  },

  render() {
    const stats = getAllStats();
    this._updateStatsStrip(stats);
    this._updateBirdsGrid(stats);
  },

  _updateStatsStrip(stats) {
    const total = this.species.length;
    const identified = this.species.filter((s) => stats[s.id]?.bestHints !== undefined && stats[s.id]?.bestHints !== null).length;
    const attempted = this.species.filter((s) => stats[s.id]?.attempts > 0).length;
    document.getElementById('stat-identified').textContent = `${identified} / ${total}`;
    document.getElementById('stat-attempted').textContent = `${attempted} / ${total}`;
  },

  _updateBirdsGrid(stats) {
    const grid = document.getElementById('birds-grid');
    grid.innerHTML = '';
    for (const sp of this.species) {
      const stat = stats[sp.id];
      const card = document.createElement('div');
      card.className = 'bird-card';

      let badgeHtml;
      if (!stat || stat.attempts === 0) {
        card.classList.add('never-tried');
        badgeHtml = `<span class="bird-badge never">Never tried</span>`;
      } else if (stat.bestHints !== null) {
        badgeHtml = `<span class="bird-badge best">Best: ${stat.bestHints} hop${stat.bestHints === 1 ? '' : 's'}</span>`;
      } else {
        badgeHtml = `<span class="bird-badge revealed-only">Revealed only</span>`;
      }

      card.innerHTML = `
        <div class="bird-thumb"><img src="${WTS_BASE}${sp.image}" alt="${sp.commonName}"></div>
        <span class="name">${sp.commonName}</span>
        ${badgeHtml}
        ${stat ? `<span class="small muted">${stat.attempts} attempt${stat.attempts === 1 ? '' : 's'}</span>` : ''}
      `;
      grid.appendChild(card);
    }
  },

  resetProgress() {
    if (!confirm('Reset all Calls of the Wild progress? This clears every bird\'s best score and cannot be undone.')) return;
    resetAllProgress();
    this.render();
  },
};

window.APP = APP;
APP.init();
