export default ({ fill, z, client, db, tr, v2, discord, shared = (f) => f }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { SlashCommandBuilder, PermissionFlagsBits: P } = discord;
  const T = (en, fr) => tr({ en, fr });
  const now = () => Math.floor(Date.now() / 1000);
  const UNITS = { m: 60, h: 3600, d: 86400, w: 604800 };
  const parse = (text) => {
    const clean = String(text ?? '').toLowerCase().replace(/\s+/g, '');
    if (!clean) return 0;
    const parts = [...clean.matchAll(/(\d+)([mhdw])/g)];
    if (!parts.length || parts.map((p) => p[0]).join('') !== clean) return null;
    return parts.reduce((sum, [, n, u]) => sum + Number(n) * UNITS[u], 0);
  };

  const tally = (poll) => {
    const options = JSON.parse(poll.options);
    const votes = db.all('SELECT choice, COUNT(*) AS n FROM poll_choices WHERE poll_id = ? GROUP BY choice', poll.id);
    const counts = options.map((_, i) => votes.find((v) => v.choice === i)?.n ?? 0);
    const voters = db.get('SELECT COUNT(DISTINCT user_id) AS n FROM poll_choices WHERE poll_id = ?', poll.id).n;
    return { options, counts, voters, total: counts.reduce((a, b) => a + b, 0) };
  };

  const drawn = v2.bar ?? ((n, total) => { const w = total ? Math.round((n / total) * 12) : 0; return `${'▰'.repeat(w)}${'▱'.repeat(12 - w)} `; });

  // Everyone reads the card, so it stays in the language of the site.
  const render = shared((poll, cfg) => {
    const { options, counts, voters, total } = tally(poll);
    const top = Math.max(...counts);
    const secret = cfg.hideResults && !poll.closed;
    const lines = options.map((o, i) => {
      const pct = total ? Math.round((counts[i] / total) * 100) : 0;
      if (secret) return `**${i + 1}. ${o}**`;
      return `**${i + 1}. ${o}**${poll.closed && counts[i] === top && top > 0 ? ' 🏆' : ''}\n${drawn(counts[i], total, { after: ' ' })}**${pct}%** · ${counts[i]}`;
    });
    const hint = poll.closed ? T('Poll closed', 'Sondage terminé')
      : poll.max_choices > 1 ? fill(T('Pick up to {n}', "Choisis jusqu'à {n}"), { n: poll.max_choices })
        : poll.allow_change ? T('You can change your vote', 'Tu peux changer ton vote') : T('One vote, final', 'Un seul vote, définitif');
    const buttons = options.map((o, i) => v2.button(`polls:vote:${poll.id}:${i}`, `${i + 1}. ${o}`, poll.closed ? 'secondary' : 'primary').setDisabled(!!poll.closed));
    const parts = [
      v2.text(`## 📊 ${poll.question}`), v2.sep(), v2.text(lines.join('\n\n')), v2.sep(),
      v2.text(`-# ${voters} ${T('voters', 'votants')} · ${secret ? `${T('results at the end', 'résultats à la fin')} · ` : ''}${hint}${poll.ends_at && !poll.closed ? ` · ${T('ends', 'fin')} <t:${poll.ends_at}:R>` : ''}`),
      ...(buttons.length ? [v2.row(buttons.slice(0, 5)), buttons.length > 5 ? v2.row(buttons.slice(5, 10)) : null] : []),
      poll.closed ? null : v2.row(v2.button(`polls:manage:${poll.id}`, T('Manage', 'Gérer'), 'secondary', '⚙️')),
    ];
    return v2.msg(v2.card({ color: poll.closed ? 0x80848e : v2.hex(cfg.color), parts }));
  });

  async function close(poll, cfg) {
    db.run('UPDATE polls SET closed = 1 WHERE id = ?', poll.id);
    const msg = await client.guilds.cache.get(poll.guild_id)?.channels.cache.get(poll.channel_id)?.messages.fetch(poll.message_id).catch(() => null);
    await msg?.edit(render({ ...poll, closed: 1 }, cfg));
  }

  async function create(cfg, guild, channel, input) {
    const { user } = input;
    const question = String(input.question ?? '').trim().slice(0, 200);
    const options = input.options.map((o) => o.trim().slice(0, 80)).filter(Boolean).slice(0, 10);
    if (!question || options.length < 2) throw Object.assign(new Error(T('Write a question and at least 2 options.', 'Écris une question et au moins 2 options.')), { code: 400 });
    const secs = parse(cfg.defaultDuration);
    if (secs === null) throw Object.assign(new Error(T('Bad default duration in the settings.', 'Durée par défaut invalide dans les réglages.')), { code: 400 });
    if (cfg.style === 'native') {
      const hours = Math.min(768, Math.max(1, Math.round((secs || 86400) / 3600)));
      return { msg: await channel.send({ poll: { question: { text: question }, answers: options.map((text) => ({ text: text.slice(0, 55) })), duration: hours, allowMultiselect: cfg.maxChoices > 1 } }) };
    }
    const id = Number(db.run('INSERT INTO polls (guild_id, channel_id, user_id, question, options, created_at, ends_at, max_choices, allow_change) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      guild.id, channel.id, user, question, JSON.stringify(options), now(), secs ? now() + secs : null, Math.min(cfg.maxChoices, options.length), cfg.allowChange ? 1 : 0).lastInsertRowid);
    const msg = await channel.send(render(db.get('SELECT * FROM polls WHERE id = ?', id), cfg));
    db.run('UPDATE polls SET message_id = ? WHERE id = ?', msg.id, id);
    return { id, msg };
  }

  return {
    schema: z.object({
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#5865f2'),
      allowChange: z.boolean().default(true),
      maxChoices: z.number().int().min(1).max(10).default(1),
      defaultDuration: z.string().max(20).default(''),
      hideResults: z.boolean().default(false),
      style: z.enum(['card', 'native']).default('card'),
    }),
    fields: [
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
      { key: 'style', type: 'select', label: { en: 'Kind of poll', fr: 'Genre de sondage' }, help: { en: "Discord's own polls work with screen readers and show who voted. They always end, after 32 days at most.", fr: "Les sondages de Discord fonctionnent avec les lecteurs d'écran et montrent qui a voté. Ils se terminent toujours, après 32 jours au maximum." }, options: [{ value: 'card', label: { en: 'Card with your colors', fr: 'Carte à tes couleurs' } }, { value: 'native', label: { en: "Discord's own poll", fr: 'Sondage de Discord' } }] },
      { key: 'hideResults', type: 'bool', label: { en: 'Hide the results until the poll closes', fr: "Cacher les résultats jusqu'à la fermeture" }, help: { en: 'Only for cards.', fr: 'Seulement pour les cartes.' } },
      { key: 'allowChange', type: 'bool', label: { en: 'Members can change their vote (single choice polls)', fr: 'Les membres peuvent changer leur vote (choix unique)' } },
      { key: 'maxChoices', type: 'number', label: { en: 'Choices per member (1 = single choice)', fr: 'Choix par membre (1 = choix unique)' } },
      { key: 'defaultDuration', type: 'text', suggest: ['1h', '1d', '3d', '1w'], label: { en: 'Close automatically after (e.g. 1h, 2d; empty = never)', fr: 'Fermer automatiquement après (ex. 1h, 2d ; vide = jamais)' } },
    ],
    previews: ({ cfg }) => cfg.style === 'native' ? [] : [{ label: { en: 'A poll', fr: 'Un sondage' }, payload: () => render({ id: 0, question: T('Movie night on Friday?', 'Soirée film vendredi ?'), options: JSON.stringify([T('Yes', 'Oui'), T('No', 'Non'), T('Maybe', 'Peut-être')]), closed: 0, max_choices: cfg.maxChoices, allow_change: cfg.allowChange, ends_at: parse(cfg.defaultDuration) ? now() + parse(cfg.defaultDuration) : null }, cfg) }],
    actions: [{
      key: 'create',
      channel: true,
      label: { en: 'Create a poll', fr: 'Créer un sondage' },
      help: { en: 'Posts a live results card. Staff close it with the ⚙️ button.', fr: 'Publie une carte aux résultats en direct. Le personnel la ferme avec le bouton ⚙️.' },
      fields: [
        { key: 'question', type: 'text', label: { en: 'Question', fr: 'Question' } },
        { key: 'options', type: 'textarea', label: { en: 'Options (one per line, 2 to 10)', fr: 'Options (une par ligne, de 2 à 10)' } },
      ],
      async run({ cfg, guild, channel, body }) {
        const { id, msg } = await create(cfg, guild, channel, { question: body.question, options: String(body.options ?? '').split('\n'), user: '0' });
        return { message: `${id ? `#${id} → ` : ''}#${channel.name}`, url: msg.url };
      },
    }],
    memberLanguage: true,
    commands: [{
      data: new SlashCommandBuilder().setName('poll').setNameLocalizations({ fr: 'sondage' }).setDescription('Ask a question to the channel').setDescriptionLocalizations({ fr: 'Poser une question au salon' }).setDefaultMemberPermissions(P.ManageMessages).setContexts(0)
        .addStringOption((o) => o.setName('question').setDescription('The question').setDescriptionLocalizations({ fr: 'La question' }).setRequired(true).setMaxLength(200))
        .addStringOption((o) => o.setName('answers').setNameLocalizations({ fr: 'réponses' }).setDescription('Separated by | (empty = yes or no)').setDescriptionLocalizations({ fr: 'Séparées par | (vide = oui ou non)' }).setMaxLength(900))
        .addStringOption((o) => o.setName('duration').setNameLocalizations({ fr: 'durée' }).setDescription('1h, 2d (empty = the one in the settings)').setDescriptionLocalizations({ fr: '1h, 2j (vide = celle des réglages)' }).setMaxLength(20))
        .addStringOption((o) => o.setName('style').setDescription('Card, or the poll of Discord').setDescriptionLocalizations({ fr: 'Carte, ou le sondage de Discord' }).addChoices({ name: 'Card', name_localizations: { fr: 'Carte' }, value: 'card' }, { name: 'Discord', value: 'native' })),
      async execute(i, { cfg }) {
        if (!i.channel?.permissionsFor(i.guild.members.me)?.has(['ViewChannel', 'SendMessages'])) return i.reply({ content: T('I cannot write in this channel.', 'Je ne peux pas écrire dans ce salon.'), flags: 64 });
        await i.deferReply({ flags: 64 });
        const answers = i.options.getString('answers')?.split('|') ?? [shared(() => T('Yes', 'Oui'))(), shared(() => T('No', 'Non'))()];
        try {
          const { msg } = await create({ ...cfg, style: i.options.getString('style') ?? cfg.style, defaultDuration: i.options.getString('duration') ?? cfg.defaultDuration }, i.guild, i.channel, { question: i.options.getString('question'), options: answers, user: i.user.id });
          await i.editReply(`✅ ${msg.url}`);
        } catch (e) { if (e.code !== 400) throw e; await i.editReply(e.message); }
      },
    }],
    userData: [
      { table: 'polls', column: 'user_id', onDelete: 'anonymize', label: { en: 'Polls you created', fr: 'Sondages que tu as créés' } },
      { table: 'poll_votes', column: 'user_id', label: { en: 'Your votes in polls (old format)', fr: 'Tes votes aux sondages (ancien format)' } },
      { table: 'poll_choices', column: 'user_id', label: { en: 'Your votes in polls', fr: 'Tes votes aux sondages' } },
    ],
    tables: ['polls', 'poll_votes', 'poll_choices'],
    migrations: [
      `CREATE TABLE polls (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT, message_id TEXT, user_id TEXT NOT NULL, question TEXT NOT NULL, options TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
       CREATE TABLE poll_votes (poll_id INTEGER NOT NULL, user_id TEXT NOT NULL, choice INTEGER NOT NULL, PRIMARY KEY (poll_id, user_id));`,
      `ALTER TABLE polls ADD COLUMN ends_at INTEGER;
       ALTER TABLE polls ADD COLUMN max_choices INTEGER NOT NULL DEFAULT 1;
       ALTER TABLE polls ADD COLUMN allow_change INTEGER NOT NULL DEFAULT 1;
       CREATE TABLE poll_choices (poll_id INTEGER NOT NULL, user_id TEXT NOT NULL, choice INTEGER NOT NULL, PRIMARY KEY (poll_id, user_id, choice));
       INSERT INTO poll_choices SELECT poll_id, user_id, choice FROM poll_votes;`,
    ],
    async interactions(i, { cfg, args }) {
      const [kind, id, choice] = args;
      const poll = db.get('SELECT * FROM polls WHERE id = ? AND guild_id = ?', Number(id), i.guildId);
      if (!poll) return i.reply({ content: T('Unknown poll.', 'Sondage inconnu.'), flags: 64 });
      if (kind === 'manage') {
        if (!i.member.permissions.has(P.ManageGuild)) return i.reply({ content: T('Only staff can manage polls.', 'Seul le personnel peut gérer les sondages.'), flags: 64 });
        return i.reply(v2.msg(v2.card({ parts: [v2.text(`### ⚙️ ${poll.question}`), v2.row(v2.button(`polls:end:${poll.id}`, T('Close the poll', 'Fermer le sondage'), 'danger', '⏹️'))] }), { ephemeral: true }));
      }
      if (kind === 'end') {
        if (!i.member.permissions.has(P.ManageGuild)) return i.reply({ content: T('Only staff can do that.', 'Réservé au personnel.'), flags: 64 });
        await i.update(v2.msg(v2.card({ parts: [v2.text('✅')] }), { ephemeral: true }));
        return close(poll, cfg);
      }
      if (kind !== 'vote') return;
      if (poll.closed) return i.reply({ content: T('This poll is closed.', 'Ce sondage est fermé.'), flags: 64 });
      const n = Number(choice);
      const mine = db.all('SELECT choice FROM poll_choices WHERE poll_id = ? AND user_id = ?', poll.id, i.user.id).map((r) => r.choice);
      if (poll.max_choices === 1) {
        if (mine.length && !poll.allow_change) return i.reply({ content: T('You already voted.', 'Tu as déjà voté.'), flags: 64 });
        db.run('DELETE FROM poll_choices WHERE poll_id = ? AND user_id = ?', poll.id, i.user.id);
        if (!(mine.length === 1 && mine[0] === n)) db.run('INSERT INTO poll_choices (poll_id, user_id, choice) VALUES (?, ?, ?)', poll.id, i.user.id, n);
      } else if (mine.includes(n)) {
        db.run('DELETE FROM poll_choices WHERE poll_id = ? AND user_id = ? AND choice = ?', poll.id, i.user.id, n);
      } else if (mine.length >= poll.max_choices) {
        return i.reply({ content: fill(T('You can pick {n} at most. Tap one of yours to remove it.', 'Tu peux en choisir {n} au maximum. Reclique sur un de tes choix pour le retirer.'), { n: poll.max_choices }), flags: 64 });
      } else db.run('INSERT INTO poll_choices (poll_id, user_id, choice) VALUES (?, ?, ?)', poll.id, i.user.id, n);
      await i.update(render(poll, cfg));
    },
    jobs: [{
      every: 30_000,
      async run({ cfg, guildId }) {
        for (const p of db.all('SELECT * FROM polls WHERE guild_id = ? AND closed = 0 AND ends_at IS NOT NULL AND ends_at <= ?', guildId, now())) await close(p, cfg);
      },
    }],
  };
};
