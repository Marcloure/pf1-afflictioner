/**
 * Affliction rules logic.
 *
 * Pure functions only: no Foundry or PF1e globals, so this file can be unit-tested in Node.
 * Every function takes the affliction definition and its running state and returns new objects;
 * inputs are never mutated. Times are world time in seconds.
 */

export const KINDS = ["poison", "disease", "curse"];
export const SAVE_TYPES = ["fort", "ref", "will"];

/** Seconds per time unit. A round is 6 seconds (PF1e `CONFIG.time.roundTime`); a day is 24 hours. */
export const UNIT_SECONDS = {
  round: 6,
  minute: 60,
  hour: 3_600,
  day: 86_400,
  week: 604_800,
};

/** Duration units supported by PF1e buffs, largest first. */
const BUFF_UNITS = ["hour", "minute", "round"];

/**
 * @typedef {object} AfflictionDefinition
 * @property {"poison"|"disease"|"curse"} kind
 * @property {{type: "fort"|"ref"|"will", dc: number}} save
 * @property {{formula: string, unit: string} | null} onset
 * @property {{every: number, unit: string, duration: number | null, limit: number | null} | null} frequency - `duration` is the maximum duration in frequency units (null = until cured); `limit` is the derived number of saves, floor(duration / every). No frequency = one-shot.
 * @property {{consecutive: number} | null} cure - null = only magic ends it
 * @property {{initial: string, secondary: string}} effect
 */

/**
 * @typedef {object} AfflictionState
 * @property {number} dc - Current DC, including +2 per extra poison dose
 * @property {number} doses
 * @property {number} contractedAt
 * @property {number | null} onsetEndsAt - null when there is no onset
 * @property {number | null} nextSaveAt - null for one-shot afflictions and once ended
 * @property {number | null} savesRemaining - null when the frequency is unlimited
 * @property {number} savesMade
 * @property {number} consecutive - Current streak of successful saves
 * @property {number} failures - Failed saves so far, counting the failed save to contract it
 * @property {null | "cured" | "expired"} ended
 */

/**
 * @typedef {{type: "effect", which: "initial"|"secondary"}
 *   | {type: "cured"}
 *   | {type: "expired"}
 *   | {type: "dose", doses: number, dc: number}} AfflictionEvent
 */

/**
 * Fill in defaults and coerce types for a definition coming from item flags or user input.
 *
 * @param {object} [raw]
 * @returns {AfflictionDefinition}
 */
export function normalizeDefinition(raw = {}) {
  const kind = KINDS.includes(raw.kind) ? raw.kind : "poison";
  const saveType = SAVE_TYPES.includes(raw.save?.type) ? raw.save.type : "fort";

  let onset = null;
  if (raw.onset?.formula && String(raw.onset.formula).trim() && UNIT_SECONDS[raw.onset.unit]) {
    onset = { formula: String(raw.onset.formula).trim(), unit: raw.onset.unit };
  }

  let frequency = null;
  if (raw.frequency && UNIT_SECONDS[raw.frequency.unit]) {
    const every = positiveInt(raw.frequency.every) ?? 1;
    // `duration` is in frequency units; older data stored the number of saves as `limit`
    const duration =
      raw.frequency.duration !== undefined
        ? positiveInt(raw.frequency.duration)
        : positiveInt(raw.frequency.limit) === null
          ? null
          : positiveInt(raw.frequency.limit) * every;
    frequency = {
      every,
      unit: raw.frequency.unit,
      duration,
      limit: duration === null ? null : Math.max(1, Math.floor(duration / every)),
    };
  }

  const consecutive = positiveInt(raw.cure?.consecutive);

  return {
    kind,
    save: { type: saveType, dc: Math.max(0, Math.trunc(Number(raw.save?.dc) || 0)) },
    onset,
    frequency,
    cure: consecutive ? { consecutive } : null,
    effect: {
      initial: raw.effect?.initial ?? "",
      secondary: raw.effect?.secondary ?? "",
    },
  };
}

/**
 * Poisons stack doses; diseases and curses don't.
 *
 * @param {AfflictionDefinition} def
 */
export function canStack(def) {
  return def.kind === "poison";
}

/**
 * Seconds between periodic saves.
 *
 * @param {AfflictionDefinition} def
 * @returns {number | null} null for one-shot afflictions
 */
export function intervalSeconds(def) {
  if (!def.frequency) return null;
  return def.frequency.every * UNIT_SECONDS[def.frequency.unit];
}

/**
 * Start tracking an affliction on a creature that just failed its initial save.
 *
 * @param {AfflictionDefinition} def
 * @param {object} options
 * @param {number} options.now - Current world time
 * @param {number} [options.onsetSeconds=0] - Rolled onset delay, in seconds
 * @returns {{state: AfflictionState, events: AfflictionEvent[]}}
 */
export function createState(def, { now, onsetSeconds = 0 }) {
  const hasOnset = onsetSeconds > 0;
  const interval = intervalSeconds(def);

  /** @type {AfflictionState} */
  const state = {
    dc: def.save.dc,
    doses: 1,
    contractedAt: now,
    onsetEndsAt: hasOnset ? now + onsetSeconds : null,
    nextSaveAt: null,
    savesRemaining: def.frequency?.limit ?? null,
    savesMade: 0,
    consecutive: 0,
    failures: 0,
    ended: null,
  };

  // With an onset nothing happens until it ends
  if (hasOnset) {
    if (interval) state.nextSaveAt = state.onsetEndsAt;
    return { state, events: [] };
  }

  // No onset: the failed initial save applies the initial effect right away
  state.failures = 1;
  const events = [{ type: "effect", which: "initial" }];
  if (interval) {
    state.nextSaveAt = now + interval;
  }
  else {
    state.ended = "expired";
    events.push({ type: "expired" });
  }
  return { state, events };
}

