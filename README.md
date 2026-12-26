# GuildOP modules

Official add-ons for [GuildOP](https://github.com/GuildOP/guildop). Install them from **Admin → Module store** in your GuildOP site: one click, then restart.

<!-- modules -->
| Module | What it does |
| --- | --- |
| `activity` | Counts messages and voice time, then posts a daily ranking. No message text is kept. |
| `amp` | Live status of your CubeCoders AMP game servers, with start, stop and restart buttons for chosen roles. |
| `antinuke` | Stops an admin account that suddenly deletes channels or roles, or bans people in series. |
| `antiraid` | Detects waves of arrivals, suspicious accounts and mass mentions. Pauses invites, bans a whole wave in one press and can lock the server. |
| `appeals` | Banned people appeal from a private message or a panel, the staff votes, and the ban is lifted when enough say yes or when the time is up. |
| `automod` | Deletes messages with blocked words, invites, links, too many mentions, capitals or emojis, repeats or spam, and can time the member out. |
| `automodrules` | Sets up Discord's own AutoMod: bad messages are stopped before anyone sees them, even when the bot is off. |
| `bastion` | Castle game: collect gold, build, raise an army and raid the other members. |
| `birthdays` | Birthdays with a member panel, announcement card, birthday role for the day and a list of the next ones. |
| `cashtags` | The bot answers, or gives a role, when a message holds a word you chose, like $rules. |
| `channels` | Builds a full set of channels from a template or from your own list, exports your layout, locks channels. |
| `chanstats` | Voice channels whose name shows a live number: members, online, boosts, people with a role. |
| `confessions` | Anonymous messages with an anonymous reply button. You choose whether the staff can see who wrote. |
| `crossroles` | A role on one server gives a role on another. For communities with more than one server. |
| `customcommands` | Create your own slash commands: text or card, picture, roles to give or remove, who may use it. |
| `esport` | Team cards with roster, staff and links, plus match and result announcements. |
| `events` | Creates real Discord events, once or every week, announces them and reminds people before they start. |
| `farm` | Farming game: plant, harvest, sell, buy plots and climb the ranking. |
| `fivem` | Live board of your FiveM server: online or not, players, join button, alert when it falls. |
| `forms` | Applications and forms: text, choices, menus, boxes to check, members and files. The staff accepts or denies with a button, roles follow. |
| `freegames` | Announces the games that are free to keep on Epic, Steam, GOG, Ubisoft and itch.io. |
| `games` | Coin flip, dice, magic ball, rock paper scissors, tic-tac-toe, trivia and a ranking. |
| `github` | Posts the new commits and releases of any public repository. No key needed. |
| `giveaways` | Giveaways started from the panel: live card, bonus entries, role requirements, auto draw and reroll. |
| `honeypot` | A trap channel: spam bots and stolen accounts that write in it are removed at once. |
| `invites` | Says who invited whom, ranks the recruiters, gives roles for a number of invites, and makes invites that give roles. |
| `kick` | Announces when Kick streamers go live, keeps the card fresh, then closes it. |
| `logs` | Logs messages, members, roles, channels, bans, voice and threads in one channel. |
| `mechanic` | Garage game: repair cars while you are away, get paid, buy bays and tools. |
| `patchnotes` | Posts the patch notes of your Steam games as soon as they are out. |
| `polls` | Polls with /poll or from the panel: live results on a card, or Discord's own polls. Multiple choices, hidden results, automatic closing. |
| `redm` | Live board of your RedM server: online or not, players, join button, alert when it falls. |
| `reminders` | Members set reminders with /remind, a right-click on a message, or a panel button. Once, every day or every week. |
| `rolebackup` | Saves every role and who has it, each day, and brings them back after an accident or an attack. |
| `rolebuttons` | Role panels with buttons or a dropdown, several panels, exclusive mode and descriptions. Built entirely in the panel. |
| `rolemanager` | Lets chosen staff give or remove precise roles, without the Manage Roles permission. |
| `starboard` | Messages that get enough ⭐ reactions are posted to a starboard channel. |
| `suggestions` | Suggestions with a form button, live votes, staff review buttons, threads and result channel. |
| `tags` | A FAQ panel: questions and answers with images, as a dropdown, buttons or sections that fold open. |
| `tempvoice` | Join a channel, get your own. Buttons to rename, limit, lock. It disappears when empty. |
| `tickets` | Tickets in private channels or threads: types with their own questions, claim, priority, answers and transcripts on the site, restoring and automatic closing. |
| `twitch` | Announces when Twitch streamers go live, keeps the card fresh, then closes it. |
| `verification` | Newcomers see one channel until they verify, with one click, a small sum or a code. Full setup in one press, account age rule, logs and optional removal of members who never verify. |
| `voicesupport` | A waiting room calls the staff, who take the person into a free support room with one button. |
| `wordfilter` | Removes messages with forbidden words. Sees through accents, l33t and invisible characters. |
<!-- /modules -->

Each module is one folder with a `module.json` (name, description, commands, setup steps) and an `index.js`.

## Write a module

Copy `suggestions/`, edit `module.json`, then run `node scripts/build-index.mjs` to refresh `index.json`. Modules get everything they need (zod, discord.js, database helpers) from the argument passed to the default export, so they keep working when GuildOP updates. Module API version: 1. The whole API is described in [docs/modules.md](https://github.com/GuildOP/guildop/blob/main/docs/modules.md).

Modules added in December 2026 need GuildOP 1.8.0 or newer; the store says so when an older version tries to load them.

MIT licensed.
