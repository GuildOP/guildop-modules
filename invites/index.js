export default ({ z, discord, client, db, tr, now, v2, fill, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { SlashCommandBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const cache = new Map(); // guild -> Map(code -> { uses, inviter })

  // Discord does not say which invite someone used: compare the counters before and after.
  const read = async (guild) => new Map((await guild.invites.fetch()).map((v) => [v.code, { uses: v.uses ?? 0, inviter: v.inviterId }]));
  const count = (g, u) => db.get('SELECT COUNT(*) AS total, SUM(left_at IS NULL AND NOT fake) AS good, SUM(left_at IS NOT NULL) AS gone, SUM(fake) AS fake FROM invites WHERE guild_id = ? AND inviter_id = ?', g, u);
  const top = (g) => db.all('SELECT inviter_id, COUNT(*) AS n FROM invites WHERE guild_id = ? AND left_at IS NULL AND NOT fake AND inviter_id IS NOT NULL AND inviter_id != ? GROUP BY inviter_id ORDER BY n DESC LIMIT 10', g, '0');
  const board = (guildId) => v2.msg(v2.card({ color: 0x5865f2, parts: [v2.text(`## 📨 ${T('Best recruiters', 'Meilleurs recruteurs')}\n${top(guildId).map((r, n) => `**${n + 1}.** <@${r.inviter_id}> · ${r.n}`).join('\n') || '—'}`), v2.text(`-# ${T('Updated', 'Mis à jour')} <t:${now()}:R>`)] }));

  return {
    schema: z.object({
      channel: snowflake.nullable().default(null),
      message: z.string().max(500).default(() => tr({ en: '👋 {user} joined, invited by {inviter} ({count} invites).' })),
      unknown: z.string().max(500).default(() => tr({ en: '👋 {user} joined. I could not tell who invited them.' })),
      fakeDays: z.number().int().min(0).max(90).default(3),
      rewards: z.array(z.object({ level: z.number().int().min(1).max(10000), roleId: snowflake })).max(20).default([]),
    }),
    fields: [
      { key: 'channel', type: 'channel', label: { en: 'Channel that says who invited whom', fr: 'Salon qui dit qui a invité qui' } },
      { key: 'message', type: 'textarea', label: { en: 'Message', fr: 'Message' }, help: { en: '{user} {inviter} {count} {code} {members}', fr: '{user} {inviter} {count} {code} {members}' } },
      { key: 'unknown', type: 'textarea', label: { en: 'Message when the invite is unknown', fr: "Message quand l'invitation est inconnue" } },
      { key: 'fakeDays', type: 'number', label: { en: 'Accounts younger than this do not count (days)', fr: 'Les comptes plus jeunes ne comptent pas (jours)' } },
      { key: 'rewards', type: 'rewards', label: { en: 'Roles for a number of invites', fr: "Rôles pour un nombre d'invitations" } },
    ],
    actions: [{
      key: 'create', channel: true, label: { en: 'Make an invite that gives roles', fr: 'Créer une invitation qui donne des rôles' },
      help: { en: 'Whoever joins with this link gets the roles right away.', fr: 'Toute personne qui arrive avec ce lien reçoit les rôles tout de suite.' },
      fields: [
        { key: 'roles', type: 'roles', max: 5, label: { en: 'Roles', fr: 'Rôles' } },
        { key: 'days', type: 'number', unit: 'd', min: 0, max: 30, default: 7, label: { en: 'Works for (0 = forever, 30 days at most)', fr: 'Fonctionne pendant (0 = toujours, 30 jours au maximum)' } },
        { key: 'uses', type: 'number', min: 0, max: 100, default: 0, label: { en: 'Number of people (0 = no limit)', fr: 'Nombre de personnes (0 = aucune limite)' } },
      ],
      async run({ guild, channel, body }) {
        const d = z.object({ roles: z.array(snowflake).min(1).max(5), days: z.coerce.number().int().min(0).max(30), uses: z.coerce.number().int().min(0).max(100) }).safeParse(body);
        if (!d.success) throw new Error(T('Pick 1 to 5 roles, 30 days and 100 uses at most.', 'Choisis de 1 à 5 rôles, 30 jours et 100 utilisations au maximum.'));
        // A link can end up anywhere: it never gives power over the server.
        const strong = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'BanMembers', 'KickMembers', 'ManageWebhooks', 'ModerateMembers', 'ManageMessages'];
        for (const id of d.data.roles) {
          const r = guild.roles.cache.get(id);
          if (!r?.editable) throw new Error(fill(T('I cannot give "{name}". Move my role above it.', 'Je ne peux pas donner « {name} ». Place mon rôle au-dessus.'), { name: r?.name ?? id }));
          if (r.permissions.any(strong)) throw new Error(fill(T('"{name}" has staff permissions: a link must not give it.', '« {name} » a des permissions de staff : un lien ne doit pas le donner.'), { name: r.name }));
        }
        const inv = await guild.invites.create(channel, { roles: d.data.roles, maxAge: d.data.days * 86400, maxUses: d.data.uses, unique: true, reason: 'Invite with roles' });
        return { message: inv.url };
      },
    }, { key: 'board', channel: true, label: { en: 'Post the ranking', fr: 'Publier le classement' }, async run({ guildId, publish }) { await publish(board(guildId)); } }],
    userData: [
      { table: 'invites', column: 'user_id', hide: ['inviter_id'], label: { en: 'Which invite you used to join, and when', fr: "Quelle invitation tu as utilisée pour arriver, et quand" } },
      { table: 'invites', column: 'inviter_id', onDelete: 'anonymize', hide: ['user_id'], label: { en: 'The people who joined with your invites (count)', fr: 'Les arrivées grâce à tes invitations (nombre)' } },
    ],
    tables: ['invites'],
    migrations: [`CREATE TABLE invites (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, inviter_id TEXT, code TEXT, fake INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL, left_at INTEGER, PRIMARY KEY (guild_id, user_id));
      CREATE INDEX invites_by ON invites (guild_id, inviter_id);`],
    events: {
      inviteCreate({ guildId }, inv) { cache.get(guildId)?.set(inv.code, { uses: inv.uses ?? 0, inviter: inv.inviterId }); },
      // Kept a moment: a one-use invite is deleted right when its guest arrives.
      inviteDelete({ guildId }, inv) { const known = cache.get(guildId)?.get(inv.code); if (known) known.deleted = Date.now(); },
      async guildMemberAdd({ cfg, guildId }, m) {
        if (m.user.bot) return;
        const before = cache.get(guildId);
        const after = await read(m.guild).catch(() => null);
        if (after) cache.set(guildId, after);
        let hit = before && after ? [...after].find(([code, v]) => v.uses > (before.get(code)?.uses ?? 0)) : null;
        hit ??= before ? [...before].find(([code, v]) => v.deleted && Date.now() - v.deleted < 10_000 && !after?.has(code)) : null;
        const inviter = hit?.[1].inviter && hit[1].inviter !== m.id ? hit[1].inviter : null;
        const fake = Date.now() - m.user.createdTimestamp < cfg.fakeDays * 86_400_000;
        // Coming back does not count twice for someone else, and lifts the "left" mark.
        db.run(`INSERT INTO invites (guild_id, user_id, inviter_id, code, fake, joined_at) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(guild_id, user_id) DO UPDATE SET left_at = NULL, inviter_id = COALESCE(inviter_id, excluded.inviter_id)`, guildId, m.id, inviter, hit?.[0] ?? null, fake ? 1 : 0, now());
        const n = inviter ? count(guildId, inviter).good ?? 0 : 0;
        const vars = { user: `${m}`, inviter: inviter ? `<@${inviter}>` : '?', count: n, code: hit?.[0] ?? '?', members: m.guild.memberCount };
        await send(guildId, cfg.channel, { content: fill(inviter ? cfg.message : cfg.unknown, vars), allowedMentions: { parse: [] } });
        const roles = cfg.rewards.filter((r) => r.level <= n).map((r) => r.roleId).filter((r) => m.guild.roles.cache.has(r));
        if (roles.length) await m.guild.members.fetch(inviter).then((x) => x.roles.add(roles, 'Invites')).catch(() => {});
      },
      guildMemberRemove({ guildId }, m) { db.run('UPDATE invites SET left_at = ? WHERE guild_id = ? AND user_id = ?', now(), guildId, m.id); },
    },
    jobs: [{
      every: 60_000,
      // Fills the counters after a start. Later runs only happen if that failed.
      async run({ guildId }) { const g = client.guilds.cache.get(guildId); if (g && !cache.has(guildId)) cache.set(guildId, await read(g)); },
    }],
    commands: [{
      data: new SlashCommandBuilder().setName('invites').setDescription('How many people someone invited').setDescriptionLocalizations({ fr: 'Combien de personnes quelqu\'un a invitées' })
        .addUserOption((o) => o.setName('user').setDescription('Member').setDescriptionLocalizations({ fr: 'Membre' })).setContexts(0),
      async execute(i) {
        const u = i.options.getUser('user') ?? i.user;
        const c = count(i.guildId, u.id);
        await i.reply(v2.msg(v2.card({ parts: [v2.section(`### 📨 ${u}\n**${c.good ?? 0}** ${T('invites', 'invitations')}\n-# ${c.total} ${T('joined', 'arrivés')} · ${c.gone ?? 0} ${T('left', 'partis')} · ${c.fake ?? 0} ${T('accounts too recent', 'comptes trop récents')}`, v2.thumb(u.displayAvatarURL({ size: 128 }), T('Avatar', 'Photo de profil')))] })));
      },
    }],
  };
};
