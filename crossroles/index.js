export default ({ z, client, tr, send, config }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  // A role with these powers is never copied: whoever controls the other server would control this one.
  const POWER = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageWebhooks', 'BanMembers', 'KickMembers', 'ModerateMembers'];

  async function sync(guildId, cfg) {
    const target = client.guilds.cache.get(guildId);
    const out = { added: 0, removed: 0, problems: [] };
    if (!target) return out;
    for (const l of cfg.links) {
      const source = client.guilds.cache.get(l.sourceGuild);
      const from = source?.roles.cache.get(l.sourceRole);
      const to = target.roles.cache.get(l.targetRole);
      if (!from || !to || source.id === guildId) { out.problems.push(`${l.name}: ${T('role or server not found', 'rôle ou serveur introuvable')}`); continue; }
      if (!to.editable) { out.problems.push(`${l.name}: ${T('the role is above the bot', 'le rôle est au-dessus du bot')}`); continue; }
      if (to.permissions.any(POWER)) { out.problems.push(`${l.name}: ${T('a role with staff powers is never copied', "un rôle avec des pouvoirs de staff n'est jamais copié")}`); continue; }
      for (const m of from.members.values()) {
        const here = target.members.cache.get(m.id);
        if (here && !here.roles.cache.has(to.id) && await here.roles.add(to, `Cross roles: ${source.name}`).then(() => true, () => false)) out.added++;
      }
      // Never remove anything while the other server's member list is still loading: everyone would look gone.
      if (l.remove && source.members.cache.size >= source.memberCount * 0.95) for (const m of [...to.members.values()]) if (!from.members.has(m.id) && await m.roles.remove(to, `Cross roles: ${source.name}`).then(() => true, () => false)) out.removed++;
    }
    return out;
  }

  return {
    schema: z.object({
      links: z.array(z.object({ key: z.string().regex(/^[a-z0-9]{2,12}$/), name: z.string().trim().min(1).max(60), sourceGuild: z.enum(config.guilds), sourceRole: snowflake, targetRole: snowflake, remove: z.boolean().default(true) })).max(25).default([]),
    }),
    fields: [{ key: 'links', type: 'list', idKey: 'key', itemLabel: 'name', max: 25, label: { en: 'Links', fr: 'Liens' }, addLabel: { en: 'Add a link', fr: 'Ajouter un lien' },
      help: { en: 'Someone who has the role over there gets the role here.', fr: "Quelqu'un qui a le rôle là-bas reçoit le rôle ici." },
      blank: { name: '', sourceGuild: config.mainGuild, sourceRole: '', targetRole: null, remove: true },
      fields: [
        { key: 'name', type: 'text', label: { en: 'Name of the link', fr: 'Nom du lien' } },
        { key: 'sourceGuild', type: 'select', label: { en: 'Other server', fr: 'Autre serveur' }, options: config.guilds.map((id, n) => ({ value: id, label: n ? { en: `Extra server ${n} (${id})`, fr: `Serveur additionnel ${n} (${id})` } : { en: 'Main server', fr: 'Serveur principal' } })) },
        { key: 'sourceRole', type: 'text', label: { en: 'Role ID on the other server (right-click the role, Copy Role ID)', fr: "Identifiant du rôle sur l'autre serveur (clic droit sur le rôle, Copier l'identifiant)" } },
        { key: 'targetRole', type: 'role', label: { en: 'Role to give here', fr: 'Rôle à donner ici' } },
        { key: 'remove', type: 'bool', label: { en: 'Also remove it when they lose the other one', fr: "Le retirer aussi quand ils perdent l'autre" } },
      ] }],
    actions: [{
      key: 'sync', label: { en: 'Synchronise now', fr: 'Synchroniser maintenant' }, help: { en: 'It also runs by itself every 2 minutes.', fr: "Se fait aussi tout seul toutes les 2 minutes." },
      async run({ cfg, guildId }) { const r = await sync(guildId, cfg); return { message: [`+${r.added} / -${r.removed}`, ...r.problems].join(' · ') }; },
    }],
    jobs: [{ every: 120_000, async run({ cfg, guildId }) { if (cfg.links.length) await sync(guildId, cfg); } }],
  };
};
