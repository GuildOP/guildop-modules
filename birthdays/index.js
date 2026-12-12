export default ({ z, discord, client, db, tr, fill }) => {
  const { SlashCommandBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  return {
    schema: z.object({
      channel: snowflake.nullable().default(null),
      message: z.string().max(500).default('🎂 Happy birthday {user}!'),
      utcOffset: z.number().int().min(-12).max(14).default(-5),
    }),
    fields: [
      { key: 'channel', type: 'channel', label: { en: 'Announcement channel', fr: "Salon d'annonce" } },
      { key: 'message', type: 'textarea', label: { en: 'Message', fr: 'Message' }, help: { en: 'Variable: {user}', fr: 'Variable : {user}' } },
      { key: 'utcOffset', type: 'number', label: { en: 'Your time zone (hours from UTC, e.g. -5)', fr: 'Fuseau horaire (heures depuis UTC, ex. -5)' }, min: -12, max: 14 },
    ],
    migrations: ['CREATE TABLE birthdays (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, day INTEGER NOT NULL, month INTEGER NOT NULL, last_year INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, user_id));'],
    commands: [{
      data: new SlashCommandBuilder().setName('birthday').setDescription('Your birthday').setDescriptionLocalizations({ fr: 'Ton anniversaire' }).setContexts(0)
        .addSubcommand((s) => s.setName('set').setDescription('Set your birthday')
          .addIntegerOption((o) => o.setName('day').setDescription('Day').setMinValue(1).setMaxValue(31).setRequired(true))
          .addIntegerOption((o) => o.setName('month').setDescription('Month').setMinValue(1).setMaxValue(12).setRequired(true)))
        .addSubcommand((s) => s.setName('remove').setDescription('Remove your birthday')),
      async execute(i) {
        if (i.options.getSubcommand() === 'remove') {
          db.run('DELETE FROM birthdays WHERE guild_id = ? AND user_id = ?', i.guildId, i.user.id);
          return i.reply({ content: '✅', flags: 64 });
        }
        const day = i.options.getInteger('day');
        const month = i.options.getInteger('month');
        if (day > DAYS[month - 1]) return i.reply({ content: tr({ en: 'That date does not exist.', fr: "Cette date n'existe pas." }), flags: 64 });
        db.run('INSERT INTO birthdays (guild_id, user_id, day, month) VALUES (?, ?, ?, ?) ON CONFLICT(guild_id, user_id) DO UPDATE SET day = excluded.day, month = excluded.month, last_year = 0', i.guildId, i.user.id, day, month);
        await i.reply({ content: tr({ en: `Saved: ${day}/${month}. Only the day and month are stored.`, fr: `Enregistré : ${day}/${month}. Seuls le jour et le mois sont gardés.` }), flags: 64 });
      },
    }],
    jobs: [{
      every: 10 * 60_000,
      async run({ cfg, guildId }) {
        const guild = client.guilds.cache.get(guildId);
        const channel = cfg.channel && guild?.channels.cache.get(cfg.channel);
        if (!channel?.isTextBased()) return;
        const local = new Date(Date.now() + cfg.utcOffset * 3_600_000);
        const [day, month, year] = [local.getUTCDate(), local.getUTCMonth() + 1, local.getUTCFullYear()];
        const due = db.all('SELECT user_id FROM birthdays WHERE guild_id = ? AND day = ? AND month = ? AND last_year < ?', guildId, day, month, year);
        for (const { user_id } of due) {
          db.run('UPDATE birthdays SET last_year = ? WHERE guild_id = ? AND user_id = ?', year, guildId, user_id);
          if (!guild.members.cache.has(user_id)) continue;
          await channel.send({ content: fill(cfg.message, { user: `<@${user_id}>` }), allowedMentions: { users: [user_id] } });
        }
      },
    }],
  };
};
