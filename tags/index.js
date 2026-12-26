export default ({ z, discord, tr, v2 }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { StringSelectMenuBuilder, ActionRowBuilder } = discord;
  const T = (en, fr) => tr({ en, fr });
  const emo = (s) => (s && (/^<a?:\w+:\d+>$/.test(s) || /[^\x00-\x7f]/.test(s)) ? s : undefined);

  const tagSchema = z.object({
    key: z.string().regex(/^[a-z0-9]{2,12}$/),
    name: z.string().max(80).default(''),
    emoji: z.string().max(40).default(''),
    text: z.string().max(2000).default(''),
    image: z.string().max(500).default(''),
  });

  return {
    memberLanguage: true,
    schema: z.object({
      // Older versions kept the answers as text, one "name = answer" per line.
      tags: z.preprocess((v) => (typeof v === 'string'
        ? v.split('\n').map((l) => l.match(/^\s*([\w-]{1,32})\s*=\s*(.+)$/)).filter(Boolean).slice(0, 25).map(([, name, text], n) => ({ key: `t${String(n).padStart(3, '0')}`, name, text: text.trim() }))
        : v), z.array(tagSchema).max(25).default([])),
      title: z.string().max(100).default(() => tr({ en: '❓ Help and FAQ' })),
      text: z.string().max(1000).default(() => tr({ en: 'Pick a question to get the answer. Only you see it.' })),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#5865f2'),
      mode: z.enum(['select', 'buttons', 'fold']).default('select'),
      public: z.boolean().default(false),
    }),
    fields: [
      { key: 'tags', type: 'list', idKey: 'key', itemLabel: 'name', max: 25, addLabel: { en: 'Add an answer', fr: 'Ajouter une réponse' }, blank: { name: tr({ en: 'New question' }), emoji: '', text: '', image: '' },
        fields: [
          { key: 'name', type: 'text', label: { en: 'Question or title', fr: 'Question ou titre' } },
          { key: 'emoji', type: 'text', label: { en: 'Emoji', fr: 'Émoji' } },
          { key: 'text', type: 'textarea', label: { en: 'Answer', fr: 'Réponse' } },
          { key: 'image', type: 'text', label: { en: 'Image URL (optional)', fr: "URL d'une image (optionnel)" } },
        ] },
      { key: 'title', type: 'text', label: { en: 'Panel title', fr: 'Titre du panneau' } },
      { key: 'text', type: 'textarea', label: { en: 'Panel text', fr: 'Texte du panneau' } },
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
      { key: 'mode', type: 'select', label: { en: 'Shown as', fr: 'Affiché en' }, options: [{ value: 'select', label: { en: 'Dropdown menu', fr: 'Menu déroulant' } }, { value: 'buttons', label: { en: 'Buttons (up to 15)', fr: "Boutons (jusqu'à 15)" } }, { value: 'fold', label: { en: 'Sections that fold open (up to 10)', fr: "Sections à déplier (jusqu'à 10)" } }] },
      { key: 'public', type: 'bool', label: { en: 'Answers are visible to everyone in the channel', fr: 'Les réponses sont visibles de tout le monde dans le salon' } },
    ],
    actions: [{
      key: 'panel',
      channel: true, preview: true,
      label: { en: 'Post the FAQ panel', fr: 'Publier le panneau FAQ' },
      help: { en: 'Save first. Posting again in the same channel updates the message.', fr: "Enregistre d'abord. Publier de nouveau dans le même salon met le message à jour." },
      async run({ cfg, publish }) {
        if (!cfg.tags.length) throw Object.assign(new Error(T('Add at least one answer.', 'Ajoute au moins une réponse.')), { code: 400 });
        if (cfg.mode === 'fold' && !v2.fold) throw Object.assign(new Error(T('Folding sections need GuildOP 1.9.0 or newer.', 'Les sections à déplier exigent GuildOP 1.9.0 ou plus récent.')), { code: 400 });
        const controls = cfg.mode === 'fold' ? [v2.fold(cfg.tags.slice(0, 10).map((t) => ({ label: `${emo(t.emoji) && !/^</.test(t.emoji) ? `${t.emoji} ` : ''}${t.name || t.key}`, parts: [v2.text(t.text || '—'), t.image ? v2.gallery({ url: t.image, alt: t.name }) : null] })))]
          : cfg.mode === 'buttons'
          ? [0, 5, 10].map((n) => (cfg.tags.length > n ? v2.row(cfg.tags.slice(n, n + 5).map((t) => v2.button(`tags:show:${t.key}`, t.name || t.key, 'secondary', emo(t.emoji)))) : null))
          : [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('tags:pick').setPlaceholder(T('Choose a question', 'Choisis une question')).addOptions(cfg.tags.map((t) => ({ label: (t.name || t.key).slice(0, 100), value: t.key, ...(emo(t.emoji) ? { emoji: emo(t.emoji) } : {}) }))))];
        await publish(v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [v2.text(`## ${cfg.title}\n${cfg.text}`), v2.sep(), ...controls] })));
      },
    }],
    async interactions(i, { cfg, args }) {
      const key = args[0] === 'pick' ? i.values[0] : args[1];
      const t = cfg.tags.find((x) => x.key === key);
      if (!t) return i.reply({ content: T('This answer was removed.', 'Cette réponse a été retirée.'), flags: 64 });
      const msg = v2.msg(v2.card({ color: v2.hex(cfg.color), parts: [v2.text(`### ${emo(t.emoji) ? `${t.emoji} ` : ''}${t.name || t.key}\n${t.text}`), t.image ? v2.gallery(t.image) : null] }), { ephemeral: !cfg.public });
      return i.reply(msg);
    },
  };
};