/**
 * Handle the passage of time that doesn't involve a save: a one-shot affliction's onset ending.
 *
 * @param {AfflictionDefinition} def
 * @param {AfflictionState} state
 * @param {number} now
 * @returns {{state: AfflictionState, events: AfflictionEvent[]}}
 */
export function advanceTime(def, state, now) {
  if (state.ended || def.frequency || state.onsetEndsAt === null || now < state.onsetEndsAt) {
    return { state, events: [] };
  }
  return {
    state: { ...state, failures: state.failures + 1, ended: "expired" },
    events: [{ type: "effect", which: "initial" }, { type: "expired" }],
  };
}

/**
 * Number of periodic saves due at the given time.
 *
 * @param {AfflictionDefinition} def
 * @param {AfflictionState} state
 * @param {number} now
 * @returns {number}
 */
export function savesDue(def, state, now) {
  const interval = intervalSeconds(def);
  if (state.ended || !interval || state.nextSaveAt === null || now < state.nextSaveAt) return 0;
  const due = Math.floor((now - state.nextSaveAt) / interval) + 1;
  return state.savesRemaining === null ? due : Math.min(due, state.savesRemaining);
}

/**
 * Whether a saving throw succeeded. Natural 20 always succeeds and natural 1 always fails.
 *
 * @param {object} roll
 * @param {number} roll.total
 * @param {number} roll.dc
 * @param {number} [roll.natural] - The d20 result
 */
export function isSaveSuccess({ total, dc, natural }) {
  if (natural === 20) return true;
  if (natural === 1) return false;
  return total >= dc;
}

/**
 * Apply the result of the next due periodic save.
 *
 * @param {AfflictionDefinition} def
 * @param {AfflictionState} state
 * @param {boolean} success
 * @returns {{state: AfflictionState, events: AfflictionEvent[]}}
 */
export function resolveSave(def, state, success) {
  const interval = intervalSeconds(def);
  if (state.ended || !interval) return { state, events: [] };

  const next = {
    ...state,
    savesMade: state.savesMade + 1,
    savesRemaining: state.savesRemaining === null ? null : state.savesRemaining - 1,
    nextSaveAt: state.nextSaveAt + interval,
  };
  const events = [];

  if (success) {
    next.consecutive = state.consecutive + 1;
    if (def.cure && next.consecutive >= def.cure.consecutive) {
      next.ended = "cured";
      events.push({ type: "cured" });
    }
  }
  else {
    const which = state.failures > 0 && def.effect.secondary ? "secondary" : "initial";
    next.consecutive = 0;
    next.failures = state.failures + 1;
    events.push({ type: "effect", which });
  }

  if (!next.ended && next.savesRemaining === 0) {
    next.ended = "expired";
    events.push({ type: "expired" });
  }

  if (next.ended) next.nextSaveAt = null;
  return { state: next, events };
}

/**
 * Add a dose of the same poison after the creature failed its save against it.
 * DC +2, and limited poisons last half their frequency limit longer (rounded down).
 *
 * @param {AfflictionDefinition} def
 * @param {AfflictionState} state
 * @returns {{stacked: boolean, state: AfflictionState, events: AfflictionEvent[]}}
 */
export function addDose(def, state) {
  if (!canStack(def) || state.ended) return { stacked: false, state, events: [] };

  const next = { ...state, doses: state.doses + 1, dc: state.dc + 2 };
  if (next.savesRemaining !== null && def.frequency?.limit) {
    next.savesRemaining += Math.floor(def.frequency.limit / 2);
  }
  return { stacked: true, state: next, events: [{ type: "dose", doses: next.doses, dc: next.dc }] };
}

/**
 * World time at which the affliction runs its course on its own.
 *
 * @param {AfflictionDefinition} def
 * @param {AfflictionState} state
 * @returns {number | null} null if it lasts until cured, or has already ended
 */
export function expiresAt(def, state) {
  if (state.ended) return null;
  const interval = intervalSeconds(def);
  if (!interval) return state.onsetEndsAt ?? state.contractedAt;
  if (state.savesRemaining === null) return null;
  return state.nextSaveAt + (state.savesRemaining - 1) * interval;
}

/**
 * Express seconds as a PF1e buff duration, using the largest unit that divides evenly.
 * Falls back to rounds, rounded up, so the buff never ends before the affliction does.
 *
 * @param {number} seconds
 * @returns {{value: number, units: "hour"|"minute"|"round"}}
 */
export function toBuffDuration(seconds) {
  for (const units of BUFF_UNITS) {
    const size = UNIT_SECONDS[units];
    if (seconds >= size && seconds % size === 0) return { value: seconds / size, units };
  }
  return { value: Math.max(1, Math.ceil(seconds / UNIT_SECONDS.round)), units: "round" };
}

/**
 * Summary of where the affliction stands, for chat cards and the item sheet.
 *
 * @param {AfflictionDefinition} def
 * @param {AfflictionState} state
 * @param {number} now
 */
export function describeStage(def, state, now) {
  let phase = "active";
  if (state.ended) phase = state.ended;
  else if (state.onsetEndsAt !== null && now < state.onsetEndsAt) phase = "onset";

  return {
    phase,
    onsetRemaining: phase === "onset" ? state.onsetEndsAt - now : 0,
    saveType: def.save.type,
    dc: state.dc,
    doses: state.doses,
    saveNumber: state.savesMade + 1,
    totalSaves: state.savesRemaining === null ? null : state.savesMade + state.savesRemaining,
    consecutive: state.consecutive,
    consecutiveNeeded: def.cure?.consecutive ?? null,
    nextSaveAt: state.nextSaveAt,
  };
}

function positiveInt(value) {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > 0 ? n : null;
}
