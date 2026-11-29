/**
 * Affliction stat-block parsing.
 *
 * Pure functions: turns stat-block text ("Type injury; Save Fortitude DC 17; Frequency 1/round for 6 rounds; …")
 * into a raw affliction definition, and rewrites effect text with PF1e enrichers so the GM can apply
 * consequences with a click. Anything that can't be parsed is reported in `warnings` for review.
 */

import { UNIT_SECONDS } from "./logic.mjs";

const UNIT_ALIASES = {
  round: "round", rounds: "round", rd: "round", rds: "round", rnd: "round", rnds: "round",
  minute: "minute", minutes: "minute", min: "minute", mins: "minute",
  hour: "hour", hours: "hour", hr: "hour", hrs: "hour",
  day: "day", days: "day",
  week: "week", weeks: "week",
};
const UNIT_RE = "(rounds?|rnds?|rds?|minutes?|mins?|hours?|hrs?|days?|weeks?)";
const NUMBER_RE = "(\\d+(?:d\\d+)?(?:\\s*[+-]\\s*\\d+)?)";
const DICE_RE = /\b\d+d\d+(?:\s*[+-]\s*\d+)?\b/;

/** Words meaning "nothing here" in a stat-block field */
const EMPTY_RE = /^(?:—|–|-|none|no|n\/a|immediate|instant|instantaneous)?\.?$/i;

const SAVES = { fortitude: "fort", fort: "fort", reflex: "ref", ref: "ref", will: "will", willpower: "will" };

const ABILITIES = {
  str: "Str", strength: "Str", dex: "Dex", dexterity: "Dex", con: "Con", constitution: "Con",
  int: "Int", intelligence: "Int", wis: "Wis", wisdom: "Wis", cha: "Cha", charisma: "Cha",
};

/** Words in effect text → PF1e condition ids */
const CONDITION_WORDS = {
  blinded: "blind", blind: "blind", blindness: "blind",
  confused: "confused", confusion: "confused",
  cowering: "cowering",
  dazed: "dazed",
  dazzled: "dazzled",
  deafened: "deaf", deaf: "deaf", deafness: "deaf",
  entangled: "entangled",
  exhausted: "exhausted", exhaustion: "exhausted",
  fatigued: "fatigued", fatigue: "fatigued",
  frightened: "frightened",
  helpless: "helpless",
  nauseated: "nauseated", nausea: "nauseated",
  panicked: "panicked",
  paralyzed: "paralyzed", paralysis: "paralyzed",
  petrified: "petrified",
  prone: "prone",
  shaken: "shaken",
  sickened: "sickened",
  asleep: "sleep",
  staggered: "staggered",
  stunned: "stunned",
  unconscious: "unconscious", unconsciousness: "unconscious",
};

/** Stat-block labels → field keys, longest first so "Initial Effect" wins over "Effect" */
const LABELS = [
  ["fortitude save", "save", "Fortitude"],
  ["reflex save", "save", "Reflex"],
  ["will save", "save", "Will"],
  ["initial effect", "initialEffect"],
  ["secondary effect", "secondaryEffect"],
  ["frequency", "frequency"],
  ["effect", "effect"],
  ["onset", "onset"],
  ["cure", "cure"],
  ["save", "save"],
  ["type", "type"],
];

/**
 * Normalize a stat-block label to a field key.
 *
 * @param {string} label - e.g. "Fortitude Save", "Initial Effect"
 * @returns {{key: string, prefix?: string} | null} prefix is prepended to the value (the save type in "Fortitude Save DC 12")
 */
export function fieldForLabel(label) {
  const l = label.trim().toLowerCase().replace(/:$/, "");
  for (const [name, key, prefix] of LABELS) {
    if (l === name) return { key, prefix };
  }
  return null;
}

/**
 * Split a plain-text stat block into fields.
 *
 * @param {string} text - e.g. "Type poison, injury; Save Fortitude DC 17; Frequency 1/round for 6 rounds; Effect 1d4 Con damage; Cure 2 consecutive saves"
 * @returns {Record<string, string>}
 */
export function splitStatBlock(text) {
  const names = LABELS.map(([name]) => name.replace(" ", "\\s+")).join("|");
  const re = new RegExp(`(?:^|[;\\n.]\\s*)(${names})\\b:?\\s*`, "gi");
  const fields = {};
  const matches = [...text.matchAll(re)];
  matches.forEach((m, i) => {
    const field = fieldForLabel(m[1].replace(/\s+/g, " "));
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const value = text.slice(m.index + m[0].length, end).trim().replace(/[;.]$/, "").trim();
    if (field && !(field.key in fields)) fields[field.key] = field.prefix ? `${field.prefix} ${value}` : value;
  });
  return fields;
}

