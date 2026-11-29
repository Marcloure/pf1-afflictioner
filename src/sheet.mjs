/**
 * "Affliction" section on the buff item sheet.
 *
 * The PF1e buff sheet has no extension point for extra sections, so the section is injected into the Details tab on
 * every render, as a collapsible section like the ones other modules add there. Inputs are named `flags.pf1-afflictioner.*`, which the sheet's submit-on-change saves along with the
 * rest of the form.
 *
 * Targets Foundry v13 with PF1e 11.x, where item sheets are ApplicationV1 (`ItemSheetPF`) and the render hook passes
 * a jQuery object. The ApplicationV2 buff sheet of later PF1e versions (`BuffSheetPF`, plain HTMLElement) is handled
 * too, so the same code keeps working after an upgrade.
 */

import { MODULE_ID, TEMPLATES } from "./const.mjs";
import { KINDS, SAVE_TYPES, UNIT_SECONDS } from "./logic.mjs";
import { getDefinitionSource } from "./data.mjs";

const CSS_CLASS = `${MODULE_ID}-config`;

/** Localization keys for time units: the PF1e key when the installed system has it, else the module's own */
const UNIT_LABELS = {
  round: ["PF1.Time.Period.round.Label", "PF1Afflictioner.Unit.round"],
  minute: ["PF1.Time.Period.minute.Label", "PF1Afflictioner.Unit.minute"],
  hour: ["PF1.Time.Period.hour.Label", "PF1Afflictioner.Unit.hour"],
  day: ["PF1.Time.Period.day.Label", "PF1Afflictioner.Unit.day"],
  week: ["PF1.Time.Period.week.Label", "PF1Afflictioner.Unit.week"],
};

export function registerSheetHooks() {
  // PF1e 11.x: ApplicationV1 item sheet shared by all item types
  Hooks.on("renderItemSheetPF", onRenderBuffSheet);
  // Later PF1e versions: dedicated ApplicationV2 buff sheet
  Hooks.on("renderBuffSheetPF", onRenderBuffSheet);
}

/** Open/closed state of the section per item, kept for the session so re-renders don't reset it */
const expandedState = new Map();

/**
 * @param {Application | foundry.applications.api.ApplicationV2} app - The item sheet
 * @param {JQuery | HTMLElement} html - The sheet's form (jQuery for ApplicationV1)
 */
async function onRenderBuffSheet(app, html) {
  const item = app.document ?? app.object;
  if (item?.type !== "buff") return;

  const element = html instanceof HTMLElement ? html : html?.[0];
  const details = element?.querySelector('.tab[data-tab="details"]');
  if (!details) return;

  const content = await foundry.applications.handlebars.renderTemplate(TEMPLATES.config, prepareContext(app, item));

  // Replace any earlier copy, so overlapping renders never leave duplicates or stale values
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

/**
 * Where the section goes: above any section another module added before "Advanced", else right before
 * "Advanced", else at the end. Module sections are divs that start with a form header; the system's own
 * headers sit directly in the tab, so they never match.
 */
function findAnchor(details) {
  const children = [...details.children];
  const advancedLabel = game.i18n.localize("PF1.Advanced").trim().toLowerCase();
  const isHeader = (el) => el.matches("h3.form-header");
  const advanced =
    children.find((el) => isHeader(el) && el.textContent.trim().toLowerCase() === advancedLabel) ??
    children.findLast(isHeader) ??
    null;
  const end = advanced ? children.indexOf(advanced) : children.length;
  const moduleSection = children
    .slice(0, end)
    .find((el) => el.tagName === "DIV" && !el.classList.contains("form-group") && el.firstElementChild?.matches("h3.form-header"));
  return moduleSection ?? advanced;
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

/**
 * Saving throw label key. PF1e 11.x stores plain strings in `pf1.config.savingThrows`; later versions store
 * objects with a `label`.
 */
function saveLabel(save) {
  const entry = pf1.config.savingThrows[save];
  return typeof entry === "string" ? entry : (entry?.label ?? save);
}

function localize(key) {
  return game.i18n.localize(key);
}

/** Localize the first key that exists */
function localizeFirst(keys) {
  const key = keys.find((k) => game.i18n.has(k)) ?? keys[keys.length - 1];
  return game.i18n.localize(key);
}
