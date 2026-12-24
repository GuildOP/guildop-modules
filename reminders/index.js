export default ({ z, discord, client, db, tr, v2 }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, StringSelectMenuBuilder } = discord;
  const T = (en, fr) => tr({ en, fr });
  const UNITS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
  const MAX = 365 * 86400;
  const now = () => Math.floor(Date.now() / 1000);

  // "90m", "2h30m", "1d" -> seconds, or null.
  function parse(text) {
    const clean = String(text).toLowerCase().replace(/\s+/g, '');
    const parts = [...clean.matchAll(/(\d+)([smhdw])/g)];
    if (!parts.length || parts.map((p) => p[0]).join('') !== clean) return null;
    const total = parts.reduce((sum, [, n, u]) => sum + Number(n) * UNITS[u], 0);
    return total >= 10 && total <= MAX ? total : null;
  }
  const mine = (guildId, userId) => db.all('SELECT * FROM reminders WHERE guild_id = ? AND user_id = ? ORDER BY due_at', guildId, userId);

  function listMessage(guildId, userId, cfg) {
    const rows = mine(guildId, userId);
    const parts = [v2.text(`### ⏰ ${T('Your reminders', 'Tes rappels')}\n${rows.map((r) => `• <t:${r.due_at}:R> — ${r.text.slice(0, 100)}`).join('\n') || T('None.', 'Aucun.')}`)];
    if (rows.length) parts.push(v2.row(new StringSelectMenuBuilder().setCustomId('reminders:del').setPlaceholder(T('Delete a reminder', 'Supprimer un rappel')).addOptions(rows.slice(0, 25).map((r) => ({ label: r.text.slice(0, 90), value: String(r.id), description: new Date(r.due_at * 1000).toISOString().slice(0, 16).replace('T', ' ') })))));
    return v2.msg(v2.card({ color: v2.hex(cfg.color), parts }), { ephemeral: true });
  }

  return {
    schema: z.object({
      deliver: z.enum(['channel', 'dm']).default('channel'),
      maxPerUser: z.number().int().min(1).max(50).default(20),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#5865f2'),
      panelTitle: z.string().max(100).default('⏰ Reminders'),
      panelText: z.string().max(1000).default('Never forget anything: set a reminder and the bot pings you when it is time.'),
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
      channel: true,
      label: { en: 'Post the reminders panel', fr: 'Publier le panneau de rappels' },
      async run({ cfg, publish }) {
        await publish(v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [v2.text(`## ${cfg.panelTitle}\n${cfg.panelText}`), v2.sep(), v2.row(v2.button('reminders:new', T('New reminder', 'Nouveau rappel'), 'primary', '⏰'), v2.button('reminders:list', T('My reminders', 'Mes rappels'), 'secondary', '📋'))] })));
      },
    }],
    userData: [{ table: 'reminders', column: 'user_id', label: { en: 'Your reminders', fr: 'Tes rappels' } }],
    tables: ['reminders'],
    migrations: ['CREATE TABLE reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, channel_id TEXT NOT NULL, text TEXT NOT NULL, due_at INTEGER NOT NULL); CREATE INDEX reminders_due ON reminders (due_at);'],
    async interactions(i, { cfg, args }) {
      if (args[0] === 'new') {
        return i.showModal(new ModalBuilder().setCustomId('reminders:save').setTitle(T('New reminder', 'Nouveau rappel')).addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('in').setLabel(T('In how long? (30m, 2h, 1d12h)', 'Dans combien de temps ? (30m, 2h, 1d12h)')).setStyle(TextInputStyle.Short).setMaxLength(20).setRequired(true)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel(T('What to remind you', 'Quoi te rappeler')).setStyle(TextInputStyle.Paragraph).setMaxLength(300).setRequired(true))));
      }
      if (args[0] === 'save') {
        const seconds = parse(i.fields.getTextInputValue('in'));
        if (!seconds) return i.reply({ content: T('Use a time like 30m, 2h or 1d12h (10 seconds to 1 year).', 'Utilise une durée comme 30m, 2h ou 1d12h (10 secondes à 1 an).'), flags: 64 });
        if (mine(i.guildId, i.user.id).length >= cfg.maxPerUser) return i.reply({ content: T(`You already have ${cfg.maxPerUser} reminders.`, `Tu as déjà ${cfg.maxPerUser} rappels.`), flags: 64 });
        const due = now() + seconds;
        db.run('INSERT INTO reminders (guild_id, user_id, channel_id, text, due_at) VALUES (?, ?, ?, ?, ?)', i.guildId, i.user.id, i.channelId, i.fields.getTextInputValue('text'), due);
        return i.reply({ content: T(`I will remind you <t:${due}:R>.`, `Je te le rappellerai <t:${due}:R>.`), flags: 64 });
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
          db.run('DELETE FROM reminders WHERE id = ?', r.id);
          const body = { content: `⏰ <@${r.user_id}> ${r.text}`, allowedMentions: { users: [r.user_id] } };
          const dm = () => client.users.send(r.user_id, body).catch(() => {});
          const ch = cfg.deliver === 'channel' ? client.channels.cache.get(r.channel_id) : null;
          if (ch?.isTextBased()) await ch.send(body).catch(dm);
          else await dm();
        }
      },
    }],
  };
};
