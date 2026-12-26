export default ({ fill, z, client, db, tr, now, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const T = (en, fr) => tr({ en, fr });
  const roles = (guild) => [...guild.roles.cache.values()].filter((r) => r.id !== guild.id && !r.managed).sort((a, b) => a.position - b.position);

  function save(guild, cfg, auto) {
    const list = roles(guild).map((r) => ({ id: r.id, name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: r.permissions.bitfield.toString() }));
    return db.tx(() => {
      const id = Number(db.run('INSERT INTO rolebackup (guild_id, created_at, auto, roles) VALUES (?, ?, ?, ?)', guild.id, now(), auto ? 1 : 0, JSON.stringify(list)).lastInsertRowid);
      const keep = new Set(list.map((r) => r.id));
      for (const m of guild.members.cache.values()) {
        const mine = m.roles.cache.filter((r) => keep.has(r.id)).map((r) => r.id);
        if (mine.length) db.run('INSERT INTO rolebackup_members (backup_id, guild_id, user_id, roles) VALUES (?, ?, ?, ?)', id, guild.id, m.id, JSON.stringify(mine));
      }
      const old = db.all('SELECT id FROM rolebackup WHERE guild_id = ? ORDER BY id DESC LIMIT -1 OFFSET ?', guild.id, cfg.keep);
      for (const o of old) { db.run('DELETE FROM rolebackup_members WHERE backup_id = ?', o.id); db.run('DELETE FROM rolebackup WHERE id = ?', o.id); }
      return { id, count: list.length };
    });
  }

  async function restore(guild, row) {
    const me = guild.members.me;
    const now2 = new Map(); // old role id -> role of today
    const out = { made: 0, given: 0, refused: 0, weaker: 0 };
    for (const r of JSON.parse(row.roles)) {
      let role = guild.roles.cache.get(r.id) ?? guild.roles.cache.find((x) => x.name === r.name && !x.managed);
      if (!role) {
        // The bot cannot hand out a permission it does not have: the role comes back without it, and the admin is told.
        const wanted = BigInt(r.permissions);
        const allowed = me.permissions.has('Administrator') ? wanted : wanted & me.permissions.bitfield;
        if (allowed !== wanted) out.weaker++;
        role = await guild.roles.create({ name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: allowed, reason: `Role backup #${row.id}` }).catch(() => null);
        if (role) out.made++;
      }
      if (role) now2.set(r.id, role);
    }
    for (const m of db.all('SELECT user_id, roles FROM rolebackup_members WHERE backup_id = ?', row.id)) {
      const member = guild.members.cache.get(m.user_id);
      const back = member && JSON.parse(m.roles).map((id) => now2.get(id)).filter((r) => r?.editable && !member.roles.cache.has(r.id));
      if (!back?.length) continue;
      if (await member.roles.add(back, `Role backup #${row.id}`).then(() => true, () => false)) out.given++; else out.refused++;
    }
    return out;
  }

  return {
    schema: z.object({ daily: z.boolean().default(true), keep: z.number().int().min(1).max(30).default(7), alertChannel: z.string().regex(/^\d{17,20}$/).nullable().default(null) }),
    fields: [
      { key: 'daily', type: 'bool', label: { en: 'One backup a day', fr: 'Une sauvegarde par jour' } },
      { key: 'keep', type: 'number', label: { en: 'Backups to keep (1 to 30)', fr: 'Sauvegardes à garder (1 à 30)' } },
      { key: 'alertChannel', type: 'channel', label: { en: 'Tell this channel when a role is deleted (keep it private)', fr: 'Avertir ce salon quand un rôle est supprimé (garde-le privé)' }, create: { name: { en: 'alerts', fr: 'alertes' }, private: true } },
    ],
    events: {
      // Who deleted it needs View Audit Log; without it the alert is sent all the same.
      async roleDelete({ cfg, guildId }, role) {
        if (!cfg.alertChannel || role.managed) return;
        const logs = await role.guild.fetchAuditLogs({ type: 32, limit: 5 }).catch(() => null);
        const by = logs?.entries.find((e) => (e.targetId ?? e.target?.id) === role.id)?.executorId;
        const kept = db.all('SELECT id, roles FROM rolebackup WHERE guild_id = ? ORDER BY id DESC', guildId).find((b) => JSON.parse(b.roles).some((r) => r.id === role.id));
        const had = kept ? db.all('SELECT roles FROM rolebackup_members WHERE backup_id = ?', kept.id).filter((m) => JSON.parse(m.roles).includes(role.id)).length : 0;
        const back = kept
          ? fill(T('Backup #{id} has it, with {had} members. Restore it from the panel: Role backup, Restore a backup.', "La sauvegarde #{id} l'a encore, avec {had} membres. Restaure-la depuis le panneau : Sauvegarde des rôles, Restaurer une sauvegarde."), { id: kept.id, had })
          : T('No backup has this role.', "Aucune sauvegarde n'a ce rôle.");
        await send(guildId, cfg.alertChannel, { content: `⚠️ ${T('Role deleted:', 'Rôle supprimé :')} **${role.name.replace(/[*_`~|\\]/g, '')}**${by ? ` · <@${by}>` : ''}\n${back}`, allowedMentions: { parse: [] } });
      },
    },
    actions: [
      { key: 'save', label: { en: 'Back up the roles now', fr: 'Sauvegarder les rôles maintenant' }, help: { en: 'Saves every role, its permissions and who has it.', fr: 'Sauvegarde chaque rôle, ses permissions et qui le porte.' }, async run({ cfg, guild }) { const r = save(guild, cfg, false); return { message: `#${r.id} · ${r.count} ${T('roles', 'rôles')}` }; } },
      { key: 'list', label: { en: 'Show my backups', fr: 'Voir mes sauvegardes' }, async run({ guildId }) { return { message: db.all('SELECT id, created_at, auto, (SELECT COUNT(*) FROM rolebackup_members m WHERE m.backup_id = b.id) AS n FROM rolebackup b WHERE guild_id = ? ORDER BY id DESC', guildId).map((r) => `#${r.id} · ${new Date(r.created_at * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC · ${r.n} ${T('members', 'membres')}${r.auto ? '' : ` · ${T('by hand', 'manuelle')}`}`).join('\n') || T('No backup yet.', 'Aucune sauvegarde.') }; } },
      {
        key: 'restore', label: { en: 'Restore a backup', fr: 'Restaurer une sauvegarde' }, help: { en: 'Creates the missing roles again and gives them back to the members. Nothing is removed. Can take a few minutes on a big server.', fr: 'Recrée les rôles disparus et les redonne aux membres. Rien n\'est retiré. Peut prendre quelques minutes sur un gros serveur.' },
        fields: [{ key: 'id', type: 'number', default: 0, label: { en: 'Number of the backup (0 = the latest)', fr: 'Numéro de la sauvegarde (0 = la dernière)' } }],
        async run({ guild, guildId, body }) {
          const id = z.coerce.number().int().min(0).default(0).parse(body.id);
          const row = id ? db.get('SELECT * FROM rolebackup WHERE guild_id = ? AND id = ?', guildId, id) : db.get('SELECT * FROM rolebackup WHERE guild_id = ? ORDER BY id DESC LIMIT 1', guildId);
          if (!row) throw new Error(T('Backup not found.', 'Sauvegarde introuvable.'));
          const r = await restore(guild, row);
          return { message: `#${row.id} · ${r.made} ${T('roles created', 'rôles créés')} · ${r.given} ${T('members updated', 'membres mis à jour')}${r.refused ? ` · ${r.refused} ${T('refused', 'refusés')}` : ''}${r.weaker ? ` · ⚠️ ${r.weaker} ${T('roles came back with fewer permissions: the bot does not have them', 'rôles sont revenus avec moins de permissions : le bot ne les a pas')}` : ''}` };
        },
      },
    ],
    userData: [{ table: 'rolebackup_members', column: 'user_id', label: { en: 'Your roles in the role backups', fr: 'Tes rôles dans les sauvegardes de rôles' } }],
    tables: ['rolebackup', 'rolebackup_members'],
    migrations: [`CREATE TABLE rolebackup (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, created_at INTEGER NOT NULL, auto INTEGER NOT NULL, roles TEXT NOT NULL);
      CREATE TABLE rolebackup_members (backup_id INTEGER NOT NULL, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, roles TEXT NOT NULL, PRIMARY KEY (backup_id, user_id));`],
    jobs: [{
      every: 3600_000,
      async run({ cfg, guildId }) {
        const guild = client.guilds.cache.get(guildId);
        if (!cfg.daily || !guild || guild.members.cache.size < guild.memberCount * 0.95) return;
        const last = db.get('SELECT created_at, roles FROM rolebackup WHERE guild_id = ? ORDER BY id DESC LIMIT 1', guildId);
        if (last && now() - last.created_at < 86_000) return;
        // Right after an attack the server is almost empty of roles. Saving that would push the good backups out.
        if (last && roles(guild).length < JSON.parse(last.roles).length / 2) return;
        save(guild, cfg, true);
      },
    }],
  };
};
