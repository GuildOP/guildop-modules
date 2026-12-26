export default ({ fill, z, discord, db, tr, now, v2, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { AuditLogEvent: A, SlashCommandBuilder, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const WATCH = {
    [A.ChannelDelete]: ['channelDelete', { en: 'deleting channels', fr: 'suppression de salons' }],
    [A.RoleDelete]: ['roleDelete', { en: 'deleting roles', fr: 'suppression de rôles' }],
    [A.MemberBanAdd]: ['ban', { en: 'banning members', fr: 'bannissement de membres' }],
    [A.MemberKick]: ['kick', { en: 'kicking members', fr: 'expulsion de membres' }],
    [A.WebhookCreate]: ['webhookCreate', { en: 'creating webhooks', fr: 'création de webhooks' }],
    [A.ChannelCreate]: ['channelCreate', { en: 'creating channels', fr: 'création de salons' }],
    [A.RoleCreate]: ['roleCreate', { en: 'creating roles', fr: 'création de rôles' }],
  };
  const hits = new Map(); // guild:user:action -> times
  const stopped = new Map(); // guild:user -> last punishment

  const trusted = (guild, member, userId, cfg) => userId === guild.ownerId || userId === guild.client.user.id
    || cfg.trustedUsers.split(/\s+/).includes(userId) || !!member && cfg.trustedRoles.some((r) => member.roles.cache.has(r));
  const alert = (guild, cfg, text) => {
    const card = v2.msg(v2.card({ color: 0xf23f43, parts: [v2.text(`## 🛡️ ${T('Server protection', 'Protection du serveur')}\n${text}\n-# <t:${now()}:f>`)] }));
    return Promise.all([send(guild.id, cfg.alertChannel, card), guild.fetchOwner().then((o) => o.send(card)).catch(() => {})]);
  };

  const canTouch = (r, guild) => r.id !== guild.id && r.editable && !r.managed;
  const locked = (member) => member.roles.cache.filter((r) => r.id !== member.guild.id && !canTouch(r, member.guild)).map((r) => r.id);
  async function quarantine(member, cfg, reason, byId) {
    if (!cfg.quarantineRole || !member.guild.roles.cache.has(cfg.quarantineRole)) throw new Error(T('Create the quarantine role first.', "Crée d'abord le rôle de quarantaine."));
    const roles = member.roles.cache.filter((r) => canTouch(r, member.guild) && r.id !== cfg.quarantineRole).map((r) => r.id);
    // A second quarantine must not overwrite the roles saved by the first one.
    db.run('INSERT OR IGNORE INTO antinuke_quarantine (guild_id, user_id, roles, reason, by_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', member.guild.id, member.id, JSON.stringify(roles), reason.slice(0, 300), byId, now());
    await member.roles.set([...locked(member), cfg.quarantineRole], reason.slice(0, 400));
  }
  async function release(member, reason) {
    const row = db.get('SELECT roles FROM antinuke_quarantine WHERE guild_id = ? AND user_id = ?', member.guild.id, member.id);
    if (!row) return false;
    const back = JSON.parse(row.roles).filter((id) => member.guild.roles.cache.get(id)?.editable);
    await member.roles.set([...locked(member), ...back], reason);
    db.run('DELETE FROM antinuke_quarantine WHERE guild_id = ? AND user_id = ?', member.guild.id, member.id);
    return true;
  }

  async function punish(guild, member, cfg, what, count) {
    const reason = `${T('Anti-nuke', 'Anti-nuke')}: ${what} (${count})`;
    let done;
    try {
      if (cfg.punishment === 'ban') { await guild.members.ban(member, { reason }); done = T('banned', 'banni'); }
      else if (cfg.punishment === 'kick') { await member.kick(reason); done = T('kicked', 'expulsé'); }
      else if (cfg.punishment === 'quarantine' && cfg.quarantineRole && !member.user.bot) { await quarantine(member, cfg, reason, guild.client.user.id); done = T('quarantined', 'mis en quarantaine'); }
      else { await member.roles.set(locked(member), reason); done = T('roles removed', 'rôles retirés'); }
    } catch (e) {
      done = `⚠️ ${T('NOT stopped, act now', 'PAS arrêté, agis maintenant')} (${e.message})`;
    }
    await alert(guild, cfg, `${member} (\`${member.user.username}\`): ${what}, **${count}** ${T('in', 'en')} ${cfg.seconds} s.\n**${T('Result', 'Résultat')}:** ${done}`);
  }

  const num = (def, max) => z.number().int().min(1).max(max).default(def);
  const LIMITS = [['channelDelete', 3, 50, 'Channels deleted', 'Salons supprimés'], ['roleDelete', 3, 50, 'Roles deleted', 'Rôles supprimés'], ['ban', 5, 100, 'Bans', 'Bannissements'], ['kick', 5, 100, 'Kicks', 'Expulsions'], ['webhookCreate', 3, 50, 'Webhooks created', 'Webhooks créés'], ['channelCreate', 10, 100, 'Channels created', 'Salons créés'], ['roleCreate', 10, 100, 'Roles created', 'Rôles créés']];

  return {
    schema: z.object({
      alertChannel: snowflake.nullable().default(null),
      punishment: z.enum(['quarantine', 'strip', 'kick', 'ban']).default('quarantine'),
      quarantineRole: snowflake.nullable().default(null),
      trustedRoles: z.array(snowflake).max(10).default([]),
      trustedUsers: z.string().max(1100).regex(/^[\d\s]*$/).default(''),
      blockBots: z.boolean().default(true),
      seconds: z.number().int().min(10).max(600).default(60),
      ...Object.fromEntries(LIMITS.map(([k, d, max]) => [k, num(d, max)])),
    }),
    fields: [
      { key: 'alertChannel', type: 'channel', label: { en: 'Alert channel (the owner also gets a message)', fr: 'Salon des alertes (le propriétaire reçoit aussi un message)' } },
      { key: 'punishment', type: 'select', label: { en: 'What to do with the attacker', fr: "Que faire de l'attaquant" }, options: [{ value: 'quarantine', label: { en: 'Quarantine (roles kept aside)', fr: 'Quarantaine (rôles mis de côté)' } }, { value: 'strip', label: { en: 'Remove all roles', fr: 'Retirer tous les rôles' } }, { value: 'kick', label: { en: 'Kick', fr: 'Expulser' } }, { value: 'ban', label: { en: 'Ban', fr: 'Bannir' } }] },
      { key: 'quarantineRole', type: 'role', label: { en: 'Quarantine role', fr: 'Rôle de quarantaine' }, help: { en: 'The button above creates it.', fr: 'Le bouton ci-dessus le crée.' } },
      { key: 'blockBots', type: 'bool', label: { en: 'Kick bots added by someone who is not trusted', fr: "Expulser les bots ajoutés par quelqu'un qui n'est pas de confiance" } },
      { type: 'group', label: { en: 'Trusted', fr: 'Confiance' }, help: { en: 'Never stopped. Keep this list very short: these accounts are what an attacker steals.', fr: 'Jamais arrêtés. Garde cette liste très courte : ce sont ces comptes qu\'un attaquant vole.' } },
      { key: 'trustedRoles', type: 'roles', label: { en: 'Trusted roles', fr: 'Rôles de confiance' } },
      { key: 'trustedUsers', type: 'textarea', label: { en: 'Trusted user IDs, one per line', fr: 'Identifiants de confiance, un par ligne' } },
      { type: 'group', label: { en: 'Limits', fr: 'Limites' }, help: { en: 'One person doing more than this is stopped.', fr: 'Une personne qui dépasse ces nombres est arrêtée.' } },
      { key: 'seconds', type: 'number', label: { en: 'Time window (seconds)', fr: 'Période (secondes)' } },
      ...LIMITS.map(([key, , , en, fr]) => ({ key, type: 'number', label: { en, fr } })),
    ],
    actions: [{
      key: 'role',
      label: { en: 'Create the quarantine role', fr: 'Créer le rôle de quarantaine' },
      help: { en: 'Creates a role that sees no channel, and applies it to every channel. Safe to run again.', fr: 'Crée un rôle qui ne voit aucun salon, et l\'applique partout. Sans risque si tu le relances.' },
      async run({ cfg, guild }) {
        const role = guild.roles.cache.get(cfg.quarantineRole) ?? guild.roles.cache.find((r) => r.name === 'Quarantine') ?? await guild.roles.create({ name: 'Quarantine', permissions: [], color: 0x4e5058 });
        let failed = 0;
        for (const ch of guild.channels.cache.values()) if (!ch.isThread()) await ch.permissionOverwrites.edit(role, { ViewChannel: false, SendMessages: false, Connect: false }).catch(() => { failed++; });
        return { message: fill(T('Role ready: pick "{name}" in the settings and save.', 'Rôle prêt : choisis « {name} » dans les réglages et enregistre.'), { name: role.name }) + (failed ? ` ${fill(T('{n} channels refused.', '{n} salons ont refusé.'), { n: failed })}` : '') };
      },
    }],
    userData: [{ table: 'antinuke_quarantine', column: 'user_id', onDelete: 'keep', hide: ['by_id'], label: { en: 'Quarantine: your roles and the reason', fr: 'Quarantaine : tes rôles et la raison' }, keep: { en: 'the safety of the community', fr: 'la sécurité de la communauté' } }],
    tables: ['antinuke_quarantine'],
    migrations: ['CREATE TABLE antinuke_quarantine (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, roles TEXT NOT NULL, reason TEXT NOT NULL, by_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (guild_id, user_id));'],
    events: {
      async guildAuditLogEntryCreate({ cfg }, entry, guild) {
        const by = entry.executorId;
        if (!by) return;
        const fetch = async (id) => guild.members.cache.get(id) ?? guild.members.fetch(id).catch(() => null);
        if (entry.action === A.BotAdd) {
          if (!cfg.blockBots) return;
          const [adder, bot] = [await fetch(by), await fetch(entry.targetId)];
          if (!bot || bot.id === guild.client.user.id || trusted(guild, adder, by, cfg)) return;
          const ok = await bot.kick(T('Added by someone who is not trusted', "Ajouté par quelqu'un qui n'est pas de confiance")).then(() => true, () => false);
          return alert(guild, cfg, `<@${by}> ${T('added the bot', 'a ajouté le bot')} \`${bot.user.username}\`. ${ok ? T('It was kicked.', 'Il a été expulsé.') : `⚠️ ${T('It could NOT be kicked.', "Il n'a PAS pu être expulsé.")}`}`);
        }
        const watch = WATCH[entry.action];
        if (!watch) return;
        const member = await fetch(by);
        if (!member || trusted(guild, member, by, cfg)) return;
        const t = Date.now();
        const key = `${guild.id}:${by}:${watch[0]}`;
        const times = [...(hits.get(key) ?? []).filter((x) => t - x < cfg.seconds * 1000), t];
        hits.set(key, times);
        if (hits.size > 5000) for (const [k, v] of hits) if (t - v.at(-1) > 600_000) hits.delete(k);
        if (times.length <= cfg[watch[0]] || t - (stopped.get(`${guild.id}:${by}`) ?? 0) < cfg.seconds * 1000) return;
        stopped.set(`${guild.id}:${by}`, t);
        await punish(guild, member, cfg, tr(watch[1]), times.length);
      },
      // Leaving and coming back does not lift a quarantine.
      async guildMemberAdd({ cfg, guildId }, member) {
        if (cfg.quarantineRole && db.get('SELECT 1 FROM antinuke_quarantine WHERE guild_id = ? AND user_id = ?', guildId, member.id)) await member.roles.add(cfg.quarantineRole).catch(() => {});
      },
    },
    commands: [
      {
        data: new SlashCommandBuilder().setName('quarantine').setDescription('Isolate a member: roles set aside, no channel visible').setDescriptionLocalizations({ fr: 'Isoler un membre : rôles mis de côté, aucun salon visible' })
          .addUserOption((o) => o.setName('user').setDescription('Member').setDescriptionLocalizations({ fr: 'Membre' }).setRequired(true)).addStringOption((o) => o.setName('reason').setDescription('Reason').setDescriptionLocalizations({ fr: 'Raison' }).setMaxLength(300))
          .setDefaultMemberPermissions(P.BanMembers).setContexts(0),
        async execute(i, { cfg }) {
          const m = i.options.getMember('user');
          const higher = m && i.user.id !== i.guild.ownerId && m.roles.highest.comparePositionTo(i.member.roles.highest) >= 0;
          if (!m || m.id === i.guild.ownerId || m.id === i.client.user.id || m.id === i.user.id || higher) return i.reply({ content: T('You cannot quarantine this member.', 'Tu ne peux pas mettre ce membre en quarantaine.'), flags: 64 });
          await i.deferReply({ flags: 64 });
          await quarantine(m, cfg, i.options.getString('reason') ?? T('By hand', 'Manuelle'), i.user.id);
          await i.editReply(`✅ ${m} · ${T('quarantined', 'en quarantaine')}`);
          await send(i.guildId, cfg.alertChannel, { content: `🛡️ ${i.user} → ${m} · ${T('quarantine', 'quarantaine')}`, allowedMentions: { parse: [] } });
        },
      },
      {
        data: new SlashCommandBuilder().setName('release').setDescription('End a quarantine and give the roles back').setDescriptionLocalizations({ fr: 'Terminer une quarantaine et rendre les rôles' })
          .addUserOption((o) => o.setName('user').setDescription('Member').setDescriptionLocalizations({ fr: 'Membre' }).setRequired(true)).setDefaultMemberPermissions(P.BanMembers).setContexts(0),
        async execute(i, { cfg }) {
          const m = i.options.getMember('user');
          if (m?.id === i.user.id) return i.reply({ content: T('You cannot release yourself.', 'Tu ne peux pas te libérer toi-même.'), flags: 64 });
          await i.deferReply({ flags: 64 });
          const ok = m && await release(m, `${i.user.username}`);
          await i.editReply(ok ? `✅ ${m} · ${T('released', 'libéré')}` : T('This member is not in quarantine.', "Ce membre n'est pas en quarantaine."));
          if (ok) await send(i.guildId, cfg.alertChannel, { content: `🛡️ ${i.user} → ${m} · ${T('released', 'libéré')}`, allowedMentions: { parse: [] } });
        },
      },
    ],
  };
};
