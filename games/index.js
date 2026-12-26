export default ({ z, discord, db, tr, v2, send }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { SlashCommandBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const win = (g, u) => db.run('INSERT INTO games_wins (guild_id, user_id, wins) VALUES (?, ?, 1) ON CONFLICT(guild_id, user_id) DO UPDATE SET wins = wins + 1', g, u);

  const BALL = [{ en: 'Yes.', fr: 'Oui.' }, { en: 'No.', fr: 'Non.' }, { en: 'Without a doubt.', fr: 'Sans aucun doute.' }, { en: 'Ask again later.', fr: 'Redemande plus tard.' }, { en: 'Very unlikely.', fr: 'Très peu probable.' }, { en: 'The signs say yes.', fr: 'Les signes disent oui.' }, { en: 'Better not tell you now.', fr: 'Mieux vaut ne pas te le dire.' }, { en: 'Count on it.', fr: 'Compte là-dessus.' }];
  const RPS = { rock: ['🪨', 'scissors'], paper: ['📄', 'rock'], scissors: ['✂️', 'paper'] };
  // Question, right answer first, then three wrong ones.
  const TRIVIA = [
    [{ en: 'What is the largest planet?', fr: 'Quelle est la plus grande planète ?' }, ['Jupiter', { en: 'Saturn', fr: 'Saturne' }, { en: 'Earth', fr: 'Terre' }, 'Neptune']],
    [{ en: 'How many players start for a hockey team, goalie included?', fr: 'Combien de joueurs commencent pour une équipe de hockey, gardien compris ?' }, ['6', '5', '7', '11']],
    [{ en: 'Which year did Minecraft officially release?', fr: 'En quelle année Minecraft est-il officiellement sorti ?' }, ['2011', '2009', '2013', '2008']],
    [{ en: 'What is the capital of Canada?', fr: 'Quelle est la capitale du Canada ?' }, ['Ottawa', 'Toronto', { en: 'Montreal', fr: 'Montréal' }, 'Vancouver']],
    [{ en: 'Which metal is liquid at room temperature?', fr: 'Quel métal est liquide à température ambiante ?' }, [{ en: 'Mercury', fr: 'Mercure' }, { en: 'Lead', fr: 'Plomb' }, { en: 'Tin', fr: 'Étain' }, 'Zinc']],
    [{ en: 'Who painted the Mona Lisa?', fr: 'Qui a peint la Joconde ?' }, [{ en: 'Leonardo da Vinci', fr: 'Léonard de Vinci' }, { en: 'Michelangelo', fr: 'Michel-Ange' }, { en: 'Raphael', fr: 'Raphaël' }, 'Van Gogh']],
    [{ en: 'How many bits are in a byte?', fr: 'Combien de bits dans un octet ?' }, ['8', '4', '16', '10']],
    [{ en: 'Which river crosses Montreal?', fr: 'Quel fleuve borde Montréal ?' }, [{ en: 'Saint Lawrence', fr: 'Saint-Laurent' }, 'Fraser', 'Yukon', 'Mackenzie']],
    [{ en: 'In which game do you catch Pikachu?', fr: 'Dans quel jeu attrape-t-on Pikachu ?' }, ['Pokémon', 'Zelda', 'Digimon', 'Kirby']],
    [{ en: 'What gas do plants absorb?', fr: 'Quel gaz les plantes absorbent-elles ?' }, ['CO₂', 'O₂', 'N₂', 'H₂']],
    [{ en: 'How many strings on a standard guitar?', fr: 'Combien de cordes sur une guitare standard ?' }, ['6', '4', '5', '7']],
    [{ en: 'Which ocean is the largest?', fr: 'Quel est le plus grand océan ?' }, [{ en: 'Pacific', fr: 'Pacifique' }, { en: 'Atlantic', fr: 'Atlantique' }, { en: 'Indian', fr: 'Indien' }, { en: 'Arctic', fr: 'Arctique' }]],
    [{ en: 'What does HTTP 404 mean?', fr: 'Que veut dire HTTP 404 ?' }, [{ en: 'Not found', fr: 'Introuvable' }, { en: 'Forbidden', fr: 'Interdit' }, { en: 'Server error', fr: 'Erreur du serveur' }, { en: 'Moved', fr: 'Déplacé' }]],
    [{ en: 'Which animal sleeps standing up?', fr: 'Quel animal dort debout ?' }, [{ en: 'Horse', fr: 'Cheval' }, { en: 'Dog', fr: 'Chien' }, { en: 'Bear', fr: 'Ours' }, { en: 'Cat', fr: 'Chat' }]],
    [{ en: 'How many squares on a chessboard?', fr: "Combien de cases sur un échiquier ?" }, ['64', '81', '100', '49']],
  ];
  const lang = (s) => (typeof s === 'string' ? s : tr(s));

  // Tic-tac-toe lives entirely in the custom ids: games:t:<cell>:<X id>:<O id>:<turn>:<board>. Nothing to store.
  const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  const winner = (b) => { const l = LINES.find(([x, y, z2]) => b[x] !== '-' && b[x] === b[y] && b[y] === b[z2]); return l ? b[l[0]] : b.includes('-') ? null : 'draw'; };
  function ttt(b, x, o, turn) {
    const w = winner(b);
    const line = w === 'draw' ? `🤝 ${T('Draw!', 'Match nul !')}` : w ? `🏆 <@${w === 'X' ? x : o}> ${T('wins!', 'gagne !')}` : `${T('Turn of', 'Au tour de')} <@${turn === 'X' ? x : o}> ${turn === 'X' ? '❌' : '⭕'}`;
    const cell = (n) => v2.button(`games:t:${n}:${x}:${o}:${turn}:${b}`, b[n] === '-' ? '·' : b[n], b[n] === 'X' ? 'danger' : b[n] === 'O' ? 'primary' : 'secondary').setDisabled(b[n] !== '-' || !!w);
    return v2.msg(v2.card({ parts: [v2.text(`## ❌⭕ <@${x}> vs <@${o}>\n${line}`), ...[0, 3, 6].map((r) => v2.row(cell(r), cell(r + 1), cell(r + 2)))] }), { users: [x, o] });
  }

  const allowed = (i, cfg) => !cfg.channels.length || cfg.channels.includes(i.channelId);
  return {
    schema: z.object({ channels: z.array(snowflake).max(25).default([]) }),
    fields: [{ key: 'channels', type: 'channels', label: { en: 'Channels where games work (empty = everywhere)', fr: 'Salons où les jeux fonctionnent (vide = partout)' } }],
    userData: [{ table: 'games_wins', column: 'user_id', label: { en: 'Number of mini-games you won', fr: 'Nombre de mini-jeux que tu as gagnés' } }],
    tables: ['games_wins'],
    migrations: ['CREATE TABLE games_wins (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, wins INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, user_id));'],
    commands: [{
      data: new SlashCommandBuilder().setName('game').setDescription('Mini-games').setDescriptionLocalizations({ fr: 'Mini-jeux' }).setContexts(0)
        .addSubcommand((s) => s.setName('coin').setDescription('Flip a coin').setDescriptionLocalizations({ fr: 'Pile ou face' }))
        .addSubcommand((s) => s.setName('dice').setDescription('Roll dice').setDescriptionLocalizations({ fr: 'Lancer des dés' }).addIntegerOption((o) => o.setName('sides').setDescription('Sides (6)').setDescriptionLocalizations({ fr: 'Faces (6)' }).setMinValue(2).setMaxValue(1000)).addIntegerOption((o) => o.setName('count').setDescription('How many (1)').setDescriptionLocalizations({ fr: 'Combien (1)' }).setMinValue(1).setMaxValue(20)))
        .addSubcommand((s) => s.setName('8ball').setDescription('Ask the magic ball').setDescriptionLocalizations({ fr: 'Demande à la boule magique' }).addStringOption((o) => o.setName('question').setDescription('Your question').setDescriptionLocalizations({ fr: 'Ta question' }).setRequired(true).setMaxLength(200)))
        .addSubcommand((s) => s.setName('rps').setDescription('Rock, paper, scissors against the bot').setDescriptionLocalizations({ fr: 'Roche, papier, ciseaux contre le bot' }))
        .addSubcommand((s) => s.setName('trivia').setDescription('A question for everyone: first right answer wins').setDescriptionLocalizations({ fr: 'Une question pour tous : la première bonne réponse gagne' }))
        .addSubcommand((s) => s.setName('tictactoe').setDescription('Tic-tac-toe with someone').setDescriptionLocalizations({ fr: "Tic-tac-toe contre quelqu'un" }).addUserOption((o) => o.setName('user').setDescription('Opponent').setDescriptionLocalizations({ fr: 'Adversaire' }).setRequired(true)))
        .addSubcommand((s) => s.setName('top').setDescription('Who won the most games').setDescriptionLocalizations({ fr: 'Qui a gagné le plus de parties' })),
      async execute(i, { cfg }) {
        if (!allowed(i, cfg)) return i.reply({ content: `${T('Play in', 'Joue dans')} ${cfg.channels.map((c) => `<#${c}>`).join(' ')}`, flags: 64 });
        const say = (md, ...more) => i.reply(v2.msg(v2.card({ parts: [v2.text(md), ...more] })));
        switch (i.options.getSubcommand()) {
          case 'coin': return say(`## 🪙 ${Math.random() < 0.5 ? T('Heads', 'Pile') : T('Tails', 'Face')}`);
          case 'dice': {
            const sides = i.options.getInteger('sides') ?? 6;
            const rolls = Array.from({ length: i.options.getInteger('count') ?? 1 }, () => 1 + Math.floor(Math.random() * sides));
            return say(`## 🎲 ${rolls.join(' + ')}${rolls.length > 1 ? ` = ${rolls.reduce((a, b) => a + b)}` : ''}`);
          }
          case '8ball': return say(`> ${i.options.getString('question')}\n## 🎱 ${tr(pick(BALL))}`);
          case 'rps': return say(`## 🪨📄✂️ ${i.user}`, v2.row(Object.entries(RPS).map(([k, [e]]) => v2.button(`games:rps:${i.user.id}:${k}`, e))));
          case 'trivia': {
            const n = Math.floor(Math.random() * TRIVIA.length);
            const order = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
            return say(`## ❓ ${tr(TRIVIA[n][0])}\n-# ${T('One try each. First right answer wins.', 'Un essai chacun. La première bonne réponse gagne.')}`, v2.row(order.map((k) => v2.button(`games:q:${n}:${k ^ (n % 4)}`, lang(TRIVIA[n][1][k])))));
          }
          case 'tictactoe': {
            const u = i.options.getUser('user');
            if (u.bot || u.id === i.user.id) return i.reply({ content: T('Pick another member.', 'Choisis un autre membre.'), flags: 64 });
            return i.reply(ttt('---------', i.user.id, u.id, 'X'));
          }
          case 'top': {
            const rows = db.all('SELECT user_id, wins FROM games_wins WHERE guild_id = ? ORDER BY wins DESC LIMIT 10', i.guildId);
            return say(`## 🏆 ${T('Best players', 'Meilleurs joueurs')}\n${rows.map((r, n) => `**${n + 1}.** <@${r.user_id}> · ${r.wins}`).join('\n') || '—'}`);
          }
        }
      },
    }],
    async interactions(i, { args: [game, a, b, c, d, e] }) {
      const no = (text) => i.reply({ content: text, flags: 64 });
      if (game === 'rps') {
        if (a !== i.user.id) return no(T('This is not your game.', "Ce n'est pas ta partie."));
        if (!Object.hasOwn(RPS, b)) return;
        const bot = pick(Object.keys(RPS));
        const won = RPS[b][1] === bot;
        if (won) win(i.guildId, i.user.id);
        return i.update(v2.msg(v2.card({ parts: [v2.text(`## ${RPS[b][0]} vs ${RPS[bot][0]}\n${bot === b ? T('Draw!', 'Égalité !') : won ? `🏆 ${i.user} ${T('wins!', 'gagne !')}` : `🤖 ${T('The bot wins!', 'Le bot gagne !')}`}`)] })));
      }
      if (game === 'q') {
        const q = TRIVIA[Number(a)];
        if (!q) return;
        const tried = trivia.get(i.message.id) ?? new Set();
        if (tried.has(i.user.id)) return no(T('One try each!', 'Un essai chacun !'));
        trivia.set(i.message.id, tried.add(i.user.id));
        if (trivia.size > 200) trivia.delete(trivia.keys().next().value);
        if ((Number(b) ^ (Number(a) % 4)) !== 0) return no(`❌ ${T('No!', 'Non !')}`);
        win(i.guildId, i.user.id);
        trivia.delete(i.message.id);
        return i.update(v2.msg(v2.card({ color: 0x23a559, parts: [v2.text(`## ❓ ${tr(q[0])}\n✅ **${lang(q[1][0])}** · 🏆 ${i.user}`)] })));
      }
      if (game === 't') {
        const [cell, x, o, turn, board] = [Number(a), b, c, d, e];
        if (!/^[XO-]{9}$/.test(board ?? '') || board[cell] !== '-') return;
        if (i.user.id !== (turn === 'X' ? x : o)) return no(i.user.id === x || i.user.id === o ? T('Not your turn.', "Ce n'est pas ton tour.") : T('This is not your game.', "Ce n'est pas ta partie."));
        const next = board.slice(0, cell) + turn + board.slice(cell + 1);
        const w = winner(next);
        if (w && w !== 'draw') win(i.guildId, w === 'X' ? x : o);
        return i.update(ttt(next, x, o, turn === 'X' ? 'O' : 'X'));
      }
    },
  };
};
// Who already answered each open question. In memory: a restart only gives a second try.
const trivia = new Map();
