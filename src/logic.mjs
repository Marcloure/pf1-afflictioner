// Pure rules logic (no Foundry globals). Times are world time in seconds.

export const KINDS = ["poison", "disease", "curse"];
export const SAVE_TYPES = ["fort", "ref", "will"];

export const UNIT_SECONDS = {
  round: 6,
  minute: 60,
  hour: 3_600,
  day: 86_400,
  week: 604_800,
};

const BUFF_UNITS = ["hour", "minute", "round"];
const DISPLAY_UNITS = ["week", "day", "hour", "minute", "round"];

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
    // The shipped compendium stores the number of saves as `limit` instead of `duration`.
    const saves = positiveInt(raw.frequency.limit);
    const duration =
      raw.frequency.duration !== undefined ? positiveInt(raw.frequency.duration) : saves && saves * every;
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

export function canStack(def) {
  return def.kind === "poison";
}

export function intervalSeconds(def) {
  if (!def.frequency) return null;
  return def.frequency.every * UNIT_SECONDS[def.frequency.unit];
}

export function createState(def, { now, onsetSeconds = 0 }) {
  const hasOnset = onsetSeconds > 0;
  const interval = intervalSeconds(def);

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

  if (hasOnset) {
    if (interval) state.nextSaveAt = state.onsetEndsAt;
    return { state, events: [] };
  }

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

// Ends the onset of a one-shot affliction.
export function advanceTime(def, state, now) {
  if (state.ended || def.frequency || state.onsetEndsAt === null || now < state.onsetEndsAt) {
    return { state, events: [] };
  }
  return {
    state: { ...state, failures: state.failures + 1, ended: "expired" },
    events: [{ type: "effect", which: "initial" }, { type: "expired" }],
  };
}

export function savesDue(def, state, now) {
  const interval = intervalSeconds(def);
  if (state.ended || !interval || state.nextSaveAt === null || now < state.nextSaveAt) return 0;
  const due = Math.floor((now - state.nextSaveAt) / interval) + 1;
  return state.savesRemaining === null ? due : Math.min(due, state.savesRemaining);
}

// Moves past every save due by `now` without resolving them, for reminders.
export function advanceReminders(def, state, now) {
  if (!def.frequency) return advanceTime(def, state, now);

  const due = savesDue(def, state, now);
  if (!due) return { state, events: [] };

  const next = {
    ...state,
    savesMade: state.savesMade + due,
    savesRemaining: state.savesRemaining === null ? null : state.savesRemaining - due,
    nextSaveAt: state.nextSaveAt + due * intervalSeconds(def),
  };
  const events = [{ type: "save", first: state.savesMade + 1, count: due }];
  if (next.savesRemaining === 0) {
    next.ended = "expired";
    next.nextSaveAt = null;
    events.push({ type: "expired" });
  }
  return { state: next, events };
}

export function isSaveSuccess({ total, dc, natural }) {
  if (natural === 20) return true;
  if (natural === 1) return false;
  return total >= dc;
}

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

// Extra dose of the same poison: DC +2 and half the save limit again.
export function addDose(def, state) {
  if (!canStack(def) || state.ended) return { stacked: false, state, events: [] };

  const next = { ...state, doses: state.doses + 1, dc: state.dc + 2 };
  if (next.savesRemaining !== null && def.frequency?.limit) {
    next.savesRemaining += Math.floor(def.frequency.limit / 2);
  }
  return { stacked: true, state: next, events: [{ type: "dose", doses: next.doses, dc: next.dc }] };
}

export function expiresAt(def, state) {
  if (state.ended) return null;
  const interval = intervalSeconds(def);
  if (!interval) return state.onsetEndsAt ?? state.contractedAt;
  if (state.savesRemaining === null) return null;
  return state.nextSaveAt + (state.savesRemaining - 1) * interval;
}

// Rounds up so the buff never ends before the affliction.
export function toBuffDuration(seconds) {
  for (const units of BUFF_UNITS) {
    const size = UNIT_SECONDS[units];
    if (seconds >= size && seconds % size === 0) return { value: seconds / size, units };
  }
  return { value: Math.max(1, Math.ceil(seconds / UNIT_SECONDS.round)), units: "round" };
}

export function toDisplayDuration(seconds) {
  for (const unit of DISPLAY_UNITS) {
    const size = UNIT_SECONDS[unit];
    if (seconds >= size && seconds % size === 0) return { value: seconds / size, unit };
  }
  return { value: Math.max(1, Math.ceil(seconds / UNIT_SECONDS.round)), unit: "round" };
}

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