/**
 * @param {string} text - e.g. "Fortitude DC 17"
 * @returns {{type: string, dc: number} | null}
 */
export function parseSave(text = "") {
  const type = /\b(fortitude|fort|reflex|ref|willpower|will)\b/i.exec(text)?.[1];
  const dc = /\bDC\s*(\d+)/i.exec(text)?.[1];
  if (!type || !dc) return null;
  return { type: SAVES[type.toLowerCase()], dc: Number(dc) };
}

/**
 * @param {string} text - e.g. "1d3 days", "10 minutes"
 * @returns {{formula: string, unit: string} | null | undefined} null = no onset, undefined = unparseable
 */
export function parseOnset(text = "") {
  const t = text.trim();
  if (EMPTY_RE.test(t)) return null;
  const m = new RegExp(`^${NUMBER_RE}\\s*${UNIT_RE}\\b`, "i").exec(t);
  if (!m) return undefined;
  return { formula: m[1].replace(/\s+/g, ""), unit: UNIT_ALIASES[m[2].toLowerCase()] };
}

/**
 * @param {string} text - e.g. "1/round for 6 rounds", "1/day", "1/10 minutes for 1 hour"
 * @param {object} [options]
 * @param {boolean} [options.strict=true] - Reject text with anything after the recognized part
 * @returns {{every: number, unit: string, duration: number | null} | null | undefined} null = one-shot, undefined = unparseable
 */
export function parseFrequency(text = "", { strict = true } = {}) {
  const t = text.trim();
  if (EMPTY_RE.test(t) || /^once\b/i.test(t)) return null;
  // Also accepts the typos "1 round" and "1day" for "1/round", "1/day"
  const m = new RegExp(`^1\\s*(?:/\\s*(\\d+\\s*)?|\\s*)${UNIT_RE}\\b(?:\\s+for\\s+(\\d+)\\s*${UNIT_RE}\\b)?`, "i").exec(t);
  if (!m) return undefined;

  const every = m[1] ? Number(m[1]) : 1;
  const unit = UNIT_ALIASES[m[2].toLowerCase()];
  let duration = null;
  if (m[3]) {
    const total = Number(m[3]) * UNIT_SECONDS[UNIT_ALIASES[m[4].toLowerCase()]];
    duration = Math.max(every, Math.round(total / UNIT_SECONDS[unit]));
  }
  // Anything after the recognized part, e.g. "for 1d6 rounds" or "(see text)", needs a human look
  if (strict && hasRest(t, m)) return undefined;
  return { every, unit, duration };
}

/**
 * @param {string} text - e.g. "2 consecutive saves", "1 save"
 * @param {object} [options]
 * @param {boolean} [options.strict=true] - Reject text with anything after the recognized part
 * @returns {{consecutive: number} | null | undefined} null = no cure (magic only), undefined = unparseable
 */
export function parseCure(text = "", { strict = true } = {}) {
  const t = text.trim();
  if (EMPTY_RE.test(t)) return null;
  // Not a number of saves ("Only a miracle or wish can free the victim"): only magic or special means end it
  if (!/^\d/.test(t)) return null;
  // "consec\w*" also accepts the typo "consectutive"
  const m = /^(\d+)\s+(?:consec\w*\s+)?(?:successful\s+)?(?:fortitude\s+|reflex\s+|will\s+)?sav(?:e|es|ing throws?)\b/i.exec(t);
  if (!m) return undefined;
  if (strict && hasRest(t, m)) return undefined;
  return { consecutive: Number(m[1]) };
}

/** Whether there's more than punctuation after a regex match at the start of the text */
function hasRest(text, match) {
  return !/^[.;,]?$/.test(text.slice(match[0].length).trim());
}

/**
 * Split an effect into initial and secondary parts ("initial effect X; secondary effect Y").
 *
 * @param {string} text
 * @returns {{initial: string, secondary: string}}
 */
export function splitEffect(text = "") {
  const m = /^\s*initial\s+effect\s+(.*?)\s*[;,]\s*secondary\s+effect\s+(.*)$/is.exec(text);
  if (m) return { initial: m[1].trim(), secondary: m[2].trim() };
  return { initial: text.trim(), secondary: "" };
}

/**
 * Rewrite effect text with PF1e enrichers:
 * ability damage dice → inline rolls, hit point damage → `@Damage`, conditions → `@Condition` (with duration).
 * Expects plain text (no HTML).
 *
 * @param {string} text
 * @returns {string}
 */
