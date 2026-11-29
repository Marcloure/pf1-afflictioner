# PF1 Afflictioner

A Foundry VTT v13 module for the Pathfinder 1e system (PF1e 11.x) that posts chat reminders for **poisons, diseases and curses** as world time passes.

## Features

- An **Affliction** section on buff items: type, save, onset, frequency, maximum duration, cure and effects.
- When an affliction buff is active on an actor, chat cards are posted as world time advances: when it is contracted, when each saving throw is due (with DC and effect text), and when it runs its course.
- Rolling saves, applying effects and removing a cured affliction are left to the GM.
- An **Afflictions** compendium with poisons, diseases and curses found in Archive of Nethys for Pathfinder 1e.

## Installation

In Foundry: **Add-on Modules → Install Module**, and paste the manifest URL:

```
https://github.com/Marcloure/pf1-afflictioner/releases/latest/download/module.json
```

## Development

```
npm install
npm test
npm run build:packs
```

## License

The module's code is released under the [MIT License](LICENSE).

### Open Game Content

The Afflictions compendium (poisons, diseases and curses) contains game-rules text that is Open Game Content, used under the Open Game License v1.0a. A copy of the license, including the Section 15 copyright notice, is in [OGL.txt](OGL.txt). Open Game Content in this module is limited to the contents of the **Afflictions** compendium (`packs/` and `packs-src/`). The module's code, styles and templates are not Open Game Content and are covered by the MIT License above.

Product Identity is not Open Game Content. This module is not affiliated with, endorsed by, or sponsored by Paizo Inc.
