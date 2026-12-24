export default ({ z, client, db, tr, now, v2, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const joins = new Map(); // guild -> [{ at, member }]
  const mentions = new Map(); // guild:user -> [{ at, n }]
  const raidUntil = new Map(); // guild -> ms, a raid is going on

  const alert = (guildId, cfg, text, ping = false) => send(guildId, cfg.alertChannel, v2.msg(v2.card({ color: 0xf0b232, parts: [v2.text(`${ping ? `${cfg.pingRoles.map((r) => `<@&${r}>`).join(' ')}\n` : ''}## 🚨 ${T('Raid protection', 'Protection anti-raid')}\n${text}`)] }), { roles: ping ? cfg.pingRoles : [] }));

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
      { key: 'ageAction', type: 'select', label: { en: 'Action', fr: 'Action' }, options: [{ value: 'alert', label: { en: 'Only alert', fr: 'Seulement alerter' } }, { value: 'kick', label: { en: 'Kick', fr: 'Expulser' } }, { value: 'role', label: { en: 'Give a role', fr: 'Donner un rôle' } }] },
      { key: 'ageRole', type: 'role', label: { en: 'Role to give', fr: 'Rôle à donner' } },
      { type: 'group', label: { en: 'Mass mentions', fr: 'Mentions en masse' } },
      { key: 'mentionCount', type: 'number', label: { en: 'Mentions by one member (0 = off)', fr: 'Mentions par un membre (0 = désactivé)' } },
      { key: 'mentionSeconds', type: 'number', label: { en: 'Within (seconds)', fr: 'En (secondes)' } },
    ],
    actions: [{
      key: 'open', label: { en: 'Raid over: reopen the invites', fr: 'Raid terminé : rouvrir les invitations' },
      async run({ guild, guildId }) { raidUntil.delete(guildId); db.run('DELETE FROM antiraid_paused WHERE guild_id = ?', guildId); await guild.disableInvites(false); },
    }],
    tables: ['antiraid_paused'],
    migrations: ['CREATE TABLE antiraid_paused (guild_id TEXT PRIMARY KEY, until INTEGER NOT NULL);'],
    events: {
      async guildMemberAdd({ cfg, guildId }, member) {
        if (member.user.bot) return;
        const t = Date.now();
        const list = [...(joins.get(guildId) ?? []).filter((j) => t - j.at < cfg.joinSeconds * 1000), { at: t, member }];
        joins.set(guildId, list);
        const ongoing = (raidUntil.get(guildId) ?? 0) > t;
        if (ongoing || list.length >= cfg.joinCount) {
          raidUntil.set(guildId, t + cfg.quietMinutes * 60_000);
          db.run('UPDATE antiraid_paused SET until = ? WHERE guild_id = ?', now() + cfg.quietMinutes * 60, guildId);
          const targets = ongoing ? [member] : list.map((j) => j.member);
          joins.set(guildId, []);
          if (!ongoing) {
            const paused = await pause(member.guild, cfg);
            await alert(guildId, cfg, `**${list.length}** ${T('arrivals in', 'arrivées en')} ${cfg.joinSeconds} s. ${paused ? T('Invites are paused.', 'Les invitations sont suspendues.') : ''}\n${T('Action', 'Action')}: ${tr(RAID.find((r) => r.value === cfg.raidAction).label)}`, true);
          }
          if (cfg.raidAction !== 'none') await Promise.all(targets.map((m) => act(m, cfg.raidAction, null, 'Raid')));
          return;
        }
        const days = (t - member.user.createdTimestamp) / 86_400_000;
        if (cfg.ageDays && days < cfg.ageDays) {
          const ok = await act(member, cfg.ageAction, cfg.ageRole, T('Account too recent', 'Compte trop récent'));
          await alert(guildId, cfg, `${member} (\`${member.user.username}\`): ${T('account created', 'compte créé')} <t:${Math.floor(member.user.createdTimestamp / 1000)}:R>.${ok ? '' : ` ⚠️ ${T('The action failed.', "L'action a échoué.")}`}`);
        }
      },
      async messageCreate({ cfg, guildId }, m) {
        if (!cfg.mentionCount || m.author.bot || !m.member || m.member.permissions.has('ManageMessages')) return;
        const n = m.mentions.users.size + m.mentions.roles.size;
        if (!n) return;
        const t = Date.now();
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
        const row = db.get('SELECT until FROM antiraid_paused WHERE guild_id = ?', guildId);
        if (!row || row.until > now()) return;
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return;
        await guild.disableInvites(false);
        db.run('DELETE FROM antiraid_paused WHERE guild_id = ?', guildId);
        await alert(guildId, cfg, T('Calm is back. Invites are open again.', 'Le calme est revenu. Les invitations sont rouvertes.'));
      },
    }],
  };
};
