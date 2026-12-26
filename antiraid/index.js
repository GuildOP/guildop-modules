export default ({ fill, z, discord, client, db, tr, now, v2, send, shared = (f) => f }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { ChannelType, PermissionFlagsBits: P, SlashCommandBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const joins = new Map(); // guild -> [{ at, member }]
  const mentions = new Map(); // guild:user -> [{ at, n }]
  const raids = new Map(); // guild -> the raid going on, or the last one: { since, until, joiners: id -> name, msg, paused, ended, by, banned }
  const pings = new Map(); // guild -> [{ at, n }], the mentions of everybody
  const going = (guildId) => { const r = raids.get(guildId); return r && !r.ended ? r : null; };

  const alert = (guildId, cfg, text) => send(guildId, cfg.alertChannel, v2.msg(v2.card({ color: 0xf0b232, parts: [v2.text(`## 🚨 ${T('Raid protection', 'Protection anti-raid')}\n${text}`)] })));

  async function pause(guild, cfg) {
    if (!cfg.pauseInvites || guild.features.includes('INVITES_DISABLED')) return false;
    const ok = await guild.disableInvites(true).then(() => true, () => false);
    // Remembered in the database, so a restart in the middle of a raid still reopens the invites.
    if (ok) db.run('INSERT OR REPLACE INTO antiraid_paused (guild_id, until) VALUES (?, ?)', guild.id, now() + cfg.quietMinutes * 60);
    return ok;
  }
  const act = async (member, action, role, reason) => {
    if (action === 'ban') return member.ban({ reason, deleteMessageSeconds: 3600 }).then(() => true, () => false);
    if (action === 'kick') return member.kick(reason).then(() => true, () => false);
    if (action === 'role') return role ? member.roles.add(role, reason).then(() => true, () => false) : false;
    return true;
  };
  // One message per raid, kept up to date: how many came, who, and the buttons.
  const raidCard = shared((raid, cfg) => {
    const names = [...raid.joiners].slice(-10).map(([id, name]) => `<@${id}> · \`${name}\``).join('\n');
    const n = raid.joiners.size;
    const buttons = [
      raid.ended ? null : v2.button('antiraid:end', T('The raid is over', 'Le raid est terminé'), 'success', '✅'),
      cfg.raidAction === 'ban' || raid.banned != null || !n ? null : v2.button('antiraid:ban', fill(T('Ban these {n}', 'Bannir ces {n}'), { n }), 'danger', '🔨'),
    ].filter(Boolean);
    return v2.msg(v2.card({ color: raid.ended ? 0x23a559 : 0xf23f43, parts: [
      raid.ended ? null : cfg.pingRoles.length ? v2.text(cfg.pingRoles.map((r) => `<@&${r}>`).join(' ')) : null,
      v2.text(raid.ended ? `## ✅ ${T('Raid over', 'Raid terminé')}` : `## 🚨 ${T('Raid in progress', 'Raid en cours')}`),
      v2.text([
        `**${T('Arrivals', 'Arrivées')}** ${n} · <t:${Math.floor(raid.since / 1000)}:R>`,
        `**${T('Action', 'Action')}** ${tr(RAID.find((r) => r.value === cfg.raidAction).label)}`,
        raid.paused ? (raid.ended ? T('Invites are open again.', 'Les invitations sont rouvertes.') : T('Invites are paused.', 'Les invitations sont suspendues.')) : null,
        raid.ended ? (raid.by ? `${T('Ended by', 'Terminé par')} <@${raid.by}>` : T('Calm is back.', 'Le calme est revenu.')) : null,
        raid.banned != null ? `🔨 ${fill(T('{n} banned', '{n} bannis'), { n: raid.banned })}` : null,
      ].filter(Boolean).join('\n')),
      n ? v2.text(`**${T('Last arrivals', 'Dernières arrivées')}**\n${names}`) : null,
      buttons.length ? v2.row(buttons) : null,
    ] }), { roles: raid.msg ? [] : cfg.pingRoles });
  });
  // Edited every five seconds at most while people pour in.
  async function show(guildId, raid, cfg, at_once = false) {
    if (!at_once && Date.now() - (raid.shown ?? 0) < 5000) return;
    raid.shown = Date.now(); raid.drawn = raid.joiners.size;
    if (raid.msg) await raid.msg.edit(raidCard(raid, cfg)).catch(() => {});
    else raid.msg = await send(guildId, cfg.alertChannel, raidCard(raid, cfg));
  }
  async function reopen(guild) {
    await guild.disableInvites(false);
    db.run('DELETE FROM antiraid_paused WHERE guild_id = ?', guild.id);
  }
  async function endRaid(guild, raid, cfg, by = null) {
    raid.ended = Date.now(); raid.by = by;
    if (raid.paused) await reopen(guild).catch(() => { raid.paused = false; });
    await show(guild.id, raid, cfg, true);
  }

  // ---- Closing the whole server ----------------------------------------------
  // What a lock takes from @everyone. The rules from before are kept in the database and come back as they were.
  const LOCKED = ['SendMessages', 'SendMessagesInThreads', 'AddReactions', 'CreatePublicThreads', 'CreatePrivateThreads'];
  async function lock(guild, cfg, reason) {
    const everyone = guild.roles.everyone;
    let n = 0;
    for (const c of guild.channels.cache.values()) {
      // The alert channel stays open: the bot and the staff need it.
      if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type) || c.id === cfg.alertChannel || !c.permissionsFor(everyone)?.has(P.SendMessages)) continue;
      if (db.get('SELECT 1 FROM antiraid_locks WHERE channel_id = ?', c.id)) continue;
      const o = c.permissionOverwrites.cache.get(everyone.id);
      const before = Object.fromEntries(LOCKED.map((f) => [f, o?.allow.has(P[f]) ? true : o?.deny.has(P[f]) ? false : null]));
      // Written first: a stop in the middle can still be undone.
      db.run('INSERT INTO antiraid_locks (channel_id, guild_id, before) VALUES (?, ?, ?)', c.id, guild.id, JSON.stringify(before));
      try { await c.permissionOverwrites.edit(everyone, Object.fromEntries(LOCKED.map((f) => [f, false])), { reason }); n++; } catch { db.run('DELETE FROM antiraid_locks WHERE channel_id = ?', c.id); }
    }
    return n;
  }
  async function unlock(guild, reason) {
    let n = 0;
    for (const row of db.all('SELECT channel_id, before FROM antiraid_locks WHERE guild_id = ?', guild.id)) {
      const c = guild.channels.cache.get(row.channel_id);
      try { await c?.permissionOverwrites.edit(guild.roles.everyone, JSON.parse(row.before), { reason }); } catch { continue; } // kept, to try again
      db.run('DELETE FROM antiraid_locks WHERE channel_id = ?', row.channel_id);
      if (c) n++;
    }
    return n;
  }
  const lockCard = shared((cfg, n, why) => v2.msg(v2.card({ color: 0xf23f43, parts: [
    cfg.pingRoles.length ? v2.text(cfg.pingRoles.map((r) => `<@&${r}>`).join(' ')) : null,
    v2.text(`## 🔒 ${T('Server locked', 'Serveur verrouillé')}\n${why}\n${fill(T('{n} channels are closed to members.', '{n} salons sont fermés aux membres.'), { n })}`),
    v2.row(v2.button('antiraid:unlock', T('Open the server', 'Rouvrir le serveur'), 'success', '🔓')),
  ] }), { roles: cfg.pingRoles }));

  // ---- Suspicious accounts -----------------------------------------------------
  // Points from what everyone can see of an account. No single sign is proof: the limit is up to the admin.
  const INVITE = /discord\.gg|discord(?:app)?\.com\/invite|\.gg\//i;
  const BAIT = /nitro|giveaway|airdrop|crypto|free\s?(?:gift|robux)|steam\s?gift|official|support|moderator|\badmin\b/i;
  function suspicion(user) {
    const days = (Date.now() - user.createdTimestamp) / 86_400_000;
    const names = [user.username, user.globalName].filter(Boolean);
    const signs = [
      days < 1 ? [40, T('created today', "créé aujourd'hui")] : days < 7 ? [25, T('less than a week old', "moins d'une semaine")] : days < 30 ? [10, T('less than a month old', "moins d'un mois")] : days >= 365 ? [-10] : null,
      user.avatar ? null : [15, T('no picture', "pas d'image")],
      user.flags?.bitfield ? [-10] : null,
      names.some((n) => INVITE.test(n)) ? [40, T('an invite in the name', 'une invitation dans le nom')] : null,
      names.some((n) => BAIT.test(n)) ? [15, T('a name used in scams', 'un nom utilisé par les arnaques')] : null,
      /\d{4,}$/.test(user.username) ? [10, T('a name ending in numbers', 'un nom qui finit par des chiffres')] : null,
      names.some((n) => n.replace(/[\p{L}\p{N}\s]/gu, '').length > n.length / 2) ? [10, T('a name full of symbols', 'un nom plein de symboles')] : null,
    ].filter(Boolean);
    return { score: Math.max(0, signs.reduce((a, [p]) => a + p, 0)), why: signs.filter(([p]) => p > 0).map(([, w]) => w).join(', ') };
  }
  const ARRIVAL = [{ value: 'alert', label: { en: 'Only alert', fr: 'Seulement alerter' } }, { value: 'kick', label: { en: 'Kick', fr: 'Expulser' } }, { value: 'role', label: { en: 'Give a role', fr: 'Donner un rôle' } }];

  const RAID = [{ value: 'none', label: { en: 'Only alert', fr: 'Seulement alerter' } }, { value: 'kick', label: { en: 'Kick', fr: 'Expulser' } }, { value: 'ban', label: { en: 'Ban', fr: 'Bannir' } }];

  return {
    schema: z.object({
      alertChannel: snowflake.nullable().default(null),
      pingRoles: z.array(snowflake).max(10).default([]),
      joinCount: z.number().int().min(3).max(100).default(10),
      joinSeconds: z.number().int().min(5).max(300).default(10),
      raidAction: z.enum(['none', 'kick', 'ban']).default('kick'),
      pauseInvites: z.boolean().default(true),
      quietMinutes: z.number().int().min(1).max(120).default(5),
      ageDays: z.number().int().min(0).max(90).default(0),
      ageAction: z.enum(['alert', 'kick', 'role']).default('alert'),
      ageRole: snowflake.nullable().default(null),
      mentionCount: z.number().int().min(0).max(500).default(30),
      mentionSeconds: z.number().int().min(5).max(300).default(30),
      scoreLimit: z.number().int().min(0).max(100).default(0),
      scoreAction: z.enum(['alert', 'kick', 'role']).default('alert'),
      scoreRole: snowflake.nullable().default(null),
      lockCount: z.number().int().min(0).max(1000).default(0),
    }),
    fields: [
      { key: 'alertChannel', type: 'channel', label: { en: 'Alert channel', fr: 'Salon des alertes' } },
      { key: 'pingRoles', type: 'roles', label: { en: 'Roles to ping when a raid starts', fr: "Rôles à mentionner au début d'un raid" } },
      { type: 'group', label: { en: 'Join raids', fr: "Raids d'arrivées" } },
      { key: 'joinCount', type: 'number', label: { en: 'Arrivals that make a raid', fr: 'Arrivées qui font un raid' } },
      { key: 'joinSeconds', type: 'number', label: { en: 'Within (seconds)', fr: 'En (secondes)' } },
      { key: 'raidAction', type: 'select', label: { en: 'What to do with the raiders', fr: 'Que faire des attaquants' }, options: RAID },
      { key: 'pauseInvites', type: 'bool', label: { en: 'Pause invites during the raid', fr: 'Suspendre les invitations pendant le raid' } },
      { key: 'quietMinutes', type: 'number', label: { en: 'Quiet minutes before the raid is over', fr: 'Minutes de calme avant la fin du raid' } },
      { type: 'group', label: { en: 'New accounts', fr: 'Comptes récents' } },
      { key: 'ageDays', type: 'number', label: { en: 'Act on accounts younger than (days, 0 = off)', fr: 'Agir sur les comptes plus jeunes que (jours, 0 = désactivé)' } },
      { key: 'ageAction', type: 'select', label: { en: 'Action', fr: 'Action' }, options: ARRIVAL },
      { key: 'ageRole', type: 'role', label: { en: 'Role to give', fr: 'Rôle à donner' } },
      { type: 'group', label: { en: 'Suspicious accounts', fr: 'Comptes suspects' }, help: { en: 'Points for each sign: a new account, no picture, an invite or a scam word in the name. A new account without a picture has about 55.', fr: "Des points pour chaque signe : compte récent, pas d'image, invitation ou mot d'arnaque dans le nom. Un compte neuf sans image en a environ 55." } },
      { key: 'scoreLimit', type: 'number', label: { en: 'Act from this many points (0 = off, 50 is a good start)', fr: 'Agir à partir de ce nombre de points (0 = désactivé, 50 est un bon début)' } },
      { key: 'scoreAction', type: 'select', label: { en: 'Action', fr: 'Action' }, options: ARRIVAL },
      { key: 'scoreRole', type: 'role', label: { en: 'Role to give', fr: 'Rôle à donner' } },
      { type: 'group', label: { en: 'Mass mentions', fr: 'Mentions en masse' } },
      { key: 'mentionCount', type: 'number', label: { en: 'Mentions by one member (0 = off)', fr: 'Mentions par un membre (0 = désactivé)' } },
      { key: 'mentionSeconds', type: 'number', label: { en: 'Within (seconds)', fr: 'En (secondes)' } },
      { key: 'lockCount', type: 'number', label: { en: 'Mentions by everyone together that lock the server (0 = off)', fr: 'Mentions de tout le monde ensemble qui verrouillent le serveur (0 = désactivé)' }, help: { en: 'For raids with many accounts. @everyone counts as 20, the staff does not count. A button in the alert opens the server again.', fr: "Pour les raids à plusieurs comptes. @everyone compte pour 20, l'équipe ne compte pas. Un bouton dans l'alerte rouvre le serveur." } },
    ],
    actions: [{
      key: 'open', label: { en: 'Raid over: reopen the invites', fr: 'Raid terminé : rouvrir les invitations' },
      async run({ guild, guildId, cfg }) { const raid = going(guildId); if (raid) await endRaid(guild, raid, cfg); await reopen(guild); },
    }, {
      key: 'unlock', label: { en: 'Open the server again', fr: 'Rouvrir le serveur' },
      help: { en: 'After a lock: gives every channel its own rules back.', fr: 'Après un verrouillage : redonne à chaque salon ses propres règles.' },
      async run({ guild }) { const n = await unlock(guild, 'Panel'); return { message: fill(T('{n} channels opened.', '{n} salons rouverts.'), { n }) }; },
    }],
    memberLanguage: true,
    tables: ['antiraid_paused', 'antiraid_locks'],
    migrations: ['CREATE TABLE antiraid_paused (guild_id TEXT PRIMARY KEY, until INTEGER NOT NULL);', 'CREATE TABLE antiraid_locks (channel_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, before TEXT NOT NULL);'],
    onErase(userId) { for (const r of raids.values()) r.joiners.delete(userId); },
    commands: [{
      data: new SlashCommandBuilder().setName('lockdown').setDescription('Close the whole server to members, or open it again').setDescriptionLocalizations({ fr: 'Fermer tout le serveur aux membres, ou le rouvrir' })
        .setDefaultMemberPermissions(P.ManageChannels).setContexts(0)
        .addStringOption((o) => o.setName('action').setDescription('What to do').setDescriptionLocalizations({ fr: 'Quoi faire' }).setRequired(true).addChoices({ name: 'Close', value: 'close', name_localizations: { fr: 'Fermer' } }, { name: 'Open', value: 'open', name_localizations: { fr: 'Rouvrir' } })),
      async execute(i, { cfg }) {
        await i.deferReply({ flags: 64 });
        if (i.options.getString('action') === 'open') { const n = await unlock(i.guild, i.user.username); return i.editReply(n ? fill(T('🔓 {n} channels opened.', '🔓 {n} salons rouverts.'), { n }) : T('Nothing was locked.', "Rien n'était verrouillé.")); }
        const n = await lock(i.guild, cfg, i.user.username);
        if (n) await send(i.guildId, cfg.alertChannel, lockCard(cfg, n, `${i.user}`));
        return i.editReply(n ? fill(T('🔒 {n} channels closed.', '🔒 {n} salons fermés.'), { n }) : T('There is no channel to close.', "Il n'y a aucun salon à fermer."));
      },
    }],
    async interactions(i, { cfg, args: [what] }) {
      const no = (text) => i.reply({ content: text, flags: 64 });
      const need = { end: P.ManageGuild, ban: P.BanMembers, unlock: P.ManageChannels }[what];
      if (!need) return;
      if (!i.member.permissions.has(need)) return no(T('You do not have the permission for that.', "Tu n'as pas la permission pour ça."));
      const raid = raids.get(i.guildId);
      if (what === 'unlock') {
        await i.deferReply({ flags: 64 });
        const n = await unlock(i.guild, i.user.username);
        await i.message.edit(shared(() => v2.msg(v2.card({ color: 0x23a559, parts: [v2.text(`## 🔓 ${T('Server open', 'Serveur rouvert')}\n<@${i.user.id}>`)] })))()).catch(() => {});
        return i.editReply(fill(T('{n} channels opened.', '{n} salons rouverts.'), { n }));
      }
      if (what === 'end') {
        await i.deferUpdate();
        // After a restart the raid is forgotten, but paused invites are not.
        if (raid && !raid.ended) return endRaid(i.guild, raid, cfg, i.user.id);
        if (db.get('SELECT 1 FROM antiraid_paused WHERE guild_id = ?', i.guildId)) await reopen(i.guild);
        return i.followUp({ content: T('No raid is going on. Invites are open.', "Aucun raid en cours. Les invitations sont ouvertes."), flags: 64 });
      }
      if (!raid?.joiners.size || raid.banned != null) return no(T('This list is gone: the bot restarted, or they are banned already.', "Cette liste n'existe plus : le bot a redémarré, ou ils sont déjà bannis."));
      await i.deferReply({ flags: 64 });
      raid.banned = 0; // a second press finds it taken
      const ids = [...raid.joiners.keys()];
      let failed = false;
      for (let n = 0; n < ids.length; n += 200) { // Discord takes 200 at a time
        const r = await i.guild.members.bulkBan(ids.slice(n, n + 200), { reason: `Raid, ${i.user.username}`, deleteMessageSeconds: 3600 }).catch(() => null);
        if (!r) { failed = true; break; }
        raid.banned += r.bannedUsers.length;
      }
      const count = raid.banned;
      if (failed && !count) raid.banned = null; // nobody was banned: the button stays
      await show(i.guildId, raid, cfg, true);
      return i.editReply(failed ? fill(T('{count} of {n} banned, then Discord refused. I need Ban Members and Manage Server.', '{count} bannis sur {n}, puis Discord a refusé. Il me faut Bannir des membres et Gérer le serveur.'), { count, n: ids.length }) : fill(T('{count} of {n} banned.', '{count} bannis sur {n}.'), { count, n: ids.length }));
    },
    events: {
      async guildMemberAdd({ cfg, guildId }, member) {
        if (member.user.bot) return;
        const t = Date.now();
        const list = [...(joins.get(guildId) ?? []).filter((j) => t - j.at < cfg.joinSeconds * 1000), { at: t, member }];
        joins.set(guildId, list);
        let raid = going(guildId);
        const ongoing = !!raid && raid.until > t;
        if (ongoing || list.length >= cfg.joinCount) {
          if (!ongoing) { if (raid) raid.ended = t; raid = { since: list[0].at, joiners: new Map() }; raids.set(guildId, raid); }
          raid.until = t + cfg.quietMinutes * 60_000;
          db.run('UPDATE antiraid_paused SET until = ? WHERE guild_id = ?', now() + cfg.quietMinutes * 60, guildId);
          const targets = ongoing ? [member] : list.map((j) => j.member);
          joins.set(guildId, []);
          for (const m of targets) raid.joiners.set(m.id, m.user.username);
          if (!ongoing) raid.paused = await pause(member.guild, cfg);
          if (!ongoing || raid.msg) await show(guildId, raid, cfg, !ongoing);
          if (cfg.raidAction !== 'none') await Promise.all(targets.map((m) => act(m, cfg.raidAction, null, 'Raid')));
          return;
        }
        const days = (t - member.user.createdTimestamp) / 86_400_000;
        if (cfg.ageDays && days < cfg.ageDays) {
          const ok = await act(member, cfg.ageAction, cfg.ageRole, T('Account too recent', 'Compte trop récent'));
          await alert(guildId, cfg, `${member} (\`${member.user.username}\`): ${T('account created', 'compte créé')} <t:${Math.floor(member.user.createdTimestamp / 1000)}:R>.${ok ? '' : ` ⚠️ ${T('The action failed.', "L'action a échoué.")}`}`);
          return;
        }
        const { score, why } = cfg.scoreLimit ? suspicion(member.user) : {};
        if (cfg.scoreLimit && score >= cfg.scoreLimit) {
          const ok = await act(member, cfg.scoreAction, cfg.scoreRole, T('Suspicious account', 'Compte suspect'));
          await alert(guildId, cfg, `${member} (\`${member.user.username}\`): ${T('suspicious account', 'compte suspect')}, **${score}** / ${cfg.scoreLimit} (${why}).${ok ? '' : ` ⚠️ ${T('The action failed.', "L'action a échoué.")}`}`);
        }
      },
      async messageCreate({ cfg, guildId }, m) {
        if (m.author.bot || !m.member || m.member.permissions.has('ManageMessages')) return;
        const n = m.mentions.users.size + m.mentions.roles.size;
        const t = Date.now();
        const heavy = n + (m.mentions.everyone ? 20 : 0);
        if (cfg.lockCount && heavy) {
          const all = [...(pings.get(guildId) ?? []).filter((x) => t - x.at < cfg.mentionSeconds * 1000), { at: t, n: heavy }];
          pings.set(guildId, all);
          if (all.reduce((a, x) => a + x.n, 0) >= cfg.lockCount) {
            pings.delete(guildId);
            const closed = await lock(m.guild, cfg, 'Mass mentions');
            if (closed) await send(guildId, cfg.alertChannel, lockCard(cfg, closed, T('Too many mentions in a short time.', 'Trop de mentions en peu de temps.')));
          }
        }
        if (!n || !cfg.mentionCount) return;
        const key = `${guildId}:${m.author.id}`;
        const list = [...(mentions.get(key) ?? []).filter((x) => t - x.at < cfg.mentionSeconds * 1000), { at: t, n }];
        mentions.set(key, list);
        if (mentions.size > 2000) for (const [k, v] of mentions) if (t - v.at(-1).at > 300_000) mentions.delete(k);
        if (list.reduce((a, x) => a + x.n, 0) < cfg.mentionCount) return;
        mentions.delete(key);
        const ok = await m.member.timeout(3_600_000, T('Mass mentions', 'Mentions en masse')).then(() => true, () => false);
        await m.delete().catch(() => {});
        await alert(guildId, cfg, `${m.author} · ${T('mass mentions', 'mentions en masse')}. ${ok ? T('Timed out for one hour.', 'En sourdine pour une heure.') : `⚠️ ${T('The timeout failed.', 'La sourdine a échoué.')}`}`);
      },
    },
    jobs: [{
      every: 30_000,
      async run({ cfg, guildId }) {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return;
        const raid = going(guildId);
        if (raid) return raid.until <= Date.now() ? endRaid(guild, raid, cfg) : raid.drawn === raid.joiners.size ? undefined : show(guildId, raid, cfg);
        const row = db.get('SELECT until FROM antiraid_paused WHERE guild_id = ?', guildId);
        if (!row || row.until > now()) return;
        await reopen(guild);
        await alert(guildId, cfg, T('Calm is back. Invites are open again.', 'Le calme est revenu. Les invitations sont rouvertes.'));
      },
    }],
  };
};
