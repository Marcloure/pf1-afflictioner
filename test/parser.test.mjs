import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  fieldForLabel,
  splitStatBlock,
  parseSave,
  parseOnset,
  parseFrequency,
  parseCure,
  splitEffect,
  enrichEffect,
  parseDefinition,
} from "../src/parser.mjs";

describe("labels and stat-block text", () => {
  it("maps labels to fields", () => {
    assert.deepEqual(fieldForLabel("Fortitude Save"), { key: "save", prefix: "Fortitude" });
    assert.deepEqual(fieldForLabel("Initial Effect"), { key: "initialEffect", prefix: undefined });
    assert.equal(fieldForLabel("Price"), null);
  });

  it("splits a one-line stat block", () => {
    const fields = splitStatBlock(
      "Type poison, injury; Save Fortitude DC 17; Frequency 1/round for 6 rounds; Effect 1d4 Con damage; Cure 2 consecutive saves",
    );
    assert.deepEqual(fields, {
      type: "poison, injury",
      save: "Fortitude DC 17",
      frequency: "1/round for 6 rounds",
      effect: "1d4 Con damage",
      cure: "2 consecutive saves",
    });
  });

  it("handles the disease form \"Fortitude Save DC 12\" and line breaks", () => {
    const fields = splitStatBlock("Type injury; Fortitude Save DC 12\nOnset 1d3 days; Frequency 1/day\nEffect 1d3 Dex damage\nCure 2 consecutive saves");
    assert.equal(fields.save, "Fortitude DC 12");
    assert.equal(fields.onset, "1d3 days");
    assert.equal(fields.frequency, "1/day");
  });
});

describe("field parsers", () => {
  it("save", () => {
    assert.deepEqual(parseSave("Fortitude DC 17"), { type: "fort", dc: 17 });
    assert.deepEqual(parseSave("Will DC 14 negates"), { type: "will", dc: 14 });
    assert.equal(parseSave("see text"), null);
    assert.deepEqual(parseSave("Willpower DC 20"), { type: "will", dc: 20 });
  });

  it("onset", () => {
    assert.deepEqual(parseOnset("1d3 days"), { formula: "1d3", unit: "day" });
    assert.deepEqual(parseOnset("10 minutes"), { formula: "10", unit: "minute" });
    assert.deepEqual(parseOnset("1d4 + 1 rounds"), { formula: "1d4+1", unit: "round" });
    assert.equal(parseOnset("—"), null);
    assert.equal(parseOnset("immediate"), null);
    assert.equal(parseOnset(""), null);
    assert.equal(parseOnset("see text"), undefined);
  });

  it("frequency", () => {
    assert.deepEqual(parseFrequency("1/round for 6 rounds"), { every: 1, unit: "round", duration: 6 });
    assert.deepEqual(parseFrequency("1/rd for 6 rd"), { every: 1, unit: "round", duration: 6 });
    assert.deepEqual(parseFrequency("1/day"), { every: 1, unit: "day", duration: null });
    assert.deepEqual(parseFrequency("1/minute for 1 hour"), { every: 1, unit: "minute", duration: 60 });
    assert.deepEqual(parseFrequency("1/10 minutes for 1 hour"), { every: 10, unit: "minute", duration: 60 });
    assert.equal(parseFrequency("—"), null);
    assert.equal(parseFrequency("1/round for 1d6 rounds"), undefined);
  });

  it("frequency tolerates typos, and trailing notes when not strict", () => {
    assert.deepEqual(parseFrequency("1 round for 4 rounds"), { every: 1, unit: "round", duration: 4 });
    assert.deepEqual(parseFrequency("1day for 7 days"), { every: 1, unit: "day", duration: 7 });
    assert.equal(parseFrequency("12 hours"), undefined);
    assert.equal(parseFrequency("1/round for 6 rounds (see text)"), undefined);
    assert.deepEqual(parseFrequency("1/round for 6 rounds (see text)", { strict: false }), { every: 1, unit: "round", duration: 6 });
  });

  it("cure", () => {
    assert.deepEqual(parseCure("2 consecutive saves"), { consecutive: 2 });
    assert.deepEqual(parseCure("1 save"), { consecutive: 1 });
    assert.equal(parseCure("—"), null);
    assert.equal(parseCure("Only a miracle or wish can free the victim."), null);
    assert.equal(parseCure("2 consecutive saves, see text"), undefined);
    assert.deepEqual(parseCure("2 consectutive saves"), { consecutive: 2 });
    assert.deepEqual(parseCure("2 consecutive saves or 1 minute spent washing", { strict: false }), { consecutive: 2 });
  });

  it("splits initial and secondary effects", () => {
    assert.deepEqual(splitEffect("initial effect 1 Con damage; secondary effect unconscious for 1d3 hours"), {
      initial: "1 Con damage",
      secondary: "unconscious for 1d3 hours",
    });
    assert.deepEqual(splitEffect("1d4 Con damage"), { initial: "1d4 Con damage", secondary: "" });
  });
});

