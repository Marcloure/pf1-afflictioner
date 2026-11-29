# PF1 Afflictioner

A Foundry VTT v13 module for the Pathfinder 1e system (PF1e 11.x) that tracks **poisons, diseases and curses** on actors, so nobody has to remember onset timers, when saves are due, the DC, or how many consecutive successes have been made.

## Features

- Apply a poison, disease or curse to an actor as an affliction.
- Onset delay, periodic saves at the right frequency, limited durations, and cure by N consecutive saves.
- Poison dose stacking (+2 DC, +½ duration).
- Chat cards tell the GM what happens on a failed save (initial vs. secondary effect).
- An **Afflictions** compendium with poisons, diseases and curses from the Pathfinder 1e rules.

The GM stays in charge of applying the consequences (ability damage, conditions, magical removal, etc.).

## Installation

In Foundry: **Add-on Modules → Install Module**, and paste this manifest URL:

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
