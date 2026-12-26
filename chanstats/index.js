export default ({ z, discord, client, db, tr, fill, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { ChannelType, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const COUNT = {
    members: (g) => g.memberCount,
    humans: (g) => g.memberCount - g.members.cache.filter((m) => m.user.bot).size,
    bots: (g) => g.members.cache.filter((m) => m.user.bot).size,
    boosts: (g) => g.premiumSubscriptionCount ?? 0,
    channels: (g) => g.channels.cache.filter((c) => !c.isThread() && c.type !== ChannelType.GuildCategory).size,
    roles: (g) => g.roles.cache.size - 1,
    voice: (g) => g.voiceStates.cache.filter((v) => v.channelId).size,
    role: (g, c) => g.roles.cache.get(c.role)?.members.size ?? 0,
  };
  const nameOf = (g, c) => fill(c.name, { n: COUNT[c.type](g, c).toLocaleString(tr({ en: 'en-CA', fr: 'fr-CA' })) }).slice(0, 100);
  const saved = (guildId) => new Map(db.all('SELECT key, channel_id FROM chanstats WHERE guild_id = ?', guildId).map((r) => [r.key, r.channel_id]));

  return {
    schema: z.object({
      category: snowflake.nullable().default(null),
      counters: z.array(z.object({ key: z.string().regex(/^[a-z0-9]{2,12}$/), type: z.enum(Object.keys(COUNT)), name: z.string().trim().min(1).max(80), role: snowflake.nullable().default(null) })).max(10)
        .default([{ key: 'members', type: 'members', name: '👥 Members: {n}', role: null }]),
    }),
    fields: [
      { key: 'category', type: 'category', label: { en: 'Category for the counters (empty = top of the server)', fr: 'Catégorie des compteurs (vide = haut du serveur)' } },
      { key: 'counters', type: 'list', idKey: 'key', itemLabel: 'name', max: 10, label: { en: 'Counters', fr: 'Compteurs' }, addLabel: { en: 'Add a counter', fr: 'Ajouter un compteur' }, blank: { type: 'members', name: '👥 {n}', role: null },
        fields: [
          { key: 'type', type: 'select', label: { en: 'What to count', fr: 'Quoi compter' }, options: [{ value: 'members', label: { en: 'All members', fr: 'Tous les membres' } }, { value: 'humans', label: { en: 'Members without bots', fr: 'Membres sans les bots' } }, { value: 'bots', label: { en: 'Bots', fr: 'Bots' } }, { value: 'boosts', label: { en: 'Boosts', fr: 'Boosts' } }, { value: 'voice', label: { en: 'People in voice', fr: 'Personnes en vocal' } }, { value: 'channels', label: { en: 'Channels', fr: 'Salons' } }, { value: 'roles', label: { en: 'Roles', fr: 'Rôles' } }, { value: 'role', label: { en: 'Members with a role', fr: 'Membres avec un rôle' } }] },
          { key: 'name', type: 'text', label: { en: 'Channel name ({n} = the number)', fr: 'Nom du salon ({n} = le nombre)' } },
          { key: 'role', type: 'role', label: { en: 'Role (for "Members with a role")', fr: 'Rôle (pour « Membres avec un rôle »)' } },
        ] },
    ],
    actions: [{
      key: 'create',
      label: { en: 'Create or repair the counters', fr: 'Créer ou réparer les compteurs' },
      help: { en: 'One locked voice channel per counter. Counters you removed from the list are deleted. Names refresh every 10 minutes (Discord limit).', fr: 'Un salon vocal verrouillé par compteur. Ceux retirés de la liste sont supprimés. Les noms se mettent à jour toutes les 10 minutes (limite de Discord).' },
      async run({ cfg, guild, guildId }) {
        const old = saved(guildId);
        for (const [key, id] of old) if (!cfg.counters.some((c) => c.key === key)) { await guild.channels.cache.get(id)?.delete().catch(() => {}); db.run('DELETE FROM chanstats WHERE guild_id = ? AND key = ?', guildId, key); }
        for (const c of cfg.counters) {
          if (guild.channels.cache.has(old.get(c.key))) continue;
          const ch = await guild.channels.create({ name: nameOf(guild, c), type: ChannelType.GuildVoice, parent: cfg.category, position: 0, permissionOverwrites: [{ id: guild.roles.everyone.id, deny: [P.Connect] }, { id: guild.members.me.id, allow: [P.Connect, P.ManageChannels, P.ViewChannel] }] });
          db.run('INSERT OR REPLACE INTO chanstats (guild_id, key, channel_id) VALUES (?, ?, ?)', guildId, c.key, ch.id);
        }
      },
    }],
    tables: ['chanstats'],
    migrations: ['CREATE TABLE chanstats (guild_id TEXT NOT NULL, key TEXT NOT NULL, channel_id TEXT NOT NULL, PRIMARY KEY (guild_id, key));'],
    jobs: [{
      every: 10 * 60_000,
      async run({ cfg, guildId }) {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return;
        const ids = saved(guildId);
        for (const c of cfg.counters) {
          const ch = guild.channels.cache.get(ids.get(c.key));
          if (ch && ch.name !== nameOf(guild, c)) await ch.setName(nameOf(guild, c)).catch(() => {});
        }
      },
    }],
  };
};
