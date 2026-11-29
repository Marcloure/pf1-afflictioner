// Tracks active afflictions against world time and posts a chat card when something is due.
// Runs on the active GM only; per-item progress is stored in the `state` flag.

import { MODULE_ID, TEMPLATES } from "./const.mjs";
import { UNIT_SECONDS, createState, advanceReminders, intervalSeconds, toDisplayDuration } from "./logic.mjs";
import { getDefinition } from "./data.mjs";

let queue = Promise.resolve();

export function registerTrackerHooks() {
  Hooks.once("ready", () => enqueue(() => checkAll(game.time.worldTime)));
  Hooks.on("updateWorldTime", (worldTime) => enqueue(() => checkAll(worldTime)));
  Hooks.on("createItem", (item) => enqueue(() => onItemChange(item)));
  Hooks.on("updateItem", (item, changes) => {
    if (foundry.utils.hasProperty(changes, "system.active")) enqueue(() => onItemChange(item));
  });
}

function isResponsibleGM() {
  return game.users.activeGM?.isSelf ?? false;
}

function enqueue(task) {
  if (!isResponsibleGM()) return;
  queue = queue.then(task).catch((err) => console.error(`${MODULE_ID} |`, err));
}

function isTracked(item) {
  return !!item.actor && !!item.system?.active && !!getDefinition(item);
}

async function onItemChange(item) {
  if (isTracked(item)) {
    if (!item.getFlag(MODULE_ID, "state")) await start(item, game.time.worldTime);
  }
  else if (item.getFlag(MODULE_ID, "state")) {
    await item.unsetFlag(MODULE_ID, "state");
  }
}

function trackedItems() {
  const actors = [...game.actors];
  for (const scene of game.scenes) {
    for (const token of scene.tokens) {
      if (!token.actorLink && token.actor) actors.push(token.actor);
    }
  }
  return actors.flatMap((actor) => actor.items.filter(isTracked));
}

async function checkAll(now) {
  for (const item of trackedItems()) {
    const state = item.getFlag(MODULE_ID, "state");
    if (!state) {
      await start(item, now);
      continue;
    }
    const def = getDefinition(item);
    const result = advanceReminders(def, state, now);
    if (!result.events.length) continue;
    await item.setFlag(MODULE_ID, "state", result.state);
    await postCard(item, def, result.state, result.events, now);
  }
}

async function start(item, now) {
  const def = getDefinition(item);
  let onsetSeconds = 0;
  let onsetRoll = null;
  if (def.onset) {
    onsetRoll = await new Roll(def.onset.formula, item.actor.getRollData()).evaluate();
    onsetSeconds = Math.max(0, onsetRoll.total) * UNIT_SECONDS[def.onset.unit];
  }
  const { state, events } = createState(def, { now, onsetSeconds });
  await item.setFlag(MODULE_ID, "state", state);
  await postCard(item, def, state, [{ type: "contracted", onsetSeconds }, ...events], now);
}

async function postCard(item, def, state, events, now) {
  const actor = item.actor;
  const enrich = (text) =>
    text
      ? foundry.applications.ux.TextEditor.implementation.enrichHTML(text, {
        rollData: actor.getRollData(),
        relativeTo: item,
      })
      : "";

  const lines = [];
  let showSave = false;
  let showEffects = false;
  for (const event of events) {
    switch (event.type) {
      case "contracted":
        lines.push(
          event.onsetSeconds
            ? localize("Card.ContractedOnset", { duration: formatDuration(event.onsetSeconds) })
            : localize("Card.Contracted"),
        );
        break;
      case "effect":
        showEffects = true;
        break;
      case "save": {
        const total = state.savesRemaining === null ? null : state.savesMade + state.savesRemaining;
        const last = event.first + event.count - 1;
        const range = event.count > 1 ? `${event.first}–${last}` : `${event.first}`;
        lines.push(
          localize(event.count > 1 ? "Card.SavesDue" : "Card.SaveDue", { count: event.count }) +
            " " +
            localize(total ? "Card.SaveNumberOf" : "Card.SaveNumber", { number: range, total }),
        );
        showSave = true;
        showEffects = true;
        break;
      }
      case "expired":
        lines.push(localize("Card.Expired"));
        break;
    }
  }

  const interval = intervalSeconds(def);
  const context = {
    img: item.img,
    name: item.name,
    kind: localize(`Kind.${def.kind}`),
    lines,
    save: showSave
      ? `${pf1.config.savingThrows[def.save.type] ?? def.save.type} ${localize("Card.DC", { dc: state.dc })}`
      : null,
    initial: showEffects ? await enrich(def.effect.initial) : "",
    secondary: showEffects ? await enrich(def.effect.secondary) : "",
    cure: showSave && def.cure ? localize("Card.Cure", { count: def.cure.consecutive }) : null,
    next:
      !state.ended && state.nextSaveAt !== null && interval
        ? localize("Card.NextSave", { duration: formatDuration(state.nextSaveAt - now) })
        : null,
  };

  const content = await foundry.applications.handlebars.renderTemplate(TEMPLATES.card, context);
  const data = {
    content,
    speaker: ChatMessage.getSpeaker({ actor, token: actor.token }),
    flags: { [MODULE_ID]: { item: item.uuid } },
  };
  ChatMessage.applyRollMode(data, game.settings.get("core", "rollMode"));
  await ChatMessage.create(data);
}

function formatDuration(seconds) {
  const { value, unit } = toDisplayDuration(seconds);
  return localize(`Duration.${unit}.${value === 1 ? "one" : "other"}`, { n: value });
}

function localize(key, data) {
  return game.i18n.format(`PF1Afflictioner.${key}`, data ?? {});
}
