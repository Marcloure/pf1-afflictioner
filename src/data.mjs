/**
 * Reading affliction data stored in item flags.
 */

import { MODULE_ID } from "./const.mjs";
import { KINDS, normalizeDefinition } from "./logic.mjs";

/**
 * Definition exactly as saved by the item sheet (blank fields stay blank).
 *
 * @param {Item} item
 * @returns {object | null}
 */
export function getDefinitionSource(item) {
  return item?.getFlag(MODULE_ID, "definition") ?? null;
}

/**
 * Whether the item is a buff configured as an affliction.
 *
 * @param {Item} item
 */
export function isAffliction(item) {
  return item?.type === "buff" && KINDS.includes(getDefinitionSource(item)?.kind);
}

/**
 * Normalized definition, ready for the rules logic.
 *
 * @param {Item} item
 * @returns {import("./logic.mjs").AfflictionDefinition | null}
 */
export function getDefinition(item) {
  return isAffliction(item) ? normalizeDefinition(getDefinitionSource(item)) : null;
}