describe("enrichEffect", () => {
  it("rolls ability damage dice and leaves flat amounts", () => {
    assert.equal(enrichEffect("1d3 Dex damage and 1d3 Con damage"), "[[/r 1d3]] Dex damage and [[/r 1d3]] Con damage");
    assert.equal(enrichEffect("1 Con drain"), "1 Con drain");
    assert.equal(enrichEffect("1d2 points of Strength damage"), "[[/r 1d2]] points of Strength damage");
  });

  it("turns hit point damage into @Damage", () => {
    assert.equal(enrichEffect("2d12 hp"), "@Damage[2d12]{2d12 hp}");
    assert.equal(enrichEffect("1d6 points of damage"), "@Damage[1d6]{1d6 points of damage}");
  });

  it("turns conditions into @Condition, with durations", () => {
    assert.equal(enrichEffect("sickened"), "@Condition[sickened]{sickened}");
    assert.equal(enrichEffect("nauseated for 1 minute"), "@Condition[nauseated;duration=1m]{nauseated for 1 minute}");
    assert.equal(enrichEffect("staggered for 6 rounds"), "@Condition[staggered;duration=6r]{staggered for 6 rounds}");
    assert.equal(enrichEffect("blinded for 1 day"), "@Condition[blind;duration=24h]{blinded for 1 day}");
    assert.equal(
      enrichEffect("unconscious for 1d3 hours"),
      "@Condition[unconscious;duration=(1d3)*600]{unconscious for 1d3 hours}",
    );
    assert.equal(enrichEffect("confused for 1d4 rounds"), "@Condition[confused;duration=1d4]{confused for 1d4 rounds}");
    assert.equal(enrichEffect("paralyzed 2d4 hours"), "@Condition[paralyzed;duration=(2d4)*600]{paralyzed 2d4 hours}");
  });

  it("rolls any other dice", () => {
    assert.equal(enrichEffect("lose 1d4 spell slots"), "lose [[/r 1d4]] spell slots");
  });

  it("doesn't touch words containing condition names", () => {
    assert.equal(enrichEffect("blindsight"), "blindsight");
  });
});

describe("parseDefinition", () => {
  it("builds a definition from fields", () => {
    const { definition, warnings } = parseDefinition(
      { type: "injury", save: "Fortitude DC 12", onset: "1d3 days", frequency: "1/day", effect: "1d3 Dex damage", cure: "2 consecutive saves" },
      { kind: "disease" },
    );
    assert.deepEqual(warnings, []);
    assert.deepEqual(definition, {
      kind: "disease",
      save: { type: "fort", dc: 12 },
      onset: { formula: "1d3", unit: "day" },
      frequency: { every: 1, unit: "day", duration: null },
      cure: { consecutive: 2 },
      effect: { initial: "[[/r 1d3]] Dex damage", secondary: "" },
    });
  });

  it("guesses the kind from the type", () => {
    assert.equal(parseDefinition({ type: "curse, spell", save: "Will DC 14" }).definition.kind, "curse");
    assert.equal(parseDefinition({ type: "poison, contact", save: "Fortitude DC 13" }).definition.kind, "poison");
  });

  it("uses separate initial/secondary effect fields", () => {
    const { definition } = parseDefinition(
      { save: "Fortitude DC 14", initialEffect: "1 Con damage", secondaryEffect: "unconscious" },
      { enrich: false },
    );
    assert.deepEqual(definition.effect, { initial: "1 Con damage", secondary: "unconscious" });
  });

  it("keeps a partial parse and flags it", () => {
    const { definition, warnings } = parseDefinition({ save: "Fortitude DC 15", frequency: "1/round for 6 rounds (see text)" });
    assert.deepEqual(definition.frequency, { every: 1, unit: "round", duration: 6 });
    assert.deepEqual(warnings, ['frequency: partially parsed "1/round for 6 rounds (see text)"']);
  });

  it("reports what it couldn't parse", () => {
    const { definition, warnings } = parseDefinition({ save: "see text", frequency: "1/round for 1d6 rounds", cure: "2 or more saves" });
    assert.equal(warnings.length, 3);
    assert.deepEqual(definition.frequency, { every: 1, unit: "round", duration: null }); // flagged; the dice limit needs a human
    assert.equal(definition.cure, null);
  });
});
