export default ({ z, client, db, tr, v2, discord }) => {
  if (!v2) throw new Error('needs a newer GuildOP (Components V2 support). Update GuildOP first.');
  const { PermissionFlagsBits: P } = discord;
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

  function render(poll, cfg) {
    const { options, counts, voters, total } = tally(poll);
    const top = Math.max(...counts);
    const bar = (n) => { const w = total ? Math.round((n / total) * 12) : 0; return `${'▰'.repeat(w)}${'▱'.repeat(12 - w)}`; };
    const lines = options.map((o, i) => {
      const pct = total ? Math.round((counts[i] / total) * 100) : 0;
      return `**${i + 1}. ${o}**${poll.closed && counts[i] === top && top > 0 ? ' 🏆' : ''}\n${bar(counts[i])} **${pct}%** · ${counts[i]}`;
    });
    const hint = poll.closed ? T('Poll closed', 'Sondage terminé')
      : poll.max_choices > 1 ? T(`Pick up to ${poll.max_choices}`, `Choisis jusqu'à ${poll.max_choices}`)
        : poll.allow_change ? T('You can change your vote', 'Tu peux changer ton vote') : T('One vote, final', 'Un seul vote, définitif');
    const buttons = options.map((o, i) => v2.button(`polls:vote:${poll.id}:${i}`, String(i + 1), poll.closed ? 'secondary' : 'primary').setDisabled(!!poll.closed));
    const parts = [
      v2.text(`## 📊 ${poll.question}`), v2.sep(), v2.text(lines.join('\n\n')), v2.sep(),
      v2.text(`-# ${voters} ${T('voters', 'votants')} · ${hint}${poll.ends_at && !poll.closed ? ` · ${T('ends', 'fin')} <t:${poll.ends_at}:R>` : ''}`),
      ...(buttons.length ? [v2.row(buttons.slice(0, 5)), buttons.length > 5 ? v2.row(buttons.slice(5, 10)) : null] : []),
      poll.closed ? null : v2.row(v2.button(`polls:manage:${poll.id}`, T('Manage', 'Gérer'), 'secondary', '⚙️')),
    ];
    return v2.msg(v2.card({ color: poll.closed ? 0x80848e : v2.hex(cfg.color), parts }));
  }

  async function close(poll, cfg) {
    db.run('UPDATE polls SET closed = 1 WHERE id = ?', poll.id);
    const msg = await client.guilds.cache.get(poll.guild_id)?.channels.cache.get(poll.channel_id)?.messages.fetch(poll.message_id).catch(() => null);
    await msg?.edit(render({ ...poll, closed: 1 }, cfg));
  }

  return {
    schema: z.object({
      color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#5865f2'),
      allowChange: z.boolean().default(true),
      maxChoices: z.number().int().min(1).max(10).default(1),
      defaultDuration: z.string().max(20).default(''),
    }),
    fields: [
      { key: 'color', type: 'color', label: { en: 'Card color', fr: 'Couleur de la carte' } },
      { key: 'allowChange', type: 'bool', label: { en: 'Members can change their vote (single choice polls)', fr: 'Les membres peuvent changer leur vote (choix unique)' } },
      { key: 'maxChoices', type: 'number', label: { en: 'Choices per member (1 = single choice)', fr: 'Choix par membre (1 = choix unique)' } },
      { key: 'defaultDuration', type: 'text', label: { en: 'Close automatically after (e.g. 1h, 2d; empty = never)', fr: 'Fermer automatiquement après (ex. 1h, 2d ; vide = jamais)' } },
    ],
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
        const question = String(body.question ?? '').trim().slice(0, 200);
        const options = String(body.options ?? '').split('\n').map((o) => o.trim().slice(0, 80)).filter(Boolean).slice(0, 10);
        if (!question || options.length < 2) throw Object.assign(new Error(T('Write a question and at least 2 options.', 'Écris une question et au moins 2 options.')), { code: 400 });
        const secs = parse(cfg.defaultDuration);
        if (secs === null) throw Object.assign(new Error(T('Bad default duration in the settings.', 'Durée par défaut invalide dans les réglages.')), { code: 400 });
        const id = Number(db.run('INSERT INTO polls (guild_id, channel_id, user_id, question, options, created_at, ends_at, max_choices, allow_change) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          guild.id, channel.id, 'panel', question, JSON.stringify(options), now(), secs ? now() + secs : null, Math.min(cfg.maxChoices, options.length), cfg.allowChange ? 1 : 0).lastInsertRowid);
        const msg = await channel.send(render(db.get('SELECT * FROM polls WHERE id = ?', id), cfg));
        db.run('UPDATE polls SET message_id = ? WHERE id = ?', msg.id, id);
        return { message: `#${id} → #${channel.name}` };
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
        return i.reply({ content: T(`You can pick ${poll.max_choices} at most. Tap one of yours to remove it.`, `Tu peux en choisir ${poll.max_choices} au maximum. Reclique sur un de tes choix pour le retirer.`), flags: 64 });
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
