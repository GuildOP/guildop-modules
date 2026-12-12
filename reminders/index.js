export default ({ z, discord, client, db, tr }) => {
  const { SlashCommandBuilder } = discord;
  const UNITS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
  const MAX = 365 * 86400;

  // "90m", "2h30m", "1d" -> seconds, or null.
  function parse(text) {
    const parts = [...text.toLowerCase().replace(/\s+/g, '').matchAll(/(\d+)([smhdw])/g)];
    if (!parts.length || parts.map((p) => p[0]).join('') !== text.toLowerCase().replace(/\s+/g, '')) return null;
    const total = parts.reduce((sum, [, n, u]) => sum + Number(n) * UNITS[u], 0);
    return total >= 10 && total <= MAX ? total : null;
  }

  return {
    schema: z.object({}),
    fields: [],
    migrations: ['CREATE TABLE reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, channel_id TEXT NOT NULL, text TEXT NOT NULL, due_at INTEGER NOT NULL); CREATE INDEX reminders_due ON reminders (due_at);'],
    commands: [{
      data: new SlashCommandBuilder().setName('remind').setDescription('Set a reminder').setDescriptionLocalizations({ fr: 'Créer un rappel' }).setContexts(0)
        .addStringOption((o) => o.setName('in').setDescription('When, like 30m, 2h or 1d12h').setRequired(true).setMaxLength(20))
        .addStringOption((o) => o.setName('text').setDescription('What to remind you').setRequired(true).setMaxLength(300)),
      async execute(i) {
        const seconds = parse(i.options.getString('in'));
        if (!seconds) return i.reply({ content: tr({ en: 'Use a time like 30m, 2h or 1d12h (10 seconds to 1 year).', fr: 'Utilise une durée comme 30m, 2h ou 1d12h (10 secondes à 1 an).' }), flags: 64 });
        const count = db.get('SELECT COUNT(*) AS n FROM reminders WHERE user_id = ? AND guild_id = ?', i.user.id, i.guildId).n;
        if (count >= 20) return i.reply({ content: tr({ en: 'You already have 20 reminders.', fr: 'Tu as déjà 20 rappels.' }), flags: 64 });
        const due = Math.floor(Date.now() / 1000) + seconds;
        db.run('INSERT INTO reminders (guild_id, user_id, channel_id, text, due_at) VALUES (?, ?, ?, ?, ?)', i.guildId, i.user.id, i.channelId, i.options.getString('text'), due);
        await i.reply({ content: tr({ en: `I will remind you <t:${due}:R>.`, fr: `Je te le rappellerai <t:${due}:R>.` }), flags: 64 });
      },
    }],
    jobs: [{
      every: 20_000,
      async run({ guildId }) {
        const due = db.all('SELECT * FROM reminders WHERE guild_id = ? AND due_at <= ? LIMIT 25', guildId, Math.floor(Date.now() / 1000));
        for (const r of due) {
          db.run('DELETE FROM reminders WHERE id = ?', r.id);
          const body = { content: `⏰ <@${r.user_id}> ${r.text}`, allowedMentions: { users: [r.user_id] } };
          const ch = client.channels.cache.get(r.channel_id);
          if (ch?.isTextBased()) await ch.send(body).catch(() => client.users.send(r.user_id, body).catch(() => {}));
          else await client.users.send(r.user_id, body).catch(() => {});
        }
      },
    }],
  };
};
