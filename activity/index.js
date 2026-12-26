export default ({ z, discord, db, tr, now, v2, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const dayOf = (offset, at = Date.now()) => new Date(at + offset * 3_600_000).toISOString().slice(0, 10);

  // Only counters are kept: how many messages and voice minutes, per person and per day. Never what was said.
  const add = (guildId, userId, day, messages, voice) => db.run(
    `INSERT INTO activity (guild_id, user_id, day, messages, voice) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(guild_id, user_id, day) DO UPDATE SET messages = messages + excluded.messages, voice = voice + excluded.voice`, guildId, userId, day, messages, voice);

  // Who is in a voice channel, and since when their time was last counted.
  const inVoice = new Map();
  const count = (guildId, userId, cfg, stay) => {
    const key = `${guildId}:${userId}`;
    const since = inVoice.get(key);
    if (since) {
      const minutes = Math.floor((Date.now() - since) / 60_000);
      if (minutes) add(guildId, userId, dayOf(cfg.utcOffset), 0, minutes);
      if (stay) inVoice.set(key, since + minutes * 60_000);
    }
    if (!stay) inVoice.delete(key);
    else if (!since) inVoice.set(key, Date.now());
  };

  const hours = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`);
  const top = (guildId, from, to, col, n) => db.all(`SELECT user_id, SUM(${col}) AS n FROM activity WHERE guild_id = ? AND day BETWEEN ? AND ? GROUP BY user_id HAVING n > 0 ORDER BY n DESC LIMIT ?`, guildId, from, to, n);
  function report(guildId, from, to, cfg, title) {
    const total = db.get('SELECT COALESCE(SUM(messages), 0) AS m, COALESCE(SUM(voice), 0) AS v, COUNT(DISTINCT user_id) AS u FROM activity WHERE guild_id = ? AND day BETWEEN ? AND ?', guildId, from, to);
    const list = (rows, fmt) => rows.map((r, n) => `**${n + 1}.** <@${r.user_id}> · ${fmt(r.n)}`).join('\n') || '—';
    return v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [
      v2.text(`## 📈 ${title}\n**${total.m}** messages · **${hours(total.v)}** ${T('in voice', 'en vocal')} · **${total.u}** ${T('active members', 'membres actifs')}`),
      v2.sep(),
      v2.text(`### 💬 ${T('Messages', 'Messages')}\n${list(top(guildId, from, to, 'messages', cfg.top), (n) => n)}`),
      v2.text(`### 🎙️ ${T('Voice', 'Vocal')}\n${list(top(guildId, from, to, 'voice', cfg.top), hours)}`),
    ] }));
  }

  return {
    schema: z.object({
      channel: snowflake.nullable().default(null),
      hour: z.number().int().min(0).max(23).default(0),
      utcOffset: z.number().int().min(-12).max(14).default(-5),
      top: z.number().int().min(3).max(25).default(10),
      ignoredChannels: z.array(snowflake).max(50).default([]),
      keepDays: z.number().int().min(7).max(730).default(90),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#23a559'),
    }),
    fields: [
      { key: 'channel', type: 'channel', label: { en: 'Daily report channel (empty = no report)', fr: 'Salon du rapport quotidien (vide = aucun rapport)' } },
      { key: 'hour', type: 'number', label: { en: 'Hour of the report (0 to 23)', fr: 'Heure du rapport (0 à 23)' } },
      { key: 'utcOffset', type: 'number', label: { en: 'Time zone (hours from UTC, Montreal = -5 in winter)', fr: 'Fuseau horaire (heures par rapport à UTC, Montréal = -5 en hiver)' } },
      { key: 'top', type: 'number', label: { en: 'Members in each ranking', fr: 'Membres dans chaque classement' } },
      { key: 'ignoredChannels', type: 'channels', label: { en: 'Channels that do not count', fr: 'Salons qui ne comptent pas' } },
      { key: 'keepDays', type: 'number', label: { en: 'Keep the counters for (days)', fr: 'Garder les compteurs pendant (jours)' } },
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
    ],
    actions: [{
      key: 'report', channel: true,
      label: { en: 'Post the last 7 days', fr: 'Publier les 7 derniers jours' },
      async run({ cfg, guildId, channel }) {
        await channel.send(report(guildId, dayOf(cfg.utcOffset, Date.now() - 6 * 86_400_000), dayOf(cfg.utcOffset), cfg, T('Last 7 days', '7 derniers jours')));
      },
    }],
    userData: [{ table: 'activity', column: 'user_id', label: { en: 'Activity counters: messages and voice minutes per day', fr: "Compteurs d'activité : messages et minutes vocales par jour" } }],
    tables: ['activity', 'activity_state'],
    migrations: [`CREATE TABLE activity (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, day TEXT NOT NULL, messages INTEGER NOT NULL DEFAULT 0, voice INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, user_id, day));
      CREATE INDEX activity_day ON activity (guild_id, day);
      CREATE TABLE activity_state (guild_id TEXT PRIMARY KEY, last_day TEXT NOT NULL);`],
    events: {
      messageCreate({ cfg, guildId }, m) {
        if (m.author.bot || m.system || cfg.ignoredChannels.includes(m.channelId)) return;
        add(guildId, m.author.id, dayOf(cfg.utcOffset), 1, 0);
      },
      voiceStateUpdate({ cfg, guildId }, before, after) {
        if (after.member?.user.bot) return;
        const counts = (s) => !!s.channelId && s.channelId !== s.guild.afkChannelId && !cfg.ignoredChannels.includes(s.channelId);
        count(guildId, after.id, cfg, counts(after));
      },
    },
    jobs: [{
      every: 5 * 60_000,
      async run({ cfg, guildId }) {
        for (const key of [...inVoice.keys()]) if (key.startsWith(`${guildId}:`)) count(guildId, key.split(':')[1], cfg, true);
        const today = dayOf(cfg.utcOffset);
        db.run('DELETE FROM activity WHERE guild_id = ? AND day < ?', guildId, dayOf(cfg.utcOffset, Date.now() - cfg.keepDays * 86_400_000));
        const last = db.get('SELECT last_day FROM activity_state WHERE guild_id = ?', guildId)?.last_day;
        if (!cfg.channel || last === today || new Date(Date.now() + cfg.utcOffset * 3_600_000).getUTCHours() < cfg.hour) return;
        db.run('INSERT INTO activity_state (guild_id, last_day) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET last_day = excluded.last_day', guildId, today);
        if (!last) return; // first day: there is no full day to report yet
        const y = dayOf(cfg.utcOffset, Date.now() - 86_400_000);
        await send(guildId, cfg.channel, report(guildId, y, y, cfg, `${T('Activity of', 'Activité du')} ${y}`));
      },
    }],
    commands: [{
      data: new discord.SlashCommandBuilder().setName('activity').setDescription('Your activity in the last 30 days').setDescriptionLocalizations({ fr: 'Ton activité des 30 derniers jours' }).setContexts(0),
      async execute(i, { cfg }) {
        const r = db.get('SELECT COALESCE(SUM(messages), 0) AS m, COALESCE(SUM(voice), 0) AS v, COUNT(*) AS d FROM activity WHERE guild_id = ? AND user_id = ? AND day >= ?', i.guildId, i.user.id, dayOf(cfg.utcOffset, Date.now() - 30 * 86_400_000));
        await i.reply(v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [v2.section(`### 📈 ${i.member.displayName}\n**${r.m}** messages · **${hours(r.v)}** ${T('in voice', 'en vocal')} · ${r.d} ${T('active days', 'jours actifs')}\n-# ${T('Last 30 days. Erase it any time with /privacy.', '30 derniers jours. Efface-le en tout temps avec /privacy.')}`, v2.thumb(i.user.displayAvatarURL({ size: 128 }), T('Avatar', 'Photo de profil')))] }), { ephemeral: true }));
      },
    }],
  };
};
