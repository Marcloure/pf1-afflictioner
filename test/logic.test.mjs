import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  normalizeDefinition,
  createState,
  advanceTime,
  advanceReminders,
  savesDue,
  resolveSave,
  addDose,
  expiresAt,
  isSaveSuccess,
  toBuffDuration,
  toDisplayDuration,
  describeStage,
  UNIT_SECONDS,
} from "../src/logic.mjs";

const ROUND = UNIT_SECONDS.round;
const MINUTE = UNIT_SECONDS.minute;
const DAY = UNIT_SECONDS.day;

// Core Rulebook stat lines
const wyvern = normalizeDefinition({
  kind: "poison",
  save: { type: "fort", dc: 17 },
  frequency: { unit: "round", limit: 6 },
  cure: { consecutive: 2 },
  effect: { initial: "1d4 Con damage" },
});
const arsenic = normalizeDefinition({
  kind: "poison",
  save: { type: "fort", dc: 13 },
  onset: { formula: "10", unit: "minute" },
  frequency: { unit: "minute", limit: 4 },
  cure: { consecutive: 1 },
  effect: { initial: "1d2 Con damage" },
});
const blueWhinnis = normalizeDefinition({
  kind: "poison",
  save: { type: "fort", dc: 14 },
  frequency: { unit: "round", limit: 2 },
  cure: { consecutive: 1 },
  effect: { initial: "1 Con damage", secondary: "unconscious 1d3 hours" },
});
const oilOfRestfulness = normalizeDefinition({
  kind: "poison",
  save: { type: "fort", dc: 15 },
  onset: { formula: "1", unit: "minute" },
  cure: { consecutive: 1 },
  effect: { initial: "unconscious 1d3 hours" },
});
const filthFever = normalizeDefinition({
  kind: "disease",
  save: { type: "fort", dc: 12 },
  onset: { formula: "1d3", unit: "day" },
  frequency: { unit: "day" },
  cure: { consecutive: 2 },
  effect: { initial: "1d3 Dex damage and 1d3 Con damage" },
});
const witchCurse = normalizeDefinition({
  kind: "curse",
  save: { type: "will", dc: 18 },
  frequency: { unit: "day" },
  effect: { initial: "1d4 Wis damage" },
});

/** Run a sequence of save results through resolveSave, collecting events. */
function runSaves(def, state, results) {
  const events = [];
  for (const success of results) {
    const out = resolveSave(def, state, success);
    state = out.state;
    events.push(...out.events);
  }
  return { state, events };
}

describe("normalizeDefinition", () => {
  it("fills defaults", () => {
    const def = normalizeDefinition({});
    assert.equal(def.kind, "poison");
    assert.deepEqual(def.save, { type: "fort", dc: 0 });
    assert.equal(def.onset, null);
    assert.equal(def.frequency, null);
    assert.equal(def.cure, null);
    assert.deepEqual(def.effect, { initial: "", secondary: "" });
  });

  it("coerces strings from form input", () => {
    const def = normalizeDefinition({
      kind: "curse",
      save: { type: "will", dc: "18" },
      onset: { formula: " 1d3 ", unit: "day" },
      frequency: { every: "2", unit: "hour", limit: "" },
      cure: { consecutive: "3" },
    });
    assert.equal(def.save.dc, 18);
    assert.deepEqual(def.onset, { formula: "1d3", unit: "day" });
    assert.deepEqual(def.frequency, { every: 2, unit: "hour", duration: null, limit: null });
    assert.deepEqual(def.cure, { consecutive: 3 });
  });

  it("drops invalid values", () => {
    const def = normalizeDefinition({
      kind: "madness",
      save: { type: "cha" },
      onset: { formula: "", unit: "day" },
      frequency: { unit: "fortnight" },
      cure: { consecutive: 0 },
    });
    assert.equal(def.kind, "poison");
    assert.equal(def.save.type, "fort");
    assert.equal(def.onset, null);
    assert.equal(def.frequency, null);
    assert.equal(def.cure, null);
  });
});

describe("isSaveSuccess", () => {
  it("compares total to DC", () => {
    assert.equal(isSaveSuccess({ total: 17, dc: 17, natural: 10 }), true);
    assert.equal(isSaveSuccess({ total: 16, dc: 17, natural: 10 }), false);
  });

  it("natural 20 always succeeds, natural 1 always fails", () => {
    assert.equal(isSaveSuccess({ total: 21, dc: 30, natural: 20 }), true);
    assert.equal(isSaveSuccess({ total: 25, dc: 10, natural: 1 }), false);
  });
});

