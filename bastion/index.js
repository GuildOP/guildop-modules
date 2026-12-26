export default ({ z, discord, db, tr, now, v2, send, shared = (f) => f }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { SlashCommandBuilder, UserSelectMenuBuilder, ActionRowBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const T = (en, fr) => tr({ en, fr });

  // A fort per member. The mine makes gold by the hour, walls defend, the army attacks.
  const COL = { mine: 'mine', walls: 'walls', army: 'army' };
  const price = (level) => Math.round(80 * 1.55 ** level);
  const rate = (p, cfg) => Math.round(p.mine * 20 * cfg.goldPercent / 100);
  const store = (p) => 400 + p.mine * 300; // the mine stops when its store is full, so attacks and visits matter
  const load = (guildId, userId) => {
    db.run('INSERT OR IGNORE INTO bastion (guild_id, user_id, mined_at) VALUES (?, ?, ?)', guildId, userId, now());
    return db.get('SELECT * FROM bastion WHERE guild_id = ? AND user_id = ?', guildId, userId);
  };
  const waiting = (p, cfg) => Math.min(store(p), Math.floor((now() - p.mined_at) / 3600 * rate(p, cfg)));

  function view(p, cfg, note = '') {
    const up = (key, emoji, label) => v2.button(`bastion:${p.user_id}:up:${key}`, `${label} ${p[key] + 1} · ${price(p[key])} 🪙`, 'secondary', emoji).setDisabled(p.gold < price(p[key]) || p[key] >= 30);
    const ready = p.raid_at + cfg.raidMinutes * 60;
    return v2.msg(v2.card({ color: 0xf97316, parts: [
      v2.text(`## 🏰 ${T('Your bastion', 'Ton bastion')}\n🪙 **${p.gold}** · 🏆 **${p.trophies}**${note ? `\n> ${note}` : ''}`), v2.sep(),
      v2.text(`⛏️ ${T('Mine', 'Mine')} **${p.mine}** · ${rate(p, cfg)}/h · ${T('waiting', 'en attente')} **${waiting(p, cfg)}**/${store(p)}\n🧱 ${T('Walls', 'Murs')} **${p.walls}** · ⚔️ ${T('Army', 'Armée')} **${p.army}**\n🛡️ ${p.shield_until > now() ? `${T('Shield ends', 'Bouclier jusqu\'à')} <t:${p.shield_until}:R>` : T('No shield', 'Aucun bouclier')}`),
      v2.row(v2.button(`bastion:${p.user_id}:collect`, T('Collect', 'Récolter'), 'success', '🪙'), v2.button(`bastion:${p.user_id}:raid`, ready > now() ? T('Army resting', "L'armée se repose") : T('Attack', 'Attaquer'), 'danger', '⚔️').setDisabled(ready > now()), v2.button(`bastion:${p.user_id}:top`, T('Ranking', 'Classement'), 'secondary', '🏆')),
      v2.row(up('mine', '⛏️', T('Mine', 'Mine')), up('walls', '🧱', T('Walls', 'Murs')), up('army', '⚔️', T('Army', 'Armée'))),
      ready > now() ? v2.text(`-# ${T('Next attack', 'Prochaine attaque')} <t:${ready}:R>`) : null,
    ] }), { ephemeral: true });
  }

  function fight(me, foe, cfg) {
    const attack = me.army * (0.7 + Math.random() * 0.6);
    const defence = (foe.walls + foe.army * 0.3) * (0.7 + Math.random() * 0.6);
    const won = attack > defence;
    // Only the gold in the mine store and a tenth of the chest can be stolen: nobody is ever wiped out.
    const loot = won ? Math.min(Math.floor(waiting(foe, cfg) * 0.6 + foe.gold * 0.1), 200 + me.army * 150) : 0;
    db.tx(() => {
      db.run('UPDATE bastion SET gold = gold + ?, trophies = MAX(0, trophies + ?), raid_at = ?, shield_until = 0 WHERE guild_id = ? AND user_id = ?', loot, won ? 10 : -5, now(), me.guild_id, me.user_id);
      if (won) {
        const fromMine = Math.min(loot, Math.floor(waiting(foe, cfg) * 0.6));
        db.run('UPDATE bastion SET gold = MAX(0, gold - ?), mined_at = mined_at + ?, trophies = MAX(0, trophies - 5), shield_until = ? WHERE guild_id = ? AND user_id = ?', loot - fromMine, Math.floor(fromMine / Math.max(1, rate(foe, cfg)) * 3600), now() + cfg.shieldMinutes * 60, foe.guild_id, foe.user_id);
      } else db.run('UPDATE bastion SET trophies = trophies + 5 WHERE guild_id = ? AND user_id = ?', foe.guild_id, foe.user_id);
    });
    return { won, loot };
  }

  return {
    memberLanguage: true,
    schema: z.object({
      channel: snowflake.nullable().default(null),
      goldPercent: z.number().int().min(25).max(400).default(100),
      raidMinutes: z.number().int().min(5).max(1440).default(60),
      shieldMinutes: z.number().int().min(0).max(2880).default(240),
    }),
    fields: [
      { key: 'channel', type: 'channel', label: { en: 'Channel where battles are announced', fr: 'Salon où les batailles sont annoncées' } },
      { key: 'goldPercent', type: 'number', label: { en: 'Gold earned (%, 100 = normal)', fr: 'Or gagné (%, 100 = normal)' } },
      { key: 'raidMinutes', type: 'number', label: { en: 'Minutes between two attacks', fr: 'Minutes entre deux attaques' } },
      { key: 'shieldMinutes', type: 'number', label: { en: 'Shield after losing a battle (minutes)', fr: 'Bouclier après une défaite (minutes)' } },
    ],
    userData: [{ table: 'bastion', column: 'user_id', label: { en: 'Your Bastion game', fr: 'Ta partie de Bastion' } }],
    tables: ['bastion'],
    migrations: ['CREATE TABLE bastion (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, gold INTEGER NOT NULL DEFAULT 100, mine INTEGER NOT NULL DEFAULT 1, walls INTEGER NOT NULL DEFAULT 1, army INTEGER NOT NULL DEFAULT 1, trophies INTEGER NOT NULL DEFAULT 0, mined_at INTEGER NOT NULL, raid_at INTEGER NOT NULL DEFAULT 0, shield_until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild_id, user_id));'],
    commands: [{
      data: new SlashCommandBuilder().setName('bastion').setDescription('Build your fort and attack the others').setDescriptionLocalizations({ fr: 'Bâtis ton fort et attaque les autres' }).setContexts(0),
      async execute(i, { cfg }) { await i.reply(view(load(i.guildId, i.user.id), cfg)); },
    }],
    async interactions(i, { cfg, args: [owner, what, key] }) {
      if (owner !== i.user.id) return i.reply({ content: T('Open your own with /bastion.', 'Ouvre le tien avec /bastion.'), flags: 64 });
      const me = load(i.guildId, i.user.id);
      const again = (note) => i.update(view(load(i.guildId, i.user.id), cfg, note));
      if (what === 'collect') {
        const n = waiting(me, cfg);
        if (n) db.run('UPDATE bastion SET gold = gold + ?, mined_at = ? WHERE guild_id = ? AND user_id = ?', n, now(), i.guildId, i.user.id);
        return again(`+${n} 🪙`);
      }
      if (what === 'up' && Object.hasOwn(COL, key)) {
        const cost = price(me[key]);
        if (me.gold < cost || me[key] >= 30) return again(T('Not enough gold.', "Pas assez d'or."));
        // Gold waiting in the mine is paid first, or the new rate would apply to past hours.
        const n = key === 'mine' ? waiting(me, cfg) : 0;
        db.run(`UPDATE bastion SET gold = gold - ? + ?, ${COL[key]} = ${COL[key]} + 1${key === 'mine' ? `, mined_at = ${now()}` : ''} WHERE guild_id = ? AND user_id = ?`, cost, n, i.guildId, i.user.id);
        return again(T('Upgraded!', 'Amélioré !'));
      }
      if (what === 'top') {
        const rows = db.all('SELECT user_id, trophies FROM bastion WHERE guild_id = ? ORDER BY trophies DESC LIMIT 10', i.guildId);
        return i.reply(v2.msg(v2.card({ color: 0xf97316, parts: [v2.text(`## 🏆 ${T('Bastion ranking', 'Classement Bastion')}\n${rows.map((r, n) => `**${n + 1}.** <@${r.user_id}> · ${r.trophies} 🏆`).join('\n')}`)] }), { ephemeral: true }));
      }
      if (what === 'raid') return i.reply({ content: T('Who do you attack? They must have a bastion.', 'Qui attaques-tu ? Il lui faut un bastion.'), components: [new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`bastion:${i.user.id}:hit`))], flags: 64 });
      if (what === 'hit') {
        if (me.raid_at + cfg.raidMinutes * 60 > now()) return i.update({ content: T('Your army is resting.', 'Ton armée se repose.'), components: [] });
        const foe = db.get('SELECT * FROM bastion WHERE guild_id = ? AND user_id = ?', i.guildId, i.values[0]);
        if (!foe || foe.user_id === i.user.id) return i.update({ content: T('This member has no bastion.', "Ce membre n'a pas de bastion."), components: [] });
        if (foe.shield_until > now()) return i.update({ content: `🛡️ ${T('Protected until', "Protégé jusqu'à")} <t:${foe.shield_until}:t>`, components: [] });
        const r = fight(me, foe, cfg);
        const text = shared(() => (r.won ? `⚔️ <@${me.user_id}> ${T('broke through the walls of', 'a percé les murs de')} <@${foe.user_id}> · +${r.loot} 🪙` : `🧱 <@${foe.user_id}> ${T('pushed back', 'a repoussé')} <@${me.user_id}>`))();
        await i.update({ content: text, components: [] });
        await send(i.guildId, cfg.channel, { content: text, allowedMentions: { parse: [] } });
      }
    },
  };
};
