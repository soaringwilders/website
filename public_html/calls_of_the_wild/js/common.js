// Shared page helpers: theme toggle, toasts, metadata loading.
// Species/recording data is fetched directly from wild_tracks_studio's
// metadata.json (shared in place, not duplicated) — see design doc.

const THEME_KEY = 'callsofthewild.theme';
export const WTS_BASE = '../wild_tracks_studio/';

export function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'light' || saved === 'dark') {
    document.documentElement.dataset.theme = saved;
  }
  const btn = document.querySelector('[data-theme-toggle]');
  if (!btn) return;
  const syncLabel = () => {
    btn.textContent = currentTheme() === 'dark' ? '☀️' : '🌙';
    btn.setAttribute('aria-label', currentTheme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  };
  btn.addEventListener('click', () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem(THEME_KEY, next);
    syncLabel();
  });
  syncLabel();
}

function currentTheme() {
  const explicit = document.documentElement.dataset.theme;
  if (explicit) return explicit;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

let toastWrap = null;

export function toast(message, ms = 2600) {
  if (!toastWrap) {
    toastWrap = document.createElement('div');
    toastWrap.className = 'toast-wrap';
    document.body.appendChild(toastWrap);
  }
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  toastWrap.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

let metadataPromise = null;

// Loads wild_tracks_studio/data/metadata.json once and returns
// { raw, speciesById, recordingsBySpecies }, restricted to the 14 species
// that have both audio recordings and bird_facts.md hint content.
export function loadMetadata() {
  if (!metadataPromise) {
    metadataPromise = fetch(WTS_BASE + 'data/metadata.json')
      .then((r) => {
        if (!r.ok) throw new Error(`metadata.json: HTTP ${r.status}`);
        return r.json();
      })
      .then((raw) => {
        const recordingsBySpecies = new Map();
        for (const rec of raw.recordings) {
          if (!recordingsBySpecies.has(rec.speciesId)) recordingsBySpecies.set(rec.speciesId, []);
          recordingsBySpecies.get(rec.speciesId).push(rec);
        }
        const species = raw.species.filter(
          (s) => window.HINTS && window.HINTS[s.commonName] && recordingsBySpecies.has(s.id)
        );
        const speciesById = new Map(species.map((s) => [s.id, s]));
        return { raw, species, speciesById, recordingsBySpecies };
      });
  }
  return metadataPromise;
}