describe("contracting", () => {
  it("no onset: initial effect right away, first save one interval later", () => {
    const { state, events } = createState(wyvern, { now: 1000 });
    assert.deepEqual(events, [{ type: "effect", which: "initial" }]);
    assert.equal(state.failures, 1);
    assert.equal(state.dc, 17);
    assert.equal(state.nextSaveAt, 1000 + ROUND);
    assert.equal(state.savesRemaining, 6);
    assert.equal(state.ended, null);
  });

  it("with onset: nothing happens until onset ends, then the first save is due", () => {
    const { state, events } = createState(arsenic, { now: 0, onsetSeconds: 10 * MINUTE });
    assert.deepEqual(events, []);
    assert.equal(state.failures, 0);
    assert.equal(state.nextSaveAt, 10 * MINUTE);
    assert.equal(savesDue(arsenic, state, 10 * MINUTE - 1), 0);
    assert.equal(savesDue(arsenic, state, 10 * MINUTE), 1);
  });

  it("a zero onset roll counts as no onset", () => {
    const { state, events } = createState(arsenic, { now: 0, onsetSeconds: 0 });
    assert.equal(events.length, 1);
    assert.equal(state.onsetEndsAt, null);
    assert.equal(state.nextSaveAt, MINUTE);
  });
});

describe("periodic saves", () => {
  it("first failure after onset shows the initial effect", () => {
    let { state } = createState(filthFever, { now: 0, onsetSeconds: 2 * DAY });
    const out = resolveSave(filthFever, state, false);
    assert.deepEqual(out.events, [{ type: "effect", which: "initial" }]);
    assert.equal(out.state.nextSaveAt, 3 * DAY);
  });

  it("later failures show the secondary effect when there is one", () => {
    const { state } = createState(blueWhinnis, { now: 0 });
    const out = resolveSave(blueWhinnis, state, false);
    assert.deepEqual(out.events[0], { type: "effect", which: "secondary" });
  });

  it("later failures repeat the initial effect when there is no secondary", () => {
    const { state } = createState(wyvern, { now: 0 });
    const out = resolveSave(wyvern, state, false);
    assert.deepEqual(out.events[0], { type: "effect", which: "initial" });
  });

  it("cures after the required consecutive successes", () => {
    const { state } = createState(wyvern, { now: 0 });
    const out = runSaves(wyvern, state, [true, true]);
    assert.equal(out.state.ended, "cured");
    assert.equal(out.state.nextSaveAt, null);
    assert.deepEqual(out.events, [{ type: "cured" }]);
  });

  it("a failure resets the consecutive streak", () => {
    const { state } = createState(wyvern, { now: 0 });
    const out = runSaves(wyvern, state, [true, false, true]);
    assert.equal(out.state.consecutive, 1);
    assert.equal(out.state.ended, null);
    assert.equal(runSaves(wyvern, out.state, [true]).state.ended, "cured");
  });

  it("limited frequency runs its course after the last save", () => {
    const { state } = createState(wyvern, { now: 0 });
    const out = runSaves(wyvern, state, [false, true, false, true, false, false]);
    assert.equal(out.state.savesRemaining, 0);
    assert.equal(out.state.ended, "expired");
    assert.deepEqual(out.events.at(-1), { type: "expired" });
  });

  it("cure on the last save counts as cured, not expired", () => {
    const { state } = createState(wyvern, { now: 0 });
    const out = runSaves(wyvern, state, [false, false, false, false, true, true]);
    assert.equal(out.state.ended, "cured");
    assert.ok(!out.events.some((e) => e.type === "expired"));
  });

  it("unlimited affliction without a cure never ends on its own", () => {
    const { state } = createState(witchCurse, { now: 0 });
    const out = runSaves(witchCurse, state, Array(20).fill(true));
    assert.equal(out.state.ended, null);
    assert.equal(out.state.savesRemaining, null);
    assert.equal(expiresAt(witchCurse, out.state), null);
  });

  it("ignores saves once ended", () => {
    const { state } = createState(wyvern, { now: 0 });
    const cured = runSaves(wyvern, state, [true, true]).state;
    const out = resolveSave(wyvern, cured, false);
    assert.equal(out.state, cured);
    assert.deepEqual(out.events, []);
  });
});

describe("savesDue (time skips)", () => {
  it("counts every interval that has passed", () => {
    const { state } = createState(witchCurse, { now: 0 });
    assert.equal(savesDue(witchCurse, state, DAY - 1), 0);
    assert.equal(savesDue(witchCurse, state, DAY), 1);
    assert.equal(savesDue(witchCurse, state, 5 * DAY + 100), 5);
  });

  it("is capped by the remaining saves", () => {
    const { state } = createState(arsenic, { now: 0, onsetSeconds: 10 * MINUTE });
    // 8 hours later: 4 saves, not 470
    assert.equal(savesDue(arsenic, state, 8 * UNIT_SECONDS.hour), 4);
  });

  it("is zero for one-shot and ended afflictions", () => {
    const oneShot = createState(oilOfRestfulness, { now: 0, onsetSeconds: MINUTE }).state;
    assert.equal(savesDue(oilOfRestfulness, oneShot, DAY), 0);
    const cured = runSaves(wyvern, createState(wyvern, { now: 0 }).state, [true, true]).state;
    assert.equal(savesDue(wyvern, cured, DAY), 0);
  });

  it("rolling all due saves in order keeps the cadence", () => {
    let { state } = createState(witchCurse, { now: 0 });
    const due = savesDue(witchCurse, state, 3 * DAY);
    state = runSaves(witchCurse, state, Array(due).fill(true)).state;
    assert.equal(state.nextSaveAt, 4 * DAY);
    assert.equal(savesDue(witchCurse, state, 3 * DAY), 0);
  });
});

