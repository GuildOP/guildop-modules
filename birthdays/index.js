export default ({ z, discord, client, db, tr, fill, v2 }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const MONTHS = { en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'] };
  const monthName = (m) => T(MONTHS.en[m - 1], MONTHS.fr[m - 1]);
  const local = (cfg) => new Date(Date.now() + cfg.utcOffset * 3_600_000);

  function upcoming(guild, cfg) {
    const d = local(cfg);
    const today = (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
    const rows = db.all('SELECT user_id, day, month FROM birthdays WHERE guild_id = ?', guild.id).filter((r) => guild.members.cache.has(r.user_id))
      .map((r) => ({ ...r, key: r.month * 100 + r.day })).sort((a, b) => ((a.key - today + 1300) % 1300) - ((b.key - today + 1300) % 1300));
    return rows.slice(0, 10).map((r) => `${r.key === today ? '🎂' : '•'} <@${r.user_id}> — ${r.day} ${monthName(r.month)}`).join('\n') || T('No birthday yet.', 'Aucun anniversaire pour le moment.');
  }

  return {
    schema: z.object({
      channel: snowflake.nullable().default(null),
      message: z.string().max(500).default('🎂 Happy birthday {user}!'),
      utcOffset: z.number().int().min(-12).max(14).default(-5),
      role: snowflake.nullable().default(null),
      pingRole: snowflake.nullable().default(null),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#f472b6'),
      panelTitle: z.string().max(100).default('🎂 Birthdays'),
      panelText: z.string().max(1000).default('Tell us your birthday and we will celebrate it. Only the day and the month are kept.'),
    }),
    fields: [
      { key: 'channel', type: 'channel', label: { en: 'Announcement channel', fr: "Salon d'annonce" } },
      { key: 'message', type: 'textarea', label: { en: 'Message', fr: 'Message' }, help: { en: 'Variable: {user}', fr: 'Variable : {user}' } },
      { key: 'role', type: 'role', label: { en: 'Birthday role for the day (optional)', fr: "Rôle d'anniversaire pour la journée (optionnel)" } },
      { key: 'pingRole', type: 'role', label: { en: 'Role to ping with the announcement (optional)', fr: "Rôle à mentionner avec l'annonce (optionnel)" } },
      { key: 'utcOffset', type: 'number', label: { en: 'Time zone (hours from UTC, e.g. -5)', fr: 'Fuseau horaire (heures depuis UTC, ex. -5)' } },
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
      { key: 'panelTitle', type: 'text', label: { en: 'Panel title', fr: 'Titre du panneau' } },
      { key: 'panelText', type: 'textarea', label: { en: 'Panel text', fr: 'Texte du panneau' } },
    ],
    actions: [{
      key: 'panel',
      channel: true,
      label: { en: 'Post the birthday panel', fr: "Publier le panneau d'anniversaires" },
      help: { en: 'Members set or remove their birthday with the buttons and see the next ones.', fr: 'Les membres ajoutent ou retirent leur anniversaire avec les boutons et voient les prochains.' },
      async run({ cfg, guild, publish }) {
        await publish(v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [v2.text(`## ${cfg.panelTitle}\n${cfg.panelText}`), v2.sep(), v2.row(
          v2.button('birthdays:set', T('Set my birthday', 'Mon anniversaire'), 'primary', '🎂'), v2.button('birthdays:list', T('Next birthdays', 'Prochains anniversaires'), 'secondary', '📅'), v2.button('birthdays:remove', T('Remove mine', 'Retirer le mien'), 'secondary', '🗑️'))] })));
      },
    }],
    userData: [{ table: 'birthdays', column: 'user_id', label: { en: 'Your birthday (day and month)', fr: 'Ton anniversaire (jour et mois)' } }],
    tables: ['birthdays'],
    migrations: ['CREATE TABLE birthdays (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, day INTEGER NOT NULL, month INTEGER NOT NULL, last_year INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, user_id));'],
    async interactions(i, { cfg, args }) {
      if (args[0] === 'set') {
        return i.showModal(new ModalBuilder().setCustomId('birthdays:save').setTitle(T('Your birthday', 'Ton anniversaire')).addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('day').setLabel(T('Day (1-31)', 'Jour (1-31)')).setStyle(TextInputStyle.Short).setMaxLength(2).setRequired(true)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('month').setLabel(T('Month (1-12)', 'Mois (1-12)')).setStyle(TextInputStyle.Short).setMaxLength(2).setRequired(true))));
      }
      if (args[0] === 'save') {
        const day = Number(i.fields.getTextInputValue('day')), month = Number(i.fields.getTextInputValue('month'));
        if (!Number.isInteger(day) || !Number.isInteger(month) || month < 1 || month > 12 || day < 1 || day > DAYS[month - 1]) return i.reply({ content: T('That date does not exist.', "Cette date n'existe pas."), flags: 64 });
        db.run('INSERT INTO birthdays (guild_id, user_id, day, month) VALUES (?, ?, ?, ?) ON CONFLICT(guild_id, user_id) DO UPDATE SET day = excluded.day, month = excluded.month, last_year = 0', i.guildId, i.user.id, day, month);
        return i.reply({ content: T(`Saved: ${day} ${monthName(month)}. Only the day and month are stored.`, `Enregistré : ${day} ${monthName(month)}. Seuls le jour et le mois sont gardés.`), flags: 64 });
      }
      if (args[0] === 'remove') {
        db.run('DELETE FROM birthdays WHERE guild_id = ? AND user_id = ?', i.guildId, i.user.id);
        return i.reply({ content: '✅', flags: 64 });
      }
      if (args[0] === 'list') return i.reply(v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [v2.text(`### 📅 ${T('Next birthdays', 'Prochains anniversaires')}\n${upcoming(i.guild, cfg)}`)] }), { ephemeral: true }));
    },
    jobs: [{
      every: 10 * 60_000,
      async run({ cfg, guildId }) {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return;
        const l = local(cfg);
        const [day, month, year] = [l.getUTCDate(), l.getUTCMonth() + 1, l.getUTCFullYear()];
        // The birthday role lasts the local day: remove it from everyone who is not celebrated today.
        if (cfg.role) {
          const role = guild.roles.cache.get(cfg.role);
          const todays = new Set(db.all('SELECT user_id FROM birthdays WHERE guild_id = ? AND day = ? AND month = ?', guildId, day, month).map((r) => r.user_id));
          for (const m of role?.members.values() ?? []) if (!todays.has(m.id)) await m.roles.remove(role).catch(() => {});
          for (const id of todays) await guild.members.cache.get(id)?.roles.add(role).catch(() => {});
        }
        const channel = cfg.channel && guild.channels.cache.get(cfg.channel);
        if (!channel?.isTextBased()) return;
        const due = db.all('SELECT user_id FROM birthdays WHERE guild_id = ? AND day = ? AND month = ? AND last_year < ?', guildId, day, month, year);
        for (const { user_id } of due) {
          db.run('UPDATE birthdays SET last_year = ? WHERE guild_id = ? AND user_id = ?', year, guildId, user_id);
          const m = guild.members.cache.get(user_id);
          if (!m) continue;
          const parts = [v2.section(fill(cfg.message, { user: `<@${user_id}>` }), v2.thumb(m.displayAvatarURL({ size: 128 })))];
          await channel.send({ ...v2.msg(v2.card({ color: v2.hex(cfg.color), parts }), { users: [user_id], roles: cfg.pingRole ? [cfg.pingRole] : [] }) }).catch(() => {});
          if (cfg.pingRole) await channel.send({ content: `<@&${cfg.pingRole}>`, allowedMentions: { roles: [cfg.pingRole] } }).then((x) => setTimeout(() => x.delete().catch(() => {}), 2000)).catch(() => {});
        }
      },
    }],
  };
};