export function enrichEffect(text = "") {
  // Finished pieces are swapped for private-use characters so later passes can't match inside them
  const tokens = [];
  const hold = (s) => String.fromCharCode(0xe000 + tokens.push(s) - 1);
  let out = text;

  // Ability damage/drain: "1d4 Con damage", "1d2 Str", "1 Con drain" — roll dice, leave flat numbers
  const abilityNames = Object.keys(ABILITIES).join("|");
  out = out.replace(new RegExp(`${NUMBER_RE}(\\s+(?:points?\\s+of\\s+)?)(${abilityNames})\\b`, "gi"), (all, n, gap, abl) => {
    const formula = n.replace(/\s+/g, "");
    return hold(DICE_RE.test(formula) ? `[[/r ${formula}]]${gap}${abl}` : all);
  });

  // Hit point damage: "2d12 hp", "1d6 points of damage", "3d6 damage"
  out = out.replace(
    new RegExp(`${NUMBER_RE}\\s+(hp|hit\\s+points?(?:\\s+of\\s+damage)?|points?\\s+of\\s+damage|damage)\\b`, "gi"),
    (all, n, what) => hold(`@Damage[${n.replace(/\s+/g, "")}]{${n} ${what}}`),
  );

  // Conditions, optionally followed by a duration ("nauseated for 1 minute", "paralyzed 2d4 hours")
  const words = Object.keys(CONDITION_WORDS).sort((a, b) => b.length - a.length).join("|");
  out = out.replace(
    new RegExp(`\\b(${words})\\b(\\s+(?:for\\s+)?${NUMBER_RE}\\s*${UNIT_RE}\\b)?`, "gi"),
    (all, word, forPart, n, unit) => {
      const id = CONDITION_WORDS[word.toLowerCase()];
      const duration = forPart ? conditionDuration(n.replace(/\s+/g, ""), UNIT_ALIASES[unit.toLowerCase()]) : null;
      return hold(`@Condition[${id}${duration ? `;duration=${duration}` : ""}]{${all}}`);
    },
  );

  // Any remaining dice become inline rolls
  out = out.replace(new RegExp(DICE_RE.source, "g"), (d) => hold(`[[/r ${d.replace(/\s+/g, "")}]]`));

  return out.replace(/[\ue000-\uf8ff]/g, (c) => tokens[c.charCodeAt(0) - 0xe000]);
}

/**
 * Duration option for `@Condition`: "6r"/"10m"/"2h" for flat values, or a formula in rounds for dice.
 */
function conditionDuration(formula, unit) {
  const rounds = UNIT_SECONDS[unit] / UNIT_SECONDS.round;
  if (/^\d+$/.test(formula)) {
    const n = Number(formula);
    if (unit === "round") return `${n}r`;
    if (unit === "minute") return `${n}m`;
    return `${(n * UNIT_SECONDS[unit]) / UNIT_SECONDS.hour}h`;
  }
  return rounds === 1 ? formula : `(${formula})*${rounds}`;
}

/**
 * Build a raw affliction definition from stat-block fields.
 *
 * @param {Record<string, string>} fields - From {@link splitStatBlock} or labeled HTML
 * @param {object} [options]
 * @param {"poison"|"disease"|"curse"} [options.kind] - Defaults to a guess from the Type field
 * @param {boolean} [options.enrich=true] - Rewrite effect text with enrichers
 * @returns {{definition: object, warnings: string[]}}
 */
export function parseDefinition(fields, { kind, enrich = true } = {}) {
  const warnings = [];
  kind ??= guessKind(fields.type);

  const save = parseSave(fields.save);
  if (!save) warnings.push(`save: "${fields.save ?? ""}"`);

  const onset = parseOnset(fields.onset);
  if (onset === undefined) warnings.push(`onset: "${fields.onset}"`);

  const frequency = parseLenient(parseFrequency, "frequency", fields.frequency, warnings);
  const cure = parseLenient(parseCure, "cure", fields.cure, warnings);

  let effect = fields.initialEffect || fields.secondaryEffect
    ? { initial: fields.initialEffect ?? "", secondary: fields.secondaryEffect ?? "" }
    : splitEffect(fields.effect);
  if (enrich) effect = { initial: enrichEffect(effect.initial), secondary: enrichEffect(effect.secondary) };

  return {
    definition: {
      kind,
      save: save ?? { type: "fort", dc: null },
      onset: onset ?? null,
      frequency: frequency ?? null,
      cure: cure ?? null,
      effect,
    },
    warnings,
  };
}

/**
 * Parse strictly; failing that, keep what the start of the text says and flag it ("1/round for 6 rounds (see text)").
 */
function parseLenient(parse, name, text, warnings) {
  const strict = parse(text);
  if (strict !== undefined) return strict;
  const lenient = parse(text, { strict: false });
  warnings.push(lenient === undefined ? `${name}: "${text}"` : `${name}: partially parsed "${text}"`);
  return lenient;
}

function guessKind(type = "") {
  if (/\bcurse\b/i.test(type)) return "curse";
  if (/\bdisease\b/i.test(type)) return "disease";
  return "poison";
}