describe("one-shot afflictions", () => {
  it("without onset: effect immediately, then ends", () => {
    const def = normalizeDefinition({ ...oilOfRestfulness, onset: null });
    const { state, events } = createState(def, { now: 0 });
    assert.deepEqual(events, [{ type: "effect", which: "initial" }, { type: "expired" }]);
    assert.equal(state.ended, "expired");
  });

  it("with onset: effect when onset ends, no further save", () => {
    const { state } = createState(oilOfRestfulness, { now: 0, onsetSeconds: MINUTE });
    assert.deepEqual(advanceTime(oilOfRestfulness, state, MINUTE - 1).events, []);
    const out = advanceTime(oilOfRestfulness, state, MINUTE);
    assert.deepEqual(out.events, [{ type: "effect", which: "initial" }, { type: "expired" }]);
    assert.equal(out.state.ended, "expired");
  });

  it("advanceTime does nothing for periodic afflictions", () => {
    const { state } = createState(arsenic, { now: 0, onsetSeconds: 10 * MINUTE });
    assert.deepEqual(advanceTime(arsenic, state, DAY), { state, events: [] });
  });
});

describe("poison doses", () => {
  it("adds +2 DC and half the frequency limit", () => {
    const { state } = createState(wyvern, { now: 0 });
    const out = addDose(wyvern, state);
    assert.equal(out.stacked, true);
    assert.equal(out.state.doses, 2);
    assert.equal(out.state.dc, 19);
    assert.equal(out.state.savesRemaining, 9);
    assert.deepEqual(out.events, [{ type: "dose", doses: 2, dc: 19 }]);
  });

  it("matches the medium spider venom example: 3 doses = 8 rounds at DC 18", () => {
    const spider = normalizeDefinition({
      kind: "poison",
      save: { type: "fort", dc: 14 },
      frequency: { unit: "round", limit: 4 },
      cure: { consecutive: 1 },
    });
    let { state } = createState(spider, { now: 0 });
    state = addDose(spider, state).state;
    state = addDose(spider, state).state;
    assert.equal(state.dc, 18);
    assert.equal(state.savesRemaining, 8);
  });

  it("does not reset the consecutive streak or repeat the initial effect", () => {
    let { state } = createState(wyvern, { now: 0 });
    state = resolveSave(wyvern, state, true).state;
    const out = addDose(wyvern, state);
    assert.equal(out.state.consecutive, 1);
    assert.ok(!out.events.some((e) => e.type === "effect"));
  });

  it("rounds half the limit down", () => {
    const def = normalizeDefinition({ kind: "poison", frequency: { unit: "round", limit: 5 } });
    const { state } = createState(def, { now: 0 });
    assert.equal(addDose(def, state).state.savesRemaining, 7);
  });

  it("unlimited poisons only gain DC", () => {
    const kingsSleep = normalizeDefinition({
      kind: "poison",
      save: { type: "fort", dc: 19 },
      onset: { formula: "1", unit: "day" },
      frequency: { unit: "day" },
      cure: { consecutive: 2 },
    });
    const { state } = createState(kingsSleep, { now: 0, onsetSeconds: DAY });
    const out = addDose(kingsSleep, state);
    assert.equal(out.state.dc, 21);
    assert.equal(out.state.savesRemaining, null);
  });

  it("diseases and curses don't stack", () => {
    for (const def of [filthFever, witchCurse]) {
      const { state } = createState(def, { now: 0, onsetSeconds: DAY });
      const out = addDose(def, state);
      assert.equal(out.stacked, false);
      assert.equal(out.state, state);
    }
  });

  it("an ended poison doesn't stack", () => {
    const cured = runSaves(wyvern, createState(wyvern, { now: 0 }).state, [true, true]).state;
    assert.equal(addDose(wyvern, cured).stacked, false);
  });
});

