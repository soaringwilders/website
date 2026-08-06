// Lifetime progress record (localStorage, spans visits) — see the "Species
// checklist only" decision in ref/design_calls_of_the_wild_v1.md. Per
// species: times attempted, best-ever hop count on a correct guess, and
// whether the player has ever given up on it instead of guessing. A "hop"
// is a hint reveal or a wrong guess — each costs one hop toward the score.

const PROGRESS_KEY = 'callsofthewild.progress.v1';

function readProgress() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PROGRESS_KEY));
    return parsed && parsed.bySpecies ? parsed : { bySpecies: {} };
  } catch {
    return { bySpecies: {} };
  }
}

function writeProgress(progress) {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    /* storage full or unavailable — best-effort only */
  }
}

export function getAllStats() {
  return readProgress().bySpecies;
}

export function getSpeciesStat(speciesId) {
  return readProgress().bySpecies[speciesId] ?? null;
}

// outcome: 'guessed' (correct guess, hopsUsed = hints requested + wrong
// guesses made before the guess) or 'revealed' (gave up via "What is this
// bird?"). The stored field stays named `bestHints` for backward
// compatibility with existing saved progress, though it now tracks hops.
export function recordResult(speciesId, outcome, hopsUsed) {
  const progress = readProgress();
  const prev = progress.bySpecies[speciesId] ?? { attempts: 0, bestHints: null, everRevealed: false };
  const next = { ...prev, attempts: prev.attempts + 1 };
  if (outcome === 'guessed') {
    next.bestHints = next.bestHints === null ? hopsUsed : Math.min(next.bestHints, hopsUsed);
  } else {
    next.everRevealed = true;
  }
  progress.bySpecies[speciesId] = next;
  writeProgress(progress);
  return next;
}

export function resetAllProgress() {
  writeProgress({ bySpecies: {} });
}
