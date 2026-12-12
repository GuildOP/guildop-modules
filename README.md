# GuildOP modules

Official add-ons for [GuildOP](https://github.com/GuildOP/guildop). Install them from **Admin → Module store** in your GuildOP site: one click, then restart.

| Module | What it does |
| --- | --- |
| `birthdays` | Members save their birthday and the bot wishes them well on the day. Only day and month are stored. |
| `giveaways` | Run giveaways with a join button, automatic winners and rerolls. |
| `polls` | Create polls with up to 5 options. Members vote with buttons and results update live. |
| `reminders` | Members set personal reminders with /remind 2h text. Up to 20 each. |
| `rolebuttons` | Post a panel where members get or remove roles with one button. |
| `starboard` | Messages that get enough ⭐ reactions are posted to a starboard channel. |
| `suggestions` | Members suggest ideas with /suggest, everyone votes with buttons, staff approve or deny. |
| `tickets` | A button opens a private channel with the staff. Closing deletes the channel. Nothing is saved. |

More are on the way. Each module is one folder with a `module.json` (name, description, commands, setup steps) and an `index.js`.

## Write a module

Copy `suggestions/`, edit `module.json`, then run `node scripts/build-index.mjs` to refresh `index.json`. Modules get everything they need (zod, discord.js, database helpers) from the argument passed to the default export, so they keep working when GuildOP updates. Module API version: 1.

MIT licensed.