describe("expiresAt and buff duration", () => {
  it("duration and frequency determine the number of saves", () => {
    const def = normalizeDefinition({ kind: "poison", frequency: { every: 2, unit: "round", duration: 7 } });
    assert.equal(def.frequency.limit, 3);
  });

  it("limited: time of the last save", () => {
    const { state } = createState(wyvern, { now: 0 });
    assert.equal(expiresAt(wyvern, state), 6 * ROUND);
    assert.equal(expiresAt(wyvern, addDose(wyvern, state).state), 9 * ROUND);
  });

  it("limited with onset: onset plus the saves", () => {
    const { state } = createState(arsenic, { now: 0, onsetSeconds: 10 * MINUTE });
    // saves at 10, 11, 12 and 13 minutes
    assert.equal(expiresAt(arsenic, state), 13 * MINUTE);
  });

  it("one-shot: when onset ends", () => {
    const { state } = createState(oilOfRestfulness, { now: 50, onsetSeconds: MINUTE });
    assert.equal(expiresAt(oilOfRestfulness, state), 50 + MINUTE);
  });

  it("converts seconds to the largest even buff unit", () => {
    assert.deepEqual(toBuffDuration(6 * ROUND), { value: 6, units: "round" });
    assert.deepEqual(toBuffDuration(13 * MINUTE), { value: 13, units: "minute" });
    assert.deepEqual(toBuffDuration(3 * DAY), { value: 72, units: "hour" });
    assert.deepEqual(toBuffDuration(10), { value: 2, units: "round" });
  });
});

describe("describeStage", () => {
  it("reports onset with time remaining", () => {
    const { state } = createState(filthFever, { now: 0, onsetSeconds: 2 * DAY });
    const stage = describeStage(filthFever, state, DAY);
    assert.equal(stage.phase, "onset");
    assert.equal(stage.onsetRemaining, DAY);
  });

  it("reports save progress", () => {
    let { state } = createState(wyvern, { now: 0 });
    state = addDose(wyvern, state).state;
    state = resolveSave(wyvern, state, true).state;
    const stage = describeStage(wyvern, state, ROUND);
    assert.equal(stage.phase, "active");
    assert.equal(stage.dc, 19);
    assert.equal(stage.doses, 2);
    assert.equal(stage.saveNumber, 2);
    assert.equal(stage.totalSaves, 9);
    assert.equal(stage.consecutive, 1);
    assert.equal(stage.consecutiveNeeded, 2);
  });

  it("reports how it ended", () => {
    const cured = runSaves(wyvern, createState(wyvern, { now: 0 }).state, [true, true]).state;
    assert.equal(describeStage(wyvern, cured, 0).phase, "cured");
  });
});

describe("advanceReminders", () => {
  it("does nothing before a save is due", () => {
    const { state } = createState(wyvern, { now: 0 });
    assert.deepEqual(advanceReminders(wyvern, state, ROUND - 1).events, []);
  });

  it("reports each due save once", () => {
    let { state } = createState(wyvern, { now: 0 });
    let out = advanceReminders(wyvern, state, ROUND);
    assert.deepEqual(out.events, [{ type: "save", first: 1, count: 1 }]);
    state = out.state;
    assert.deepEqual(advanceReminders(wyvern, state, ROUND).events, []);
    out = advanceReminders(wyvern, state, 3 * ROUND);
    assert.deepEqual(out.events, [{ type: "save", first: 2, count: 2 }]);
    assert.equal(out.state.nextSaveAt, 4 * ROUND);
  });

  it("expires after the last save", () => {
    const { state } = createState(wyvern, { now: 0 });
    const out = advanceReminders(wyvern, state, 100 * ROUND);
    assert.deepEqual(out.events, [{ type: "save", first: 1, count: 6 }, { type: "expired" }]);
    assert.equal(out.state.ended, "expired");
    assert.deepEqual(advanceReminders(wyvern, out.state, 200 * ROUND).events, []);
  });

  it("starts saves when the onset ends", () => {
    const { state } = createState(filthFever, { now: 0, onsetSeconds: 2 * DAY });
    assert.deepEqual(advanceReminders(filthFever, state, DAY).events, []);
    assert.deepEqual(advanceReminders(filthFever, state, 2 * DAY).events, [{ type: "save", first: 1, count: 1 }]);
  });

  it("applies a one-shot effect when the onset ends", () => {
    const { state } = createState(oilOfRestfulness, { now: 0, onsetSeconds: MINUTE });
    const out = advanceReminders(oilOfRestfulness, state, MINUTE);
    assert.deepEqual(out.events, [{ type: "effect", which: "initial" }, { type: "expired" }]);
  });
});

describe("toDisplayDuration", () => {
  it("uses the largest even unit", () => {
    assert.deepEqual(toDisplayDuration(2 * DAY), { value: 2, unit: "day" });
    assert.deepEqual(toDisplayDuration(90 * MINUTE), { value: 90, unit: "minute" });
    assert.deepEqual(toDisplayDuration(10), { value: 2, unit: "round" });
  });
});
