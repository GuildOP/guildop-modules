export default ({ fill, z, discord, client, db, tr, v2, shared = (f) => f }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, StringSelectMenuBuilder, SlashCommandBuilder, ContextMenuCommandBuilder, ApplicationCommandType } = discord;
  const T = (en, fr) => tr({ en, fr });
  const UNITS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
  const MAX = 365 * 86400;
  const now = () => Math.floor(Date.now() / 1000);

  // "90m", "2h30m", "1d" -> seconds, or null.
  function parse(text) {
    // "1h30" and "2 j" are how people write it.
    const clean = String(text).toLowerCase().replace(/\s+/g, '').replace(/j/g, 'd').replace(/^(.*h)(\d{1,2})$/, '$1$2m');
    const parts = [...clean.matchAll(/(\d+)([smhdw])/g)];
    if (!parts.length || parts.map((p) => p[0]).join('') !== clean) return null;
    const total = parts.reduce((sum, [, n, u]) => sum + Number(n) * UNITS[u], 0);
    return total >= 10 && total <= MAX ? total : null;
  }
  const mine = (guildId, userId) => db.all('SELECT * FROM reminders WHERE guild_id = ? AND user_id = ? ORDER BY due_at', guildId, userId);

  const EVERY = { daily: 86400, weekly: 604800 };
  // Saves a reminder and answers. `link` is the message it is about.
  function add(i, cfg, when, text, { every = null, link = null } = {}) {
    const no = (t) => i.reply({ content: t, flags: 64 });
    const seconds = parse(when);
    if (!seconds) return no(T('Use a time like 30m, 2h or 1d12h (10 seconds to 1 year).', 'Utilise une durée comme 30m, 2h ou 1d12h (10 secondes à 1 an).'));
    if (mine(i.guildId, i.user.id).length >= cfg.maxPerUser) return no(fill(T('You already have {n} reminders.', 'Tu as déjà {n} rappels.'), { n: cfg.maxPerUser }));
    const due = now() + seconds;
    db.run('INSERT INTO reminders (guild_id, user_id, channel_id, text, due_at, every, link) VALUES (?, ?, ?, ?, ?, ?, ?)', i.guildId, i.user.id, i.channelId, text, due, EVERY[every] ?? null, link);
    return no(`⏰ ${fill(T('I will remind you <t:{due}:R>', 'Je te le rappellerai <t:{due}:R>'), { due })}${every ? every === 'daily' ? T(', then every day', ', puis chaque jour') : T(', then every week', ', puis chaque semaine') : ''}.`);
  }

  function listMessage(guildId, userId, cfg) {
    const rows = mine(guildId, userId);
    const parts = [v2.text(`### ⏰ ${T('Your reminders', 'Tes rappels')}\n${rows.map((r) => `• <t:${r.due_at}:R> — ${r.every ? '🔁 ' : ''}${r.text.slice(0, 100)}${r.link ? ` ([${T('message', 'message')}](${r.link}))` : ''}`).join('\n') || T('None.', 'Aucun.')}`)];
    if (rows.length) parts.push(v2.row(new StringSelectMenuBuilder().setCustomId('reminders:del').setPlaceholder(T('Delete a reminder', 'Supprimer un rappel')).addOptions(rows.slice(0, 25).map((r) => ({ label: r.text.slice(0, 90), value: String(r.id), description: new Date(r.due_at * 1000).toISOString().slice(0, 16).replace('T', ' ') })))));
    return v2.msg(v2.card({ color: v2.hex(cfg.color), parts }), { ephemeral: true });
  }

  return {
    schema: z.object({
      deliver: z.enum(['channel', 'dm']).default('channel'),
      maxPerUser: z.number().int().min(1).max(50).default(20),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#5865f2'),
      panelTitle: z.string().max(100).default(() => tr({ en: '⏰ Reminders' })),
      panelText: z.string().max(1000).default(() => tr({ en: 'Never forget anything: set a reminder and the bot pings you when it is time.' })),
    }),
    fields: [
      { key: 'deliver', type: 'select', label: { en: 'Where reminders are sent', fr: 'Où les rappels sont envoyés' }, options: [
        { value: 'channel', label: { en: 'In the channel where it was set', fr: 'Dans le salon où il a été créé' } }, { value: 'dm', label: { en: 'By private message', fr: 'En message privé' } }] },
      { key: 'maxPerUser', type: 'number', label: { en: 'Reminders per member', fr: 'Rappels par membre' } },
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
      { key: 'panelTitle', type: 'text', label: { en: 'Panel title', fr: 'Titre du panneau' } },
      { key: 'panelText', type: 'textarea', label: { en: 'Panel text', fr: 'Texte du panneau' } },
    ],
    actions: [{
      key: 'panel',
      channel: true, preview: true,
      label: { en: 'Post the reminders panel', fr: 'Publier le panneau de rappels' },
      async run({ cfg, publish }) {
        await publish(v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [v2.text(`## ${cfg.panelTitle}\n${cfg.panelText}`), v2.sep(), v2.row(v2.button('reminders:new', T('New reminder', 'Nouveau rappel'), 'primary', '⏰'), v2.button('reminders:list', T('My reminders', 'Mes rappels'), 'secondary', '📋'))] })));
      },
    }],
    userData: [{ table: 'reminders', column: 'user_id', label: { en: 'Your reminders', fr: 'Tes rappels' } }],
    tables: ['reminders'],
    migrations: ['CREATE TABLE reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, channel_id TEXT NOT NULL, text TEXT NOT NULL, due_at INTEGER NOT NULL); CREATE INDEX reminders_due ON reminders (due_at);', 'ALTER TABLE reminders ADD COLUMN every INTEGER; ALTER TABLE reminders ADD COLUMN link TEXT;'],
    memberLanguage: true,
    commands: [{
      data: new SlashCommandBuilder().setName('remind').setNameLocalizations({ fr: 'rappel' }).setDescription('Set a reminder').setDescriptionLocalizations({ fr: 'Créer un rappel' }).setContexts(0)
        .addStringOption((o) => o.setName('in').setNameLocalizations({ fr: 'dans' }).setDescription('30m, 2h, 1d12h').setDescriptionLocalizations({ fr: '30m, 2h, 1j12h' }).setRequired(true).setMaxLength(20).setAutocomplete(true))
        .addStringOption((o) => o.setName('what').setNameLocalizations({ fr: 'quoi' }).setDescription('What to remind you').setDescriptionLocalizations({ fr: 'Quoi te rappeler' }).setRequired(true).setMaxLength(300))
        .addStringOption((o) => o.setName('repeat').setNameLocalizations({ fr: 'répéter' }).setDescription('Again and again').setDescriptionLocalizations({ fr: 'Encore et encore' }).addChoices({ name: 'Every day', name_localizations: { fr: 'Chaque jour' }, value: 'daily' }, { name: 'Every week', name_localizations: { fr: 'Chaque semaine' }, value: 'weekly' })),
      autocomplete(i) { const typed = i.options.getFocused(); return i.respond([...new Set([parse(typed) ? typed : null, '10m', '30m', '1h', '3h', '1d', '7d'].filter(Boolean))].map((v) => ({ name: v, value: v }))); },
      execute: (i, { cfg }) => add(i, cfg, i.options.getString('in'), i.options.getString('what'), { every: i.options.getString('repeat') }),
    }, {
      data: new SlashCommandBuilder().setName('reminders').setNameLocalizations({ fr: 'rappels' }).setDescription('See or delete your reminders').setDescriptionLocalizations({ fr: 'Voir ou supprimer tes rappels' }).setContexts(0),
      execute: (i, { cfg }) => i.reply(listMessage(i.guildId, i.user.id, cfg)),
    }, {
      data: new ContextMenuCommandBuilder().setName('Remind me').setNameLocalizations({ fr: 'Me le rappeler' }).setType(ApplicationCommandType.Message).setContexts(0),
      execute: (i) => i.showModal(new ModalBuilder().setCustomId(`reminders:about:${i.channelId}:${i.targetId}`).setTitle(T('Remind me about this', 'Me rappeler ceci')).addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('in').setLabel(T('In how long? (30m, 2h, 1d12h)', 'Dans combien de temps ? (30m, 2h, 1j12h)')).setStyle(TextInputStyle.Short).setValue('1h').setMaxLength(20).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel(T('Note (optional)', 'Note (optionnel)')).setStyle(TextInputStyle.Short).setMaxLength(300).setRequired(false)))),
    }],
    async interactions(i, { cfg, args }) {
      if (args[0] === 'new') {
        return i.showModal(new ModalBuilder().setCustomId('reminders:save').setTitle(T('New reminder', 'Nouveau rappel')).addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('in').setLabel(T('In how long? (30m, 2h, 1d12h)', 'Dans combien de temps ? (30m, 2h, 1d12h)')).setStyle(TextInputStyle.Short).setMaxLength(20).setRequired(true)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel(T('What to remind you', 'Quoi te rappeler')).setStyle(TextInputStyle.Paragraph).setMaxLength(300).setRequired(true))));
      }
      if (args[0] === 'save') {
        return add(i, cfg, i.fields.getTextInputValue('in'), i.fields.getTextInputValue('text'));
      }
      if (args[0] === 'about' && i.isModalSubmit()) {
        const link = `https://discord.com/channels/${i.guildId}/${args[1]}/${args[2]}`;
        if (!/^\d{17,20}$/.test(args[1]) || !/^\d{17,20}$/.test(args[2])) return;
        return add(i, cfg, i.fields.getTextInputValue('in'), i.fields.getTextInputValue('text').trim() || T('Look at this message', 'Regarder ce message'), { link });
      }
      if (args[0] === 'list') return i.reply(listMessage(i.guildId, i.user.id, cfg));
      if (args[0] === 'del') {
        db.run('DELETE FROM reminders WHERE id = ? AND user_id = ? AND guild_id = ?', Number(i.values[0]), i.user.id, i.guildId);
        return i.update(listMessage(i.guildId, i.user.id, cfg));
      }
    },
    jobs: [{
      every: 20_000,
      async run({ cfg, guildId }) {
        for (const r of db.all('SELECT * FROM reminders WHERE guild_id = ? AND due_at <= ? LIMIT 25', guildId, now())) {
          // Set before sending, so a crash cannot send it in a loop. A repeated one skips what was missed while the bot was off.
          if (r.every) db.run('UPDATE reminders SET due_at = ? WHERE id = ?', r.due_at + r.every * (1 + Math.floor((now() - r.due_at) / r.every)), r.id);
          else db.run('DELETE FROM reminders WHERE id = ?', r.id);
          const body = { content: `⏰ <@${r.user_id}> ${r.text}${r.link ? `\n${r.link}` : ''}`, allowedMentions: { users: [r.user_id] } };
          const dm = () => client.users.send(r.user_id, body).catch(() => {});
          const ch = cfg.deliver === 'channel' ? client.channels.cache.get(r.channel_id) : null;
          if (ch?.isTextBased()) await ch.send(body).catch(dm);
          else await dm();
        }
      },
    }],
  };
};
