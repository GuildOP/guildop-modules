export default ({ z, discord, tr }) => {
  const { SlashCommandBuilder } = discord;

  // "name = answer" per line, case-insensitive names.
  const parse = (text) => new Map(text.split('\n').map((l) => l.match(/^\s*([\w-]{1,32})\s*=\s*(.+)$/)).filter(Boolean).map(([, k, v]) => [k.toLowerCase(), v.trim()]));

  return {
    schema: z.object({ tags: z.string().max(6000).default('rules = Please read the rules channel.\nhelp = Ask in the help channel and a member will answer.') }),
    fields: [{ key: 'tags', type: 'textarea', label: { en: 'Answers, one per line: name = text', fr: 'Réponses, une par ligne : nom = texte' }, help: { en: 'Members use /tag name', fr: 'Les membres utilisent /tag nom' } }],
    commands: [{
      data: new SlashCommandBuilder().setName('tag').setDescription('Show a saved answer (FAQ)').setDescriptionLocalizations({ fr: 'Afficher une réponse enregistrée (FAQ)' }).setContexts(0)
        .addStringOption((o) => o.setName('name').setDescription('Which answer; leave empty to list them').setMaxLength(32)),
      async execute(i, { cfg }) {
        const tags = parse(cfg.tags);
        const name = i.options.getString('name')?.toLowerCase().trim();
        const answer = name && tags.get(name);
        if (answer) return i.reply({ content: answer, allowedMentions: { parse: [] } });
        const list = [...tags.keys()].map((k) => `\`${k}\``).join(' ') || '—';
        await i.reply({ content: `${name ? tr({ en: 'No such answer. ', fr: 'Aucune réponse de ce nom. ' }) : ''}${tr({ en: 'Available:', fr: 'Disponibles :' })} ${list}`, flags: 64 });
      },
    }],
  };
};
