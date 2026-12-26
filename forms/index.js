export default ({ z, discord, client, db, tr, now, v2, send, shared = (f) => f }) => {
  if (!send) throw new Error('needs GuildOP 1.8.0 or newer. Update GuildOP first.');
  const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = discord;
  const snowflake = z.string().regex(/^\d{17,20}$/);
  const roles = z.array(snowflake).max(20).default([]);
  const T = (en, fr) => tr({ en, fr });
  const clean = (s) => String(s).replace(/```/g, "'''");
  // ---- Questions -------------------------------------------------------------
  // Older settings kept them as text, one per line: "*" = required, ">" = long answer.
  const KINDS = ['short', 'long', 'choice', 'choices', 'list', 'yesno', 'file', 'user'];
  const question = z.object({
    key: z.string().regex(/^[a-z0-9]{2,12}$/), label: z.string().trim().min(1).max(45), help: z.string().trim().max(100).default(''),
    type: z.enum(KINDS).default('short'), options: z.string().max(1500).default(''), required: z.boolean().default(true),
  });
  const fromText = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 5).map((l, n) => {
    const label = l.replace(/^[*>]+\s*/, '') || '…';
    return { key: `q${n}`, label: label.slice(0, 45), help: '', type: /^\*?>/.test(l) ? 'long' : 'short', options: '', required: /^>?\*/.test(l) };
  });
  const questionsSchema = z.preprocess((v) => (typeof v === 'string' ? fromText(v) : v), z.array(question).max(5).default([]));
  const questionsField = { key: 'questions', type: 'list', idKey: 'key', itemLabel: 'label', max: 5, label: { en: 'Questions', fr: 'Questions' }, help: { en: 'Discord allows 5 at most.', fr: 'Discord en permet 5 au maximum.' }, addLabel: { en: 'Add a question', fr: 'Ajouter une question' },
    blank: { label: '', help: '', type: 'short', options: '', required: true },
    fields: [
      { key: 'label', type: 'text', label: { en: 'Question', fr: 'Question' } },
      { key: 'type', type: 'select', label: { en: 'Kind of answer', fr: 'Genre de réponse' }, options: [
        { value: 'short', label: { en: 'Short text', fr: 'Texte court' } }, { value: 'long', label: { en: 'Long text', fr: 'Texte long' } }, { value: 'choice', label: { en: 'One choice', fr: 'Un seul choix' } }, { value: 'choices', label: { en: 'Several choices', fr: 'Plusieurs choix' } },
        { value: 'list', label: { en: 'Dropdown menu', fr: 'Menu déroulant' } }, { value: 'yesno', label: { en: 'A box to check', fr: 'Une case à cocher' } }, { value: 'user', label: { en: 'A member', fr: 'Un membre' } }, { value: 'file', label: { en: 'Files or pictures', fr: 'Fichiers ou images' } }] },
      { key: 'options', type: 'textarea', label: { en: 'Choices, one per line', fr: 'Choix, un par ligne' }, help: { en: 'For choices (2 to 10) and menus (up to 25).', fr: 'Pour les choix (2 à 10) et les menus (25 au maximum).' } },
      { key: 'help', type: 'text', label: { en: 'Small help under the question (optional)', fr: 'Petite aide sous la question (optionnel)' } },
      { key: 'required', type: 'bool', label: { en: 'Must be answered', fr: 'Réponse obligatoire' } },
    ] };
  // A question whose choices are not written yet becomes a text, so the form always opens.
  const ready = (q) => {
    const options = [...new Set(q.options.split('\n').map((o) => o.trim().slice(0, 100)).filter(Boolean))];
    const needs = { choice: 2, choices: 1, list: 1 }[q.type];
    const type = needs && options.length < needs ? 'short' : q.type === 'choice' && options.length > 10 ? 'list' : q.type;
    return { ...q, type, options };
  };
  const ask = (id, title, list) => {
    if (v2.form) return v2.form(id, title, list.map(ready).map((q) => ({ id: q.key, label: q.label, help: q.help, type: q.type, options: q.options, required: q.required, files: 5, max: q.type === 'long' ? 1000 : 200 })));
    // GuildOP 1.8 only knows text.
    return new ModalBuilder().setCustomId(id).setTitle(title.slice(0, 45)).addComponents(list.map((q) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(q.key).setLabel(q.label).setStyle(q.type === 'long' ? TextInputStyle.Paragraph : TextInputStyle.Short).setRequired(q.required).setMaxLength(q.type === 'long' ? 1000 : 200))));
  };
  // The answers as text to keep, and the files, whose links die after a while: they are posted again.
  const readAnswers = shared((i, list) => {
    const got = v2.answers ? v2.answers(i) : Object.fromEntries([...i.fields.fields].map(([k, f]) => [k, f.value ?? '']));
    const files = [];
    const answers = list.map(ready).map((q) => {
      const a = got[q.key];
      if (q.type === 'file') { files.push(...(a || [])); return { q: q.label, a: (a || []).map((f) => `📎 ${f.name}`).join('\n') }; }
      return { q: q.label, a: q.type === 'yesno' ? (a ? `✅ ${T('Yes', 'Oui')}` : T('No', 'Non')) : q.type === 'user' && a ? `<@${a}>` : Array.isArray(a) ? a.join(', ') : String(a ?? '') };
    });
    return { answers, files: files.map((f) => ({ attachment: f.url, name: f.name })) };
  });

  const render = shared((e, f) => {
    const status = { open: `🟡 ${T('Waiting', 'En attente')}`, accepted: `🟢 ${T('Accepted', 'Accepté')}`, denied: `🔴 ${T('Denied', 'Refusé')}` }[e.status];
    return v2.msg(v2.card({ color: e.status === 'accepted' ? 0x23a559 : e.status === 'denied' ? 0xf23f43 : v2.hex(f?.color), parts: [
      v2.text(`${e.status === 'open' && f?.pingRoles.length ? `${f.pingRoles.map((r) => `<@&${r}>`).join(' ')}\n` : ''}## 📋 ${e.form_name} #${e.id}\n<@${e.user_id}> (\`${e.user_id}\`)`), v2.sep(),
      ...JSON.parse(e.answers).map((a) => v2.text(`**${a.q}**\n${a.a ? `\`\`\`\n${clean(a.a).slice(0, 700)}\n\`\`\`` : '—'}`)),
      v2.text(`${status}${e.decided_by ? ` · <@${e.decided_by}>` : ''}`),
      e.status === 'open' ? v2.row(v2.button(`forms:decide:${e.id}:accepted`, T('Accept', 'Accepter'), 'success'), v2.button(`forms:decide:${e.id}:denied`, T('Deny', 'Refuser'), 'danger')) : null,
    ] }), { roles: e.status === 'open' ? f?.pingRoles ?? [] : [] });
  });

  return {
    memberLanguage: true,
    schema: z.object({
      keepDays: z.number().int().min(0).max(3650).default(365),
      forms: z.array(z.object({
        key: z.string().regex(/^[a-z0-9]{2,12}$/), name: z.string().trim().min(1).max(45), description: z.string().max(1500).default(''), button: z.string().trim().min(1).max(80).default(() => tr({ en: 'Apply' })),
        color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#5865f2'), questions: questionsSchema,
        reviewChannel: snowflake.nullable().default(null), reviewerRoles: roles, pingRoles: roles, submitRoles: roles, acceptRoles: roles, removeRoles: roles,
        cooldownHours: z.number().int().min(0).max(8760).default(24), acceptText: z.string().max(1000).default(''), denyText: z.string().max(1000).default(''),
      })).max(15).default([]),
    }),
    fields: [
      { key: 'keepDays', type: 'number', label: { en: 'Erase decided answers after (days, 0 = keep)', fr: 'Effacer les réponses traitées après (jours, 0 = garder)' } },
      { key: 'forms', type: 'list', idKey: 'key', itemLabel: 'name', max: 15, label: { en: 'Forms', fr: 'Formulaires' }, addLabel: { en: 'Add a form', fr: 'Ajouter un formulaire' },
        blank: { name: '', description: '', button: tr({ en: 'Apply' }), color: '#5865f2', questions: [], reviewChannel: null, reviewerRoles: [], pingRoles: [], submitRoles: [], acceptRoles: [], removeRoles: [], cooldownHours: 24, acceptText: '', denyText: '' },
        fields: [
          { key: 'name', type: 'text', label: { en: 'Name', fr: 'Nom' } },
          { key: 'description', type: 'textarea', label: { en: 'Text of the panel', fr: 'Texte du panneau' } },
          { key: 'button', type: 'text', label: { en: 'Button text', fr: 'Texte du bouton' } },
          { key: 'color', type: 'color', label: { en: 'Color', fr: 'Couleur' } },
          questionsField,
          { key: 'reviewChannel', type: 'channel', label: { en: 'Channel that receives the answers', fr: 'Salon qui reçoit les réponses' } },
          { key: 'reviewerRoles', type: 'roles', label: { en: 'Roles that accept or deny', fr: 'Rôles qui acceptent ou refusent' } },
          { key: 'pingRoles', type: 'roles', label: { en: 'Roles to ping', fr: 'Rôles à mentionner' } },
          { key: 'submitRoles', type: 'roles', label: { en: 'Roles given when sent', fr: "Rôles donnés à l'envoi" } },
          { key: 'acceptRoles', type: 'roles', label: { en: 'Roles given when accepted', fr: 'Rôles donnés si accepté' } },
          { key: 'removeRoles', type: 'roles', label: { en: 'Roles removed once decided', fr: 'Rôles retirés après la décision' } },
          { key: 'cooldownHours', type: 'number', label: { en: 'Hours before sending again', fr: 'Heures avant un nouvel envoi' } },
          { key: 'acceptText', type: 'textarea', label: { en: 'Private message when accepted (empty = none)', fr: 'Message privé si accepté (vide = aucun)' } },
          { key: 'denyText', type: 'textarea', label: { en: 'Private message when denied (empty = none)', fr: 'Message privé si refusé (vide = aucun)' } },
        ] },
    ],
    previews: ({ cfg, member }) => cfg.forms.slice(0, 1).map((f) => ({ label: { en: 'What the staff gets', fr: 'Ce que le staff reçoit' }, payload: () => render({ id: 1, form_name: f.name, user_id: member.id, status: 'open', answers: JSON.stringify(f.questions.map((x) => ({ q: x.label, a: '…' }))) }, f) })),
    presets: [
      { key: 'staff', label: { en: 'Staff application', fr: 'Candidature staff' }, config: { forms: [{ key: 'staff', name: T('Join the staff', 'Rejoindre le staff'), description: T('We are looking for calm people with time to give.', 'On cherche des personnes calmes qui ont du temps à donner.'), button: T('Apply', 'Postuler'), color: '#5865f2', questions: fromText(T('*Your age range\n*Hours per week you can give\n>Your experience\n*>Why you?\n*>Two members argue in chat. What do you do?', "*Ta tranche d'âge\n*Heures disponibles par semaine\n>Ton expérience\n*>Pourquoi toi ?\n*>Deux membres se chicanent. Que fais-tu ?")), reviewChannel: null, reviewerRoles: [], pingRoles: [], submitRoles: [], acceptRoles: [], removeRoles: [], cooldownHours: 24, acceptText: '', denyText: '' }] } },
      { key: 'whitelist', label: { en: 'Roleplay whitelist', fr: 'Whitelist RP' }, config: { forms: [{ key: 'white', name: T('Whitelist', 'Whitelist'), description: T('Tell us about your character to get access to the city.', "Parle-nous de ton personnage pour avoir accès à la ville."), button: T('Start', 'Commencer'), color: '#f97316', questions: fromText(T('*Name of your character\n*Age of your character\n*>Their story\n*>What is metagaming?\n*>What is powergaming?', "*Nom de ton personnage\n*Âge de ton personnage\n*>Son histoire\n*>Qu'est-ce que le metagaming ?\n*>Qu'est-ce que le powergaming ?")), reviewChannel: null, reviewerRoles: [], pingRoles: [], submitRoles: [], acceptRoles: [], removeRoles: [], cooldownHours: 24, acceptText: '', denyText: '' }] } },
    ],
    actions: [{
      key: 'panel', channel: true, preview: true, label: { en: 'Post a form', fr: 'Publier un formulaire' },
      fields: [{ key: 'form', type: 'select', default: '', label: { en: 'Form', fr: 'Formulaire' }, from: { list: 'forms', value: 'key', label: 'name' } }],
      async run({ cfg, body, publish }) {
        const f = cfg.forms.find((x) => x.key === body.form);
        if (!f) throw new Error(T('Pick a form.', 'Choisis un formulaire.'));
        if (!f.questions.length) throw new Error(T('This form has no question.', "Ce formulaire n'a aucune question."));
        if (!f.reviewChannel) throw new Error(T('Pick the channel that receives the answers.', 'Choisis le salon qui reçoit les réponses.'));
        await publish(v2.msg(v2.card({ color: v2.hex(f.color), parts: [v2.text(`## 📋 ${f.name}\n${f.description}`), v2.row(v2.button(`forms:open:${f.key}`, f.button, 'primary'))] })), `form:${f.key}`);
      },
    }],
    userData: [{ table: 'forms_entries', column: 'user_id', hide: ['decided_by'], label: { en: 'Your answers to forms and applications', fr: 'Tes réponses aux formulaires et candidatures' } }],
    tables: ['forms_entries'],
    migrations: [`CREATE TABLE forms_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, form TEXT NOT NULL, form_name TEXT NOT NULL, user_id TEXT NOT NULL, answers TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', decided_by TEXT, created_at INTEGER NOT NULL);
      CREATE INDEX forms_who ON forms_entries (guild_id, user_id, form);`],
    async interactions(i, { cfg, args: [what, id, verdict] }) {
      const no = (text) => i.reply({ content: text, flags: 64 });
      if (what === 'open' || what === 'send') {
        const f = cfg.forms.find((x) => x.key === id);
        if (!f) return no(T('This form no longer exists.', "Ce formulaire n'existe plus."));
        const last = db.get('SELECT status, created_at FROM forms_entries WHERE guild_id = ? AND user_id = ? AND form = ? ORDER BY id DESC LIMIT 1', i.guildId, i.user.id, f.key);
        if (last?.status === 'open') return no(T('Your answers are already with the staff.', "Tes réponses sont déjà entre les mains de l'équipe."));
        if (last && last.created_at + f.cooldownHours * 3600 > now()) return no(`⏳ ${T('You can send it again', 'Tu pourras le renvoyer')} <t:${last.created_at + f.cooldownHours * 3600}:R>.`);
        if (what === 'open') {
          return i.showModal(ask(`forms:send:${f.key}`, f.name, f.questions));
        }
        const { answers, files } = readAnswers(i, f.questions);
        await i.deferReply({ flags: 64 });
        const end = (text) => i.editReply({ content: text });
        const row = Number(db.run('INSERT INTO forms_entries (guild_id, form, form_name, user_id, answers, created_at) VALUES (?, ?, ?, ?, ?, ?)', i.guildId, f.key, f.name, i.user.id, JSON.stringify(answers), now()).lastInsertRowid);
        const sent = await send(i.guildId, f.reviewChannel, render(db.get('SELECT * FROM forms_entries WHERE id = ?', row), f));
        if (!sent) { db.run('DELETE FROM forms_entries WHERE id = ?', row); return end(T('The staff channel is not reachable. Tell an admin.', 'Le salon du staff est inaccessible. Avise un admin.')); }
        if (files.length) await send(i.guildId, f.reviewChannel, { content: `📎 ${f.name} #${row}`, files });
        if (f.submitRoles.length) await i.member.roles.add(f.submitRoles, `Form ${f.name}`).catch(() => {});
        return end(`✅ ${T('Sent. The staff will answer you.', "Envoyé. L'équipe te répondra.")}`);
      }
      if (what !== 'decide' || !['accepted', 'denied'].includes(verdict)) return;
      const e = db.get('SELECT * FROM forms_entries WHERE id = ? AND guild_id = ?', Number(id), i.guildId);
      const f = e && cfg.forms.find((x) => x.key === e.form);
      if (!f) return no(T('This entry no longer exists.', "Cette réponse n'existe plus."));
      if (!f.reviewerRoles.some((r) => i.member.roles.cache.has(r))) return no(T('You cannot decide on this form.', 'Tu ne peux pas décider pour ce formulaire.'));
      if (e.status !== 'open') return no(T('Already decided.', 'Déjà traité.'));
      db.run('UPDATE forms_entries SET status = ?, decided_by = ? WHERE id = ?', verdict, i.user.id, e.id);
      await i.update(render({ ...e, status: verdict, decided_by: i.user.id }, f));
      const m = await i.guild.members.fetch(e.user_id).catch(() => null);
      if (!m) return;
      if (verdict === 'accepted' && f.acceptRoles.length) await m.roles.add(f.acceptRoles, `Form ${f.name}`).catch(() => {});
      if (f.removeRoles.length) await m.roles.remove(f.removeRoles, `Form ${f.name}`).catch(() => {});
      const text = verdict === 'accepted' ? f.acceptText : f.denyText;
      if (text) await m.send(`**${i.guild.name}** · ${f.name}\n${text}`).catch(() => {});
    },
    jobs: [{ every: 6 * 3600_000, async run({ cfg, guildId }) { if (cfg.keepDays) db.run("DELETE FROM forms_entries WHERE guild_id = ? AND status != 'open' AND created_at < ?", guildId, now() - cfg.keepDays * 86400); } }],
  };
};
