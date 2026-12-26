export default ({ z, discord, client, db, tr, fill, v2, shared = (f) => f }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, SlashCommandBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const MONTHS = [{ en: 'January', fr: 'janvier' }, { en: 'February', fr: 'février' }, { en: 'March', fr: 'mars' }, { en: 'April', fr: 'avril' }, { en: 'May', fr: 'mai' }, { en: 'June', fr: 'juin' }, { en: 'July', fr: 'juillet' }, { en: 'August', fr: 'août' }, { en: 'September', fr: 'septembre' }, { en: 'October', fr: 'octobre' }, { en: 'November', fr: 'novembre' }, { en: 'December', fr: 'décembre' }];
  const monthName = (m) => tr(MONTHS[m - 1]);
  const yearOf = (cfg) => local(cfg).getUTCFullYear();
  const wished = new Map(); // "guild:member" -> year. Removing a birthday and adding it back does not announce it twice.
  const local = (cfg) => new Date(Date.now() + cfg.utcOffset * 3_600_000);

  const wish = (cfg, m) => v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [v2.section(fill(cfg.message, { user: `<@${m.id}>` }), v2.thumb(m.displayAvatarURL({ size: 128 }), fill(T('Avatar of {name}', 'Photo de {name}'), { name: m.displayName })))] }), { users: [m.id], roles: cfg.pingRole ? [cfg.pingRole] : [] });

  function upcoming(guild, cfg) {
    const d = local(cfg);
    const today = (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
    const rows = db.all('SELECT user_id, day, month FROM birthdays WHERE guild_id = ?', guild.id).filter((r) => guild.members.cache.has(r.user_id))
      .map((r) => ({ ...r, key: r.month * 100 + r.day })).sort((a, b) => ((a.key - today + 1300) % 1300) - ((b.key - today + 1300) % 1300));
    return rows.slice(0, 10).map((r) => `${r.key === today ? '🎂' : '•'} <@${r.user_id}> — ${r.day} ${monthName(r.month)}`).join('\n') || T('No birthday yet.', 'Aucun anniversaire pour le moment.');
  }

  function save(i, cfg, day, month) {
    if (!Number.isInteger(day) || !Number.isInteger(month) || month < 1 || month > 12 || day < 1 || day > DAYS[month - 1]) return i.reply({ content: T('That date does not exist.', "Cette date n'existe pas."), flags: 64 });
    // last_year stays when the date changes: one announcement a year.
    db.run('INSERT INTO birthdays (guild_id, user_id, day, month, last_year) VALUES (?, ?, ?, ?, ?) ON CONFLICT(guild_id, user_id) DO UPDATE SET day = excluded.day, month = excluded.month', i.guildId, i.user.id, day, month, wished.get(`${i.guildId}:${i.user.id}`) === yearOf(cfg) ? yearOf(cfg) : 0);
    return i.reply({ content: fill(T('Saved: {day} {month}. Only the day and month are stored.', 'Enregistré : {day} {month}. Seuls le jour et le mois sont gardés.'), { day, month: monthName(month) }), flags: 64 });
  }
  function remove(i) {
    db.run('DELETE FROM birthdays WHERE guild_id = ? AND user_id = ?', i.guildId, i.user.id);
    return i.reply({ content: `✅ ${T('Forgotten.', 'Oublié.')}`, flags: 64 });
  }
  const next = (i, cfg) => i.reply(v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [v2.text(`### 📅 ${T('Next birthdays', 'Prochains anniversaires')}\n${upcoming(i.guild, cfg)}`)] }), { ephemeral: true }));

  return {
    schema: z.object({
      channel: snowflake.nullable().default(null),
      message: z.string().max(500).default(() => tr({ en: '🎂 Happy birthday {user}!' })),
      utcOffset: z.number().int().min(-12).max(14).default(-5),
      role: snowflake.nullable().default(null),
      pingRole: snowflake.nullable().default(null),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#f472b6'),
      panelTitle: z.string().max(100).default(() => tr({ en: '🎂 Birthdays' })),
      panelText: z.string().max(1000).default(() => tr({ en: 'Tell us your birthday and we will celebrate it. Only the day and the month are kept.' })),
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
    previews: ({ cfg, member }) => [{ label: { en: 'On the day', fr: 'Le jour même' }, payload: () => wish(cfg, member) }],
    actions: [{
      key: 'panel',
      channel: true, preview: true,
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
        return save(i, cfg, Number(i.fields.getTextInputValue('day')), Number(i.fields.getTextInputValue('month')));
      }
      if (args[0] === 'remove') return remove(i);
      if (args[0] === 'list') return next(i, cfg);
    },
    commands: [{
      data: new SlashCommandBuilder().setName('birthday').setNameLocalizations({ fr: 'anniversaire' }).setDescription('Your birthday, and the next ones').setDescriptionLocalizations({ fr: 'Ton anniversaire, et les prochains' }).setContexts(0)
        .addSubcommand((s) => s.setName('set').setDescription('Add or change your birthday').setDescriptionLocalizations({ fr: 'Ajouter ou changer ton anniversaire' })
          .addIntegerOption((o) => o.setName('day').setNameLocalizations({ fr: 'jour' }).setDescription('Day').setDescriptionLocalizations({ fr: 'Jour' }).setRequired(true).setMinValue(1).setMaxValue(31))
          .addIntegerOption((o) => o.setName('month').setNameLocalizations({ fr: 'mois' }).setDescription('Month').setDescriptionLocalizations({ fr: 'Mois' }).setRequired(true).addChoices(MONTHS.map(({ en, fr }, n) => ({ name: en, name_localizations: { fr }, value: n + 1 })))))
        .addSubcommand((s) => s.setName('remove').setDescription('Forget my birthday').setDescriptionLocalizations({ fr: 'Oublier mon anniversaire' }))
        .addSubcommand((s) => s.setName('next').setDescription('The next birthdays').setDescriptionLocalizations({ fr: 'Les prochains anniversaires' })),
      execute(i, { cfg }) {
        const what = i.options.getSubcommand();
        return what === 'set' ? save(i, cfg, i.options.getInteger('day'), i.options.getInteger('month')) : what === 'remove' ? remove(i) : next(i, cfg);
      },
    }],
    memberLanguage: true,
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
          wished.set(`${guildId}:${user_id}`, year);
          db.run('UPDATE birthdays SET last_year = ? WHERE guild_id = ? AND user_id = ?', year, guildId, user_id);
          const m = guild.members.cache.get(user_id);
          if (!m) continue;
          await channel.send(wish(cfg, m)).catch(() => {});
          if (cfg.pingRole) await channel.send({ content: `<@&${cfg.pingRole}>`, allowedMentions: { roles: [cfg.pingRole] } }).then((x) => setTimeout(() => x.delete().catch(() => {}), 2000)).catch(() => {});
        }
      },
    }],
  };
};
