export default ({ z, tr, v2, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const T = (en, fr) => tr({ en, fr });
  const https = z.string().trim().max(400).regex(/^https:\/\/\S+$/).or(z.literal('')).default('');
  const STATUS = { competing: ['🏆', { en: 'Competing', fr: 'En compétition' }], recruiting: ['📣', { en: 'Recruiting', fr: 'Recrute' }], tryouts: ['🎯', { en: 'Tryouts open', fr: 'Essais ouverts' }], break: ['🌙', { en: 'On a break', fr: 'En pause' }], inactive: ['💤', { en: 'Inactive', fr: 'Inactive' }] };
  const rows = (s) => s.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((r) => r[0]);
  const person = ([name, role, extra]) => `**${/^\d{17,20}$/.test(name) ? `<@${name}>` : name}**${role ? ` · ${role}` : ''}${extra ? ` · ${extra}` : ''}`;

  function teamCard(t) {
    const [emoji, name] = STATUS[t.status];
    const players = rows(t.players), subs = rows(t.subs), staff = rows(t.staff);
    const links = rows(t.links).filter(([, url]) => /^https:\/\/\S+$/.test(url ?? '')).slice(0, 5);
    const head = `# ${t.name}\n${emoji} ${tr(name)}${t.game ? ` · 🎮 ${t.game}` : ''}`;
    const block = (title, list) => (list.length ? v2.text(`### ${title}\n${list.map(person).join('\n')}`) : null);
    return v2.msg(v2.card({ color: v2.hex(t.color), parts: [
      t.banner ? v2.gallery(t.banner) : null,
      t.logo ? v2.section(head, v2.thumb(t.logo)) : v2.text(head),
      t.description ? v2.text(t.description) : null, v2.sep(),
      block(`👥 ${T('Roster', 'Alignement')}`, players), block(`🔁 ${T('Substitutes', 'Remplaçants')}`, subs), block(`🧠 ${T('Staff', 'Encadrement')}`, staff),
      links.length ? v2.row(links.map(([label, url]) => v2.button(url, label))) : null,
    ] }));
  }

  return {
    schema: z.object({
      teams: z.array(z.object({
        key: z.string().regex(/^[a-z0-9]{2,12}$/), name: z.string().trim().min(1).max(80), game: z.string().trim().max(60).default(''),
        status: z.enum(Object.keys(STATUS)).default('competing'), color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#f97316'), logo: https, banner: https,
        description: z.string().max(1000).default(''), players: z.string().max(1200).default(''), subs: z.string().max(600).default(''), staff: z.string().max(600).default(''), links: z.string().max(800).default(''),
      })).max(12).default([]),
    }),
    fields: [{ key: 'teams', type: 'list', idKey: 'key', itemLabel: 'name', max: 12, label: { en: 'Teams', fr: 'Équipes' }, addLabel: { en: 'Add a team', fr: 'Ajouter une équipe' },
      blank: { name: '', game: '', status: 'competing', color: '#f97316', logo: '', banner: '', description: '', players: '', subs: '', staff: '', links: '' },
      fields: [
        { key: 'name', type: 'text', label: { en: 'Team name', fr: "Nom de l'équipe" } },
        { key: 'game', type: 'text', label: { en: 'Game', fr: 'Jeu' } },
        { key: 'status', type: 'select', label: { en: 'Status', fr: 'Statut' }, options: Object.entries(STATUS).map(([value, [, label]]) => ({ value, label })) },
        { key: 'color', type: 'color', label: { en: 'Color', fr: 'Couleur' } },
        { key: 'logo', type: 'text', label: { en: 'Logo (https)', fr: 'Logo (https)' } },
        { key: 'banner', type: 'text', label: { en: 'Banner (https)', fr: 'Bannière (https)' } },
        { key: 'description', type: 'textarea', label: { en: 'Description', fr: 'Description' } },
        { key: 'players', type: 'textarea', label: { en: 'Players, one per line: name or Discord ID | role | country', fr: 'Joueurs, un par ligne : nom ou identifiant Discord | rôle | pays' } },
        { key: 'subs', type: 'textarea', label: { en: 'Substitutes (same format)', fr: 'Remplaçants (même format)' } },
        { key: 'staff', type: 'textarea', label: { en: 'Coach, manager, analyst (same format)', fr: 'Coach, gérant, analyste (même format)' } },
        { key: 'links', type: 'textarea', label: { en: 'Links, one per line: name | https://…', fr: 'Liens, un par ligne : nom | https://…' } },
      ] }],
    actions: [
      {
        key: 'team', channel: true, preview: true, label: { en: 'Post or update a team card', fr: "Publier ou mettre à jour la fiche d'une équipe" },
        help: { en: 'The card stays one message: post again in the same channel to update it.', fr: "La fiche reste un seul message : publie de nouveau dans le même salon pour la mettre à jour." },
        fields: [{ key: 'team', type: 'select', default: '', label: { en: 'Team', fr: 'Équipe' }, from: { list: 'teams', value: 'key', label: 'name' } }],
        async run({ cfg, body, publish }) {
          const t = cfg.teams.find((x) => x.key === body.team);
          if (!t) throw new Error(T('Pick a team.', 'Choisis une équipe.'));
          await publish(teamCard(t), `team:${t.key}`);
        },
      },
      {
        key: 'match', channel: true, label: { en: 'Announce a match or a result', fr: 'Annoncer un match ou un résultat' },
        fields: [
          { key: 'team', type: 'select', default: '', label: { en: 'Team', fr: 'Équipe' }, from: { list: 'teams', value: 'key', label: 'name' } },
          { key: 'opponent', type: 'text', label: { en: 'Opponent', fr: 'Adversaire' } },
          { key: 'when', type: 'text', label: { en: 'When, or the score', fr: 'Quand, ou le score' }, help: { en: 'Example: Saturday 8 pm, or 2 - 1', fr: 'Exemple : samedi 20 h, ou 2 - 1' } },
          { key: 'result', type: 'select', default: 'next', label: { en: 'Kind', fr: 'Type' }, options: [{ value: 'next', label: { en: 'Upcoming match', fr: 'Match à venir' } }, { value: 'win', label: { en: 'Victory', fr: 'Victoire' } }, { value: 'loss', label: { en: 'Defeat', fr: 'Défaite' } }] },
          { key: 'link', type: 'text', label: { en: 'Stream link (https, optional)', fr: 'Lien de diffusion (https, optionnel)' } },
        ],
        async run({ cfg, body, channel }) {
          const d = z.object({ team: z.string(), opponent: z.string().trim().min(1).max(80), when: z.string().trim().min(1).max(100), result: z.enum(['next', 'win', 'loss']), link: https }).parse({ team: body.team, opponent: body.opponent, when: body.when, result: body.result, link: body.link });
          const t = cfg.teams.find((x) => x.key === d.team);
          if (!t) throw new Error(T('Pick a team.', 'Choisis une équipe.'));
          const title = { next: `📅 ${T('Next match', 'Prochain match')}`, win: `🏆 ${T('Victory', 'Victoire')}`, loss: `💔 ${T('Defeat', 'Défaite')}` }[d.result];
          const text = `## ${title}\n**${t.name}** vs **${d.opponent}**\n${d.when}`;
          await channel.send(v2.msg(v2.card({ color: d.result === 'win' ? 0x23a559 : d.result === 'loss' ? 0xf23f43 : v2.hex(t.color), parts: [t.logo ? v2.section(text, v2.thumb(t.logo)) : v2.text(text), d.link ? v2.row(v2.button(d.link, T('Watch', 'Regarder'))) : null] })));
        },
      },
    ],
  };
};
