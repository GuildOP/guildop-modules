export default ({ z, discord, tr, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { ChannelType: C, PermissionFlagsBits: P } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const TYPES = { text: C.GuildText, voice: C.GuildVoice, news: C.GuildAnnouncement, forum: C.GuildForum, stage: C.GuildStageVoice };
  const NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));

  const TEMPLATES = {
    community: { en: '# INFORMATION\ntext 👋┆welcome readonly\ntext 📜┆rules readonly\nnews 📣┆announcements readonly\n# COMMUNITY\ntext 💬┆general\ntext 📸┆media\ntext 🤖┆bot-commands\n# VOICE\nvoice 🔊 Lounge\nvoice 🎧 Music\n# STAFF private\ntext 🛡┆staff-chat', fr: '# INFORMATION\ntext 👋┆bienvenue readonly\ntext 📜┆reglements readonly\nnews 📣┆annonces readonly\n# COMMUNAUTÉ\ntext 💬┆general\ntext 📸┆medias\ntext 🤖┆commandes-bot\n# VOCAL\nvoice 🔊 Salon\nvoice 🎧 Musique\n# STAFF private\ntext 🛡┆discussion-staff' },
    gaming: { en: '# GAMES\ntext 🎮┆looking-for-group\ntext 🏆┆tournaments\ntext 🎬┆clips\nvoice 🎮 Squad 1\nvoice 🎮 Squad 2\nvoice 🎮 Squad 3', fr: '# JEUX\ntext 🎮┆cherche-joueurs\ntext 🏆┆tournois\ntext 🎬┆clips\nvoice 🎮 Équipe 1\nvoice 🎮 Équipe 2\nvoice 🎮 Équipe 3' },
    support: { en: '# SUPPORT\ntext 🎫┆open-a-ticket readonly\nforum ❓┆questions\ntext 📚┆guides readonly\nvoice 🎧 Support room', fr: '# SOUTIEN\ntext 🎫┆ouvrir-un-ticket readonly\nforum ❓┆questions\ntext 📚┆guides readonly\nvoice 🎧 Salle de soutien' },
  };

  // One line per channel: "# CATEGORY [private]" then "text|voice|news|forum|stage name [private] [readonly]".
  function parse(input) {
    const out = [];
    for (const [n, raw] of input.split('\n').entries()) {
      const line = raw.trim();
      if (!line) continue;
      const flags = {};
      let rest = line;
      for (let m; (m = /\s(private|readonly)$/i.exec(rest)); rest = rest.slice(0, m.index)) flags[m[1].toLowerCase()] = true;
      const cat = /^#\s*(.+)$/.exec(rest);
      const ch = /^(text|voice|news|forum|stage)\s+(.+)$/i.exec(rest);
      if (!cat && !ch) throw new Error(`${T('Line', 'Ligne')} ${n + 1}: ${T('start with # or text, voice, news, forum, stage', 'commence par # ou text, voice, news, forum, stage')}`);
      out.push({ category: !!cat, type: cat ? C.GuildCategory : TYPES[ch[1].toLowerCase()], name: (cat ? cat[1] : ch[2]).trim().slice(0, 100), ...flags });
    }
    if (out.length > 60) throw new Error(T('60 lines at most.', '60 lignes au maximum.'));
    return out;
  }
  const same = (a, b) => a.toLowerCase().replace(/\s+/g, '-') === b.toLowerCase().replace(/\s+/g, '-');

  return {
    schema: z.object({ staffRoles: z.array(snowflake).max(10).default([]) }),
    fields: [{ key: 'staffRoles', type: 'roles', label: { en: 'Staff roles (see private channels, write in read-only ones)', fr: 'Rôles du staff (voient les salons privés, écrivent dans ceux en lecture seule)' } }],
    actions: [
      {
        key: 'build',
        label: { en: 'Create channels from a list', fr: 'Créer des salons à partir d\'une liste' },
        help: { en: 'Pick a template, or write your own list. A channel that already exists in the category is skipped, and nothing is ever deleted.', fr: "Choisis un modèle, ou écris ta liste. Un salon qui existe déjà dans la catégorie est ignoré, et rien n'est jamais supprimé." },
        fields: [
          { key: 'template', type: 'select', default: '', label: { en: 'Template', fr: 'Modèle' }, options: [{ value: '', label: { en: 'My own list', fr: 'Ma propre liste' } }, { value: 'community', label: { en: 'Community', fr: 'Communauté' } }, { value: 'gaming', label: { en: 'Gaming', fr: 'Jeux' } }, { value: 'support', label: { en: 'Support', fr: 'Soutien' } }] },
          { key: 'layout', type: 'textarea', label: { en: 'My list', fr: 'Ma liste' }, help: { en: '# CATEGORY private, then: text name, voice name, news name, forum name, stage name. Add readonly or private at the end of a line.', fr: '# CATÉGORIE private, puis : text nom, voice nom, news nom, forum nom, stage nom. Ajoute readonly ou private à la fin d\'une ligne.' } },
        ],
        async run({ cfg, guild, body }) {
          const { template, layout } = z.object({ template: z.enum(['', 'community', 'gaming', 'support']).default(''), layout: z.string().max(4000).default('') }).parse({ template: body.template, layout: body.layout });
          const items = parse(template ? tr(TEMPLATES[template]) : layout);
          if (!items.length) throw new Error(T('Write a list or pick a template.', 'Écris une liste ou choisis un modèle.'));
          const community = guild.features.includes('COMMUNITY');
          const everyone = guild.roles.everyone.id;
          let parent = null, parentPrivate = false, made = 0, skipped = 0;
          for (const it of items) {
            const closed = it.private || (!it.category && parentPrivate);
            const deny = [...(closed ? [P.ViewChannel] : []), ...(it.readonly ? [P.SendMessages, P.AddReactions] : [])];
            const permissionOverwrites = deny.length ? [{ id: everyone, deny }, { id: guild.members.me.id, allow: [P.ViewChannel, P.SendMessages] }, ...cfg.staffRoles.filter((r) => guild.roles.cache.has(r)).map((id) => ({ id, allow: [P.ViewChannel, P.SendMessages] }))] : undefined;
            const found = guild.channels.cache.find((c) => (it.category ? c.type === C.GuildCategory : c.type !== C.GuildCategory && c.parentId === (parent?.id ?? null)) && same(c.name, it.name));
            if (found) skipped++;
            // Announcement, forum and stage channels only exist on Community servers: a plain channel takes their place.
            const type = community ? it.type : it.type === C.GuildStageVoice ? C.GuildVoice : [C.GuildAnnouncement, C.GuildForum].includes(it.type) ? C.GuildText : it.type;
            const ch = found ?? await guild.channels.create({ name: it.name, type, parent: it.category ? null : parent?.id ?? null, permissionOverwrites, reason: 'GuildOP channel builder' });
            if (!found) made++;
            if (it.category) { parent = ch; parentPrivate = !!it.private; }
          }
          return { message: `${made} ${T('created', 'créés')}, ${skipped} ${T('already there', 'déjà là')}` };
        },
      },
      {
        key: 'export', label: { en: 'Copy my channels as a list', fr: 'Copier mes salons en liste' },
        help: { en: 'Shows the list of your channels, ready to paste on another server.', fr: 'Affiche la liste de tes salons, prête à coller sur un autre serveur.' },
        async run({ guild }) {
          const order = (a, b) => a.rawPosition - b.rawPosition;
          const all = [...guild.channels.cache.values()].filter((c) => !c.isThread());
          const line = (c) => (NAMES[c.type] ? `${NAMES[c.type]} ${c.name}${c.permissionsFor(guild.roles.everyone)?.has(P.ViewChannel) ? '' : ' private'}` : null);
          const cats = all.filter((c) => c.type === C.GuildCategory).sort(order);
          const lines = [...all.filter((c) => !c.parentId && c.type !== C.GuildCategory).sort(order).map(line), ...cats.flatMap((cat) => [`# ${cat.name}`, ...all.filter((c) => c.parentId === cat.id).sort(order).map(line)])].filter(Boolean);
          return { message: lines.join('\n') };
        },
      },
      {
        key: 'lock', channel: true,
        label: { en: 'Lock or reopen a channel', fr: 'Verrouiller ou rouvrir un salon' },
        fields: [{ key: 'mode', type: 'select', default: 'lock', label: { en: 'What to do', fr: 'Que faire' }, options: [{ value: 'lock', label: { en: 'Lock: only the staff writes', fr: 'Verrouiller : seul le staff écrit' } }, { value: 'open', label: { en: 'Reopen', fr: 'Rouvrir' } }] }],
        async run({ cfg, guild, channel, body }) {
          const lock = body.mode !== 'open';
          if (lock) for (const id of [guild.members.me.id, ...cfg.staffRoles]) await channel.permissionOverwrites.edit(id, { SendMessages: true });
          await channel.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: lock ? false : null });
          await send(guild.id, channel.id, lock ? `🔒 ${T('This channel is locked by the staff.', "Ce salon est verrouillé par l'équipe.")}` : `🔓 ${T('This channel is open again.', 'Ce salon est rouvert.')}`);
        },
      },
    ],
  };
};
