export default ({ z, discord, tr, v2 }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { StringSelectMenuBuilder, ActionRowBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const emo = (s) => (s && (/^<a?:\w+:\d+>$/.test(s) || /[^\x00-\x7f]/.test(s)) ? s : undefined);

  const roleSchema = z.object({ roleId: snowflake, label: z.string().max(80).default(''), emoji: z.string().max(40).default(''), description: z.string().max(100).default('') });
  const panelSchema = z.object({
    key: z.string().regex(/^[a-z0-9]{2,12}$/),
    title: z.string().max(100).default(() => tr({ en: 'Pick your roles' })),
    text: z.string().max(1000).default(() => tr({ en: 'Press a button to get or remove a role.' })),
    color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#5865f2'),
    mode: z.enum(['buttons', 'select']).default('buttons'),
    exclusive: z.boolean().default(false),
    roles: z.array(roleSchema).max(20).default([]),
  });
  const nameOf = (guild, r) => r.label || guild.roles.cache.get(r.roleId)?.name || r.roleId;

  function render(p, guild) {
    const roles = p.roles.filter((r) => guild.roles.cache.has(r.roleId));
    const head = `## ${p.title}\n${p.text}`;
    let controls;
    if (p.mode === 'select') {
      controls = [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`rolebuttons:pick:${p.key}`).setPlaceholder(T('Choose your roles', 'Choisis tes rôles')).setMinValues(0).setMaxValues(p.exclusive ? 1 : Math.max(1, Math.min(roles.length, 25)))
        .addOptions(roles.slice(0, 25).map((r) => ({ label: nameOf(guild, r).slice(0, 100), value: r.roleId, ...(r.description ? { description: r.description } : {}), ...(emo(r.emoji) ? { emoji: emo(r.emoji) } : {}) }))))];
    } else {
      const btns = roles.slice(0, 15).map((r) => v2.button(`rolebuttons:toggle:${p.key}:${r.roleId}`, nameOf(guild, r), 'secondary', emo(r.emoji)));
      controls = [0, 5, 10].map((n) => (btns.length > n ? v2.row(btns.slice(n, n + 5)) : null));
    }
    const list = p.mode === 'select' || roles.every((r) => !r.description) ? null : v2.text(roles.filter((r) => r.description).map((r) => `${emo(r.emoji) ?? '•'} <@&${r.roleId}> — ${r.description}`).join('\n'));
    return v2.msg(v2.card({ color: v2.hex(p.color), parts: [guild.iconURL() ? v2.section(head, v2.thumb(guild.iconURL({ size: 128 }), T('Server icon', 'Icône du serveur'))) : v2.text(head), list, v2.sep(), ...controls] }));
  }

  async function change(i, add, remove) {
    const me = i.guild.members.me;
    const bad = [...add, ...remove].find((id) => { const r = i.guild.roles.cache.get(id); return !r || r.managed || r.position >= me.roles.highest.position; });
    if (bad) return i.reply({ content: T('I cannot change that role. Move my role above it.', 'Je ne peux pas modifier ce rôle. Place mon rôle au-dessus.'), flags: 64 });
    const gain = add.filter((id) => !i.member.roles.cache.has(id));
    const lose = remove.filter((id) => i.member.roles.cache.has(id));
    if (lose.length) await i.member.roles.remove(lose);
    if (gain.length) await i.member.roles.add(gain);
    const lines = [...gain.map((id) => `➕ <@&${id}>`), ...lose.map((id) => `➖ <@&${id}>`)];
    return i.reply({ ...v2.msg(v2.card({ parts: [v2.text(lines.join('\n') || T('Nothing changed.', "Rien n'a changé."))] }), { ephemeral: true }) });
  }

  return {
    memberLanguage: true,
    schema: z.object({ panels: z.array(panelSchema).max(10).default([]) }),
    fields: [
      { key: 'panels', type: 'list', idKey: 'key', itemLabel: 'title', max: 10, addLabel: { en: 'Add a role panel', fr: 'Ajouter un panneau de rôles' },
        blank: { title: tr({ en: 'Pick your roles' }), text: tr({ en: 'Press a button to get or remove a role.' }), color: '#5865f2', mode: 'buttons', exclusive: false, roles: [] },
        fields: [
          { key: 'title', type: 'text', label: { en: 'Title', fr: 'Titre' } },
          { key: 'text', type: 'textarea', label: { en: 'Text', fr: 'Texte' } },
          { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
          { key: 'mode', type: 'select', label: { en: 'Style', fr: 'Style' }, options: [{ value: 'buttons', label: { en: 'Buttons', fr: 'Boutons' } }, { value: 'select', label: { en: 'Dropdown menu', fr: 'Menu déroulant' } }] },
          { key: 'exclusive', type: 'bool', label: { en: 'Only one role at a time (picking one removes the others)', fr: "Un seul rôle à la fois (en choisir un retire les autres)" } },
          { key: 'roles', type: 'list', idKey: 'roleId', itemLabel: 'label', max: 20, addLabel: { en: 'Add a role', fr: 'Ajouter un rôle' }, blank: { roleId: '', label: '', emoji: '', description: '' },
            fields: [
              { key: 'roleId', type: 'role', label: { en: 'Role', fr: 'Rôle' } },
              { key: 'label', type: 'text', label: { en: 'Button text (empty = role name)', fr: 'Texte du bouton (vide = nom du rôle)' } },
              { key: 'emoji', type: 'text', label: { en: 'Emoji', fr: 'Émoji' } },
              { key: 'description', type: 'text', label: { en: 'Short description', fr: 'Courte description' } },
            ] },
        ] },
    ],
    actions: [{
      key: 'post',
      channel: true, preview: true,
      label: { en: 'Post a role panel', fr: 'Publier un panneau de rôles' },
      help: { en: 'Save first. Posting the same panel again in the same channel updates it.', fr: "Enregistre d'abord. Publier le même panneau dans le même salon le met à jour." },
      fields: [{ key: 'panel', type: 'select', label: { en: 'Panel', fr: 'Panneau' }, from: { list: 'panels', value: 'key', label: 'title' } }],
      async run({ cfg, guild, body, publish }) {
        const p = cfg.panels.find((x) => x.key === body.panel);
        if (!p) throw Object.assign(new Error(T('Pick a panel (save after adding it).', 'Choisis un panneau (enregistre après l\'avoir ajouté).')), { code: 400 });
        if (!p.roles.length) throw Object.assign(new Error(T('Add at least one role to this panel.', 'Ajoute au moins un rôle à ce panneau.')), { code: 400 });
        await publish(render(p, guild), `post:${p.key}`);
      },
    }],
    async interactions(i, { cfg, args }) {
      const [kind, key, roleId] = args;
      // Panels posted by the old /rolepanel command have no key: "toggle:<roleId>".
      if (kind === 'toggle' && args.length === 2) {
        const has = i.member.roles.cache.has(key);
        return change(i, has ? [] : [key], has ? [key] : []);
      }
      const p = cfg.panels.find((x) => x.key === key);
      if (!p) return i.reply({ content: T('This panel was removed.', 'Ce panneau a été supprimé.'), flags: 64 });
      const ids = p.roles.map((r) => r.roleId);
      if (kind === 'toggle') {
        if (!ids.includes(roleId)) return i.reply({ content: T('This role is no longer on the panel.', "Ce rôle n'est plus sur le panneau."), flags: 64 });
        const has = i.member.roles.cache.has(roleId);
        return change(i, has ? [] : [roleId], has ? [roleId] : p.exclusive ? ids.filter((x) => x !== roleId) : []);
      }
      if (kind === 'pick') return change(i, i.values.filter((v) => ids.includes(v)), ids.filter((x) => !i.values.includes(x)));
    },
  };
};
