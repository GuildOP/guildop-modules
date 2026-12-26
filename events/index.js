export default ({ z, discord, client, db, tr, now, v2, fill, send, shared = (f) => f }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { SlashCommandBuilder, PermissionFlagsBits: P, GuildScheduledEventEntityType: Kind, GuildScheduledEventPrivacyLevel: Privacy, GuildScheduledEventRecurrenceRuleFrequency: Every, GuildScheduledEventStatus: Status } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const wrong = (en, fr) => Object.assign(new Error(T(en, fr)), { code: 400 });
  const validZone = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };

  // ---- Dates, in the time zone of the server (summer time included) ---------------
  const partsIn = (tz, ms) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(ms).map((p) => [p.type, p.value]));
  const offset = (tz, ms) => { const p = partsIn(tz, ms); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };
  const dayIn = (tz, ms) => { const p = partsIn(tz, ms); return `${p.year}-${p.month}-${p.day}`; };
  function moment(date, time, tz) {
    const d = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(date).trim());
    const t = /^(\d{1,2})\s*[:h]\s*(\d{2})?$/i.exec(String(time).trim());
    if (!d || !t || t[1] > 23 || (t[2] ?? 0) > 59) return null;
    const wall = Date.UTC(d[1], d[2] - 1, d[3], t[1], t[2] ?? 0);
    if (new Date(wall).getUTCDate() !== Number(d[3])) return null; // the 31st of a short month
    const guess = wall - offset(tz, wall);
    return wall - offset(tz, guess);
  }
  const hours = (text) => { const m = /^(\d+(?:[.,]\d+)?)\s*(m|min|h)?$/i.exec(String(text ?? '').trim()); return m ? Number(m[1].replace(',', '.')) * (m[2]?.toLowerCase().startsWith('m') ? 1 / 60 : 1) : null; };

  // ---- Creating -----------------------------------------------------------------
  async function create(cfg, guild, d) {
    const name = String(d.name ?? '').trim().slice(0, 100);
    if (!name) throw wrong('Write a name.', 'Écris un nom.');
    if (!guild.members.me.permissions.has(P.CreateEvents)) throw wrong('Give me the Create Events permission first.', "Donne-moi d'abord la permission Créer des événements.");
    const start = moment(d.date, d.time, cfg.timezone);
    if (!start) throw wrong('Write the date like 2027-01-31 and the time like 20:00.', "Écris la date comme 2027-01-31 et l'heure comme 20:00.");
    if (start < Date.now() + 60_000) throw wrong('This moment is in the past.', 'Ce moment est déjà passé.');
    const long = hours(d.length) ?? cfg.length;
    if (!(long > 0 && long <= 72)) throw wrong('The length goes from a few minutes to 72 hours.', 'La durée va de quelques minutes à 72 heures.');
    const channel = d.channel && guild.channels.cache.get(d.channel);
    const place = String(d.place ?? '').trim().slice(0, 100);
    if (!channel && !place) throw wrong('Pick a voice channel, or write a place.', 'Choisis un salon vocal, ou écris un lieu.');
    const weekday = (new Date(moment(d.date, '12:00', 'UTC')).getUTCDay() + 6) % 7; // Discord counts from Monday
    const event = await guild.scheduledEvents.create({
      name, description: String(d.text ?? '').trim().slice(0, 1000) || undefined, scheduledStartTime: start, scheduledEndTime: start + long * 3_600_000, privacyLevel: Privacy.GuildOnly,
      ...(channel ? { entityType: channel.type === 13 ? Kind.StageInstance : Kind.Voice, channel } : { entityType: Kind.External, entityMetadata: { location: place } }),
      ...(d.image ? { image: d.image } : {}),
      ...(d.repeat === 'weekly' ? { recurrenceRule: { startAt: start, frequency: Every.Weekly, interval: 1, byWeekday: [weekday] } } : d.repeat === 'daily' ? { recurrenceRule: { startAt: start, frequency: Every.Daily, interval: 1 } } : {}),
    });
    const url = `https://discord.com/events/${guild.id}/${event.id}`;
    await send(guild.id, cfg.channel, shared(() => ({ content: `${cfg.pingRole ? `<@&${cfg.pingRole}> ` : ''}${fill(cfg.message, { name, when: `<t:${Math.floor(start / 1000)}:F>`, in: `<t:${Math.floor(start / 1000)}:R>`, where: channel ? `${channel}` : place })}\n${url}`, allowedMentions: { roles: cfg.pingRole ? [cfg.pingRole] : [] } }))());
    return url;
  }

  const days = (typed, cfg) => Array.from({ length: 25 }, (_, n) => {
    const at = Date.now() + n * 86_400_000, value = dayIn(cfg.timezone, at);
    const label = new Intl.DateTimeFormat(T('en-CA', 'fr-CA'), { timeZone: cfg.timezone, weekday: 'long', day: 'numeric', month: 'long' }).format(at);
    return { name: `${label} (${value})`, value };
  }).filter((x) => x.name.toLowerCase().includes(typed.toLowerCase()));

  return {
    memberLanguage: true,
    schema: z.object({
      timezone: z.string().trim().refine(validZone, 'unknown time zone, write one like America/Toronto').default('America/Toronto'),
      channel: snowflake.nullable().default(null),
      pingRole: snowflake.nullable().default(null),
      message: z.string().max(1000).default('📅 **{name}** · {when}'),
      length: z.number().min(0.25).max(72).default(2),
      remindMinutes: z.number().int().min(0).max(1440).default(30),
      reminder: z.string().max(1000).default('⏰ **{name}** starts {in}. {where}'),
      creators: z.array(snowflake).max(10).default([]),
    }),
    fields: [
      { key: 'timezone', type: 'text', suggest: ['America/Toronto', 'America/Vancouver', 'Europe/Paris', 'UTC'], label: { en: 'Time zone of your server', fr: 'Fuseau horaire de ton serveur' }, help: { en: 'Everyone sees the event in their own time. Summer time is handled.', fr: "Chacun voit l'événement à son heure. L'heure d'été est gérée." } },
      { key: 'channel', type: 'channel', label: { en: 'Channel for announcements and reminders', fr: 'Salon des annonces et des rappels' } },
      { key: 'pingRole', type: 'role', label: { en: 'Role to ping (optional)', fr: 'Rôle à mentionner (optionnel)' } },
      { key: 'message', type: 'textarea', label: { en: 'Announcement', fr: 'Annonce' }, help: { en: '{name} {when} {in} {where}', fr: '{name} {when} {in} {where}' } },
      { key: 'remindMinutes', type: 'number', label: { en: 'Remind people before the start (0 = no reminder)', fr: 'Rappeler avant le début (0 = aucun rappel)' } },
      { key: 'reminder', type: 'textarea', label: { en: 'Reminder', fr: 'Rappel' }, help: { en: '{name} {when} {in} {where}', fr: '{name} {when} {in} {where}' } },
      { key: 'length', type: 'number', label: { en: 'Usual length, in hours', fr: 'Durée habituelle, en heures' } },
      { key: 'creators', type: 'roles', label: { en: 'Roles that can create events', fr: 'Rôles qui peuvent créer des événements' }, help: { en: 'Besides the people who have the Create Events permission.', fr: 'En plus des personnes qui ont la permission Créer des événements.' } },
    ],
    previews: ({ cfg }) => { const at = now() + 3 * 86400; const vars = { name: T('Movie night', 'Soirée film'), when: `<t:${at}:F>`, where: T('Lounge', 'Salon') }; return [
      { label: { en: 'Announcement', fr: 'Annonce' }, payload: { content: `${cfg.pingRole ? `<@&${cfg.pingRole}> ` : ''}${fill(cfg.message, { ...vars, in: `<t:${at}:R>` })}` } },
      cfg.remindMinutes ? { label: { en: 'Reminder', fr: 'Rappel' }, payload: { content: `${cfg.pingRole ? `<@&${cfg.pingRole}> ` : ''}${fill(cfg.reminder, { ...vars, in: `<t:${now() + cfg.remindMinutes * 60}:R>` })}` } } : null].filter(Boolean); },
    actions: [{
      key: 'create', label: { en: 'Create an event', fr: 'Créer un événement' }, help: { en: "It appears at the top of your server's channel list, where people can press \"Interested\".", fr: "Il apparaît en haut de la liste des salons, où les gens peuvent appuyer sur « Intéressé »." },
      fields: [
        { key: 'name', type: 'text', label: { en: 'Name', fr: 'Nom' } },
        { key: 'date', type: 'text', label: { en: 'Date (2027-01-31)', fr: 'Date (2027-01-31)' } },
        { key: 'time', type: 'text', suggest: ['18:00', '19:00', '20:00', '21:00'], label: { en: 'Time', fr: 'Heure' } },
        { key: 'length', type: 'text', suggest: ['1h', '2h', '3h'], label: { en: 'Length (empty = the usual one)', fr: 'Durée (vide = la durée habituelle)' } },
        { key: 'channel', type: 'voice', label: { en: 'Voice channel', fr: 'Salon vocal' } },
        { key: 'place', type: 'text', label: { en: 'Or a place, if it is not in a voice channel', fr: "Ou un lieu, si ce n'est pas dans un salon vocal" } },
        { key: 'text', type: 'textarea', label: { en: 'Description (optional)', fr: 'Description (optionnel)' } },
        { key: 'repeat', type: 'select', default: '', label: { en: 'Repeat', fr: 'Répéter' }, options: [{ value: '', label: { en: 'Once', fr: 'Une seule fois' } }, { value: 'weekly', label: { en: 'Every week', fr: 'Chaque semaine' } }, { value: 'daily', label: { en: 'Every day', fr: 'Chaque jour' } }] },
      ],
      async run({ cfg, guild, body }) { return { message: await create(cfg, guild, body) }; },
    }],
    commands: [{
      data: new SlashCommandBuilder().setName('event').setNameLocalizations({ fr: 'événement' }).setDescription('Create a Discord event').setDescriptionLocalizations({ fr: 'Créer un événement Discord' }).setContexts(0)
        .addStringOption((o) => o.setName('name').setNameLocalizations({ fr: 'nom' }).setDescription('Name').setDescriptionLocalizations({ fr: 'Nom' }).setRequired(true).setMaxLength(100))
        .addStringOption((o) => o.setName('date').setDescription('Pick one, or write 2027-01-31').setDescriptionLocalizations({ fr: 'Choisis-en une, ou écris 2027-01-31' }).setRequired(true).setAutocomplete(true))
        .addStringOption((o) => o.setName('time').setNameLocalizations({ fr: 'heure' }).setDescription('20:00').setDescriptionLocalizations({ fr: '20:00' }).setRequired(true).setMaxLength(5))
        .addChannelOption((o) => o.setName('channel').setNameLocalizations({ fr: 'salon' }).setDescription('Voice channel').setDescriptionLocalizations({ fr: 'Salon vocal' }).addChannelTypes(2, 13))
        .addStringOption((o) => o.setName('place').setNameLocalizations({ fr: 'lieu' }).setDescription('Or a place').setDescriptionLocalizations({ fr: 'Ou un lieu' }).setMaxLength(100))
        .addStringOption((o) => o.setName('length').setNameLocalizations({ fr: 'durée' }).setDescription('90m, 2h').setDescriptionLocalizations({ fr: '90m, 2h' }).setMaxLength(10))
        .addStringOption((o) => o.setName('description').setDescription('What it is about').setDescriptionLocalizations({ fr: "De quoi il s'agit" }).setMaxLength(1000))
        .addStringOption((o) => o.setName('repeat').setNameLocalizations({ fr: 'répéter' }).setDescription('Again and again').setDescriptionLocalizations({ fr: 'Encore et encore' }).addChoices({ name: 'Every week', name_localizations: { fr: 'Chaque semaine' }, value: 'weekly' }, { name: 'Every day', name_localizations: { fr: 'Chaque jour' }, value: 'daily' }))
        .addAttachmentOption((o) => o.setName('image').setDescription('Cover picture').setDescriptionLocalizations({ fr: 'Image de couverture' })),
      autocomplete: (i, { cfg }) => i.respond(days(i.options.getFocused(), cfg)),
      async execute(i, { cfg }) {
        if (!i.memberPermissions.has(P.CreateEvents) && !cfg.creators.some((r) => i.member.roles.cache.has(r))) return i.reply({ content: T('You need the Create Events permission.', 'Il te faut la permission Créer des événements.'), flags: 64 });
        const o = i.options, image = o.getAttachment('image');
        if (image && !/^image\/(png|jpeg|webp|gif)/.test(image.contentType ?? '')) return i.reply({ content: T('The cover must be a picture.', 'La couverture doit être une image.'), flags: 64 });
        await i.deferReply({ flags: 64 });
        try {
          await i.editReply(`✅ ${await create(cfg, i.guild, { name: o.getString('name'), date: o.getString('date'), time: o.getString('time'), length: o.getString('length'), channel: o.getChannel('channel')?.id, place: o.getString('place'), text: o.getString('description'), repeat: o.getString('repeat'), image: image?.url })}`);
        } catch (e) { if (e.code !== 400) throw e; await i.editReply(e.message); }
      },
    }],
    tables: ['events_reminded'],
    // Which start was already reminded: a weekly event keeps its ID and gets a new start.
    migrations: ['CREATE TABLE events_reminded (guild_id TEXT NOT NULL, event_id TEXT NOT NULL, starts_at INTEGER NOT NULL, PRIMARY KEY (guild_id, event_id));'],
    jobs: [{
      every: 60_000,
      async run({ cfg, guildId }) {
        const guild = client.guilds.cache.get(guildId);
        if (!guild || !cfg.remindMinutes || !cfg.channel) return;
        db.run('DELETE FROM events_reminded WHERE guild_id = ? AND starts_at < ?', guildId, now() - 7 * 86400);
        const soon = Date.now() + cfg.remindMinutes * 60_000;
        for (const e of (await guild.scheduledEvents.fetch()).values()) {
          const start = e.scheduledStartTimestamp;
          if (e.status !== Status.Scheduled || start > soon || start < Date.now()) continue;
          const at = Math.floor(start / 1000);
          if (db.get('SELECT starts_at FROM events_reminded WHERE guild_id = ? AND event_id = ?', guildId, e.id)?.starts_at === at) continue;
          db.run('INSERT INTO events_reminded (guild_id, event_id, starts_at) VALUES (?, ?, ?) ON CONFLICT(guild_id, event_id) DO UPDATE SET starts_at = excluded.starts_at', guildId, e.id, at);
          await send(guildId, cfg.channel, { content: `${cfg.pingRole ? `<@&${cfg.pingRole}> ` : ''}${fill(cfg.reminder, { name: e.name, when: `<t:${at}:F>`, in: `<t:${at}:R>`, where: e.channelId ? `<#${e.channelId}>` : e.entityMetadata?.location ?? '' })}\nhttps://discord.com/events/${guildId}/${e.id}`, allowedMentions: { roles: cfg.pingRole ? [cfg.pingRole] : [] } });
        }
      },
    }],
  };
};
