import { MODULE_ID, TEMPLATES } from "./const.mjs";
import { registerSheetHooks } from "./sheet.mjs";
import { registerTrackerHooks } from "./tracker.mjs";

Hooks.once("init", () => {
  console.log(`${MODULE_ID} | Initializing`);

  foundry.applications.handlebars.loadTemplates(Object.values(TEMPLATES));
  registerSheetHooks();
  registerTrackerHooks();
});
