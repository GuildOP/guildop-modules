# GuildOP modules

Official add-ons for [GuildOP](https://github.com/GuildOP/guildop). Install them from **Admin → Module store** in your GuildOP site: one click, then restart.

| Module | What it does |
| --- | --- |
| `suggestions` | `/suggest`, vote buttons, staff approve or deny |

More are on the way. Each module is one folder with a `module.json` (name, description, commands, setup steps) and an `index.js`.

## Write a module

Copy `suggestions/`, edit `module.json`, then run `node scripts/build-index.mjs` to refresh `index.json`. Modules get everything they need (zod, discord.js, database helpers) from the argument passed to the default export, so they keep working when GuildOP updates. Module API version: 1.

MIT licensed.
