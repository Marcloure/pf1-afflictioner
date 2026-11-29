// Injects the "Affliction" section into the buff sheet's Details tab on every render.
// Inputs are named `flags.pf1-afflictioner.*`, so the sheet's own submit saves them.

import { MODULE_ID, TEMPLATES } from "./const.mjs";
import { KINDS, SAVE_TYPES, UNIT_SECONDS } from "./logic.mjs";
import { getDefinitionSource } from "./data.mjs";

const CSS_CLASS = `${MODULE_ID}-config`;

const UNIT_LABELS = {
  round: ["PF1.Time.Period.round.Label", "PF1Afflictioner.Unit.round"],
  minute: ["PF1.Time.Period.minute.Label", "PF1Afflictioner.Unit.minute"],
  hour: ["PF1.Time.Period.hour.Label", "PF1Afflictioner.Unit.hour"],
  day: ["PF1.Time.Period.day.Label", "PF1Afflictioner.Unit.day"],
  week: ["PF1.Time.Period.week.Label", "PF1Afflictioner.Unit.week"],
};

export function registerSheetHooks() {
  Hooks.on("renderItemSheetPF", onRenderBuffSheet);
}

const expandedState = new Map();

async function onRenderBuffSheet(app, html) {
  const item = app.document ?? app.object;
  if (item?.type !== "buff") return;

  const element = html?.[0];
  const details = element?.querySelector('.tab[data-tab="details"]');
  if (!details) return;

  const content = await foundry.applications.handlebars.renderTemplate(TEMPLATES.config, prepareContext(app, item));

  details.querySelector(`:scope > .${CSS_CLASS}`)?.remove();

  const template = document.createElement("template");
  template.innerHTML = content.trim();
  const section = template.content.firstElementChild;
  details.insertBefore(section, findAnchor(details));

  section.querySelector("[data-pfa-toggle]")?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const expanded = section.classList.contains("collapsed");
    expandedState.set(item.uuid, expanded);
    setExpanded(section, expanded);
  });
}

function setExpanded(section, expanded) {
  section.classList.toggle("collapsed", !expanded);
  const toggle = section.querySelector("[data-pfa-toggle]");
  toggle?.setAttribute("aria-expanded", String(expanded));
  const icon = toggle?.querySelector("i");
  icon?.classList.toggle("fa-chevron-down", expanded);
  icon?.classList.toggle("fa-chevron-right", !expanded);
}

function findAnchor(details) {
  const advancedLabel = game.i18n.localize("PF1.Advanced").trim().toLowerCase();
  return (
    [...details.querySelectorAll(":scope > h3.form-header")].find(
      (el) => el.textContent.trim().toLowerCase() === advancedLabel,
    ) ?? null
  );
}

function prepareContext(app, item) {
  const def = getDefinitionSource(item) ?? {};

  const kinds = Object.fromEntries(KINDS.map((k) => [k, localize(`PF1Afflictioner.Kind.${k}`)]));
  const saves = Object.fromEntries(SAVE_TYPES.map((s) => [s, localize(saveLabel(s))]));
  const units = Object.fromEntries(Object.keys(UNIT_SECONDS).map((u) => [u, localizeFirst(UNIT_LABELS[u])]));

  return {
    appId: app.id,
    cssClass: CSS_CLASS,
    path: `flags.${MODULE_ID}.definition`,
    def,
    isAffliction: KINDS.includes(def.kind),
    expanded: expandedState.get(item.uuid) ?? KINDS.includes(def.kind),
    hasFrequency: !!def.frequency?.unit,
    disabled: !app.isEditable,
    unitLabel: def.frequency?.unit ? units[def.frequency.unit] : "",
    choices: { kinds, saves, units },
    labels: { dc: localizeFirst(["PF1.DC.Abbr", "PF1.DC"]) },
  };
}

function saveLabel(save) {
  return pf1.config.savingThrows[save] ?? save;
}

function localize(key) {
  return game.i18n.localize(key);
}

function localizeFirst(keys) {
  const key = keys.find((k) => game.i18n.has(k)) ?? keys[keys.length - 1];
  return game.i18n.localize(key);
}
