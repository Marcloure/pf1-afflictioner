import { MODULE_ID } from "./const.mjs";
import { KINDS, normalizeDefinition } from "./logic.mjs";

export function getDefinitionSource(item) {
  return item?.getFlag(MODULE_ID, "definition") ?? null;
}

export function isAffliction(item) {
  return item?.type === "buff" && KINDS.includes(getDefinitionSource(item)?.kind);
}

export function getDefinition(item) {
  return isAffliction(item) ? normalizeDefinition(getDefinitionSource(item)) : null;
}
