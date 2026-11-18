'use strict';
// AVCREW — Equipa: férias e ausências, tarefas, instruções de serviço
window.AV_EXT = window.AV_EXT || [];
window.AV_EXT.push((ctx) => {
  const { el, api, view, setTitle, toast, errorBox, getOptions } = ctx;
  const fmtD = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
  const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const isMgr = () => ctx.state.me.role.level >= 50;
  const ABS_ICON = { ferias: '🏖', folga: '☕', baixa: '🤒', formacao: '🎓', indisponivel: '⛔', outro: '•' };
  const ABS_STATUS = { pedido: ['A aguardar aprovação', 'warn'], aprovado: ['Aprovado', 'on'], rejeitado: ['Recusado', 'off'], cancelado: ['Cancelado', ''] };
  const field = (label, input, wide) => el('div', { class: 'field' + (wide ? ' wide' : '') }, el('label', {}, label), input);
  const inp = (type, value, attrs = {}) => { const i = el('input', { type, ...attrs }); i.value = value ?? ''; return i; };
  const sel = (opts, value, placeholder) => {
    const s = el('select', {}, placeholder !== undefined ? el('option', { value: '' }, placeholder) : '', ...opts.map(([v, l]) => el('option', { value: String(v) }, l)));
    s.value = value == null ? '' : String(value); return s;
  };

  // ======================= FÉRIAS & AUSÊNCIAS =======================
  async function absencesView() {
    const newBtn = el('button', { class: 'btn' }, '+ Pedir ausência');
    setTitle('Férias & ausências', [newBtn]);
    const formBox = el('div');
    const pendingBox = el('div');
    const listBox = el('div');
    let scope = isMgr() ? 'all' : 'mine';
    const tabs = el('div', { class: 'tabs' });
    if (isMgr()) {
      for (const [v, t] of [['all', 'Toda a equipa'], ['mine', 'As minhas']]) {
        const b = el('button', { class: 'tab' + (scope === v ? ' active' : '') }, t);
        b.addEventListener('click', () => { scope = v; tabs.querySelectorAll('.tab').forEach((x) => x.classList.remove('active')); b.classList.add('active'); load(); });
        tabs.append(b);
      }
    }
    view.append(formBox, pendingBox, tabs, listBox);

    let KINDS = [];
    newBtn.addEventListener('click', async () => {
      const people = isMgr() ? await getOptions('people') : [];
      const person = isMgr() ? sel(people.map((p) => [p.id, p.label]), '', 'Eu próprio') : null;
      const kind = sel(KINDS, 'ferias');
      const start = inp('date', today()); const end = inp('date', today());
      start.addEventListener('change', () => { if (end.value < start.value) end.value = start.value; });
      const note = inp('text', '', { maxlength: '500', placeholder: 'Opcional' });
      const msg = el('div', { class: 'msg error', hidden: '' });
      const form = el('form', { class: 'card form inline-form', novalidate: '' },
        el('h3', {}, isMgr() ? 'Registar ausência' : 'Pedir ausência'),
        el('div', { class: 'grid2' }, person ? field('Pessoa', person) : '', field('Tipo', kind), field('De', start), field('Até', end), field('Nota', note, true)),
        isMgr() ? el('p', { class: 'muted' }, 'Registada por um responsável para outra pessoa fica logo aprovada. O seu próprio pedido fica a aguardar aprovação.') : '',
        msg,
        el('div', { class: 'form-actions' }, el('button', { type: 'submit', class: 'btn' }, 'Guardar'), el('button', { type: 'button', class: 'ghost', onclick: () => formBox.replaceChildren() }, 'Cancelar')));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const r = await api('POST', '/api/absences', { person_id: person ? person.value || null : null, kind: kind.value, start_date: start.value, end_date: end.value, note: note.value });
        if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; return; }
        formBox.replaceChildren();
        if (r.data.conflicts && r.data.conflicts.length) {
          window.alert(`Atenção: já há serviços marcados nesse período:\n${r.data.conflicts.map((c) => `${c.code} · ${c.title} (${c.start})`).join('\n')}`);
        }
        toast(r.data.status === 'aprovado' ? 'Ausência registada' : 'Pedido enviado aos responsáveis');
        load();
      });
      formBox.replaceChildren(form);
    });

    const row = (a, canManage, myPid) => {
      const st = ABS_STATUS[a.status] || [a.status, ''];
      const actions = el('div', { class: 'my-actions' });
      if (canManage && a.status === 'pedido' && a.person_id !== myPid) {
        const ok = el('button', { class: 'btn' }, 'Aprovar');
        const no = el('button', { class: 'ghost' }, 'Recusar');
        ok.addEventListener('click', async () => { const r = await api('POST', `/api/absences/${a.id}/decide`, { approve: true }); toast(r.ok ? 'Aprovado' : r.data.message); load(); });
        no.addEventListener('click', async () => {
          const note = window.prompt('Motivo (opcional) — enviado à pessoa:'); if (note === null) return;
          const r = await api('POST', `/api/absences/${a.id}/decide`, { approve: false, note }); toast(r.ok ? 'Recusado' : r.data.message); load();
        });
        actions.append(ok, no);
      } else {
        actions.append(el('span', { class: 'pill ' + st[1] }, st[0]));
      }
      if (['pedido', 'aprovado'].includes(a.status) && (a.person_id === myPid || canManage) && a.end_date >= today()) {
        const c = el('button', { class: 'link-btn' }, 'Cancelar');
        c.addEventListener('click', async () => { if (!window.confirm('Cancelar esta ausência?')) return; const r = await api('POST', `/api/absences/${a.id}/cancel`); toast(r.ok ? 'Cancelada' : r.data.message); load(); });
        actions.append(c);
      }
      return el('div', { class: 'my-svc' + (a.status === 'rejeitado' || a.status === 'cancelado' ? ' declined' : '') },
        el('div', { class: 'my-date abs' }, el('strong', {}, ABS_ICON[a.kind] || '•'), el('span', {}, `${a.days}d`)),
        el('div', { class: 'grow' },
          el('strong', {}, `${a.person}`), ' ', el('span', { class: 'muted' }, (KINDS.find(([k]) => k === a.kind) || [, a.kind])[1]),
          el('div', {}, a.start_date === a.end_date ? fmtD(a.start_date) : `${fmtD(a.start_date)} → ${fmtD(a.end_date)}`),
          a.note ? el('div', { class: 'muted' }, `“${a.note}”`) : '',
          a.decided_by ? el('div', { class: 'muted' }, `${a.status === 'aprovado' ? 'Aprovado' : 'Decidido'} por ${a.decided_by}${a.decision_note ? ` — “${a.decision_note}”` : ''}`) : ''),
        actions);
    };

    async function load() {
      const { ok, data } = await api('GET', `/api/absences?scope=${scope}`);
      if (!ok) { listBox.replaceChildren(errorBox(data.message)); return; }
      KINDS = data.kinds;
      const pending = data.canManage ? data.absences.filter((a) => a.status === 'pedido' && a.person_id !== data.myPersonId) : [];
      pendingBox.replaceChildren(pending.length ? el('div', { class: 'card' }, el('h2', {}, `Pedidos para aprovar (${pending.length})`), ...pending.map((a) => row(a, true, data.myPersonId))) : '');
      const rest = data.absences.filter((a) => !pending.includes(a));
      listBox.replaceChildren(el('div', { class: 'card' }, el('h2', {}, scope === 'mine' ? 'As minhas ausências' : 'Ausências (actuais e futuras)'),
        rest.length ? el('div', {}, ...rest.map((a) => row(a, data.canManage, data.myPersonId))) : el('p', { class: 'muted' }, 'Sem ausências registadas.')));
      if (!data.myPersonId && !isMgr()) listBox.prepend(errorBox('A sua conta não está ligada a uma ficha de pessoa — peça a um responsável para a ligar.'));
    }
    load();
  }

  // ======================= TAREFAS =======================
  const PRI = { alta: ['Alta', 'off'], normal: ['Normal', ''], baixa: ['Baixa', 'accent'] };
  const TST = [['aberta', 'Por fazer'], ['em_curso', 'Em curso'], ['concluida', 'Concluída']];

  async function taskForm(box, t, onDone, preset = {}) {
    const [{ data: ud }, evRes] = await Promise.all([api('GET', '/api/team/users'), isMgr() ? api('GET', `/api/events?scope=upcoming&today=${today()}`) : Promise.resolve({ ok: false })]);
    const users = (ud && ud.users) || [];
    const events = evRes.ok ? evRes.data.rows : [];
    t = t || { priority: 'normal', assignee_id: preset.assignee_id ?? ctx.state.me.id, event_id: preset.event_id || null };
    const f = {
      title: inp('text', t.title, { maxlength: '200' }),
      description: el('textarea', {}),
      priority: sel([['alta', 'Alta'], ['normal', 'Normal'], ['baixa', 'Baixa']], t.priority),
      due_date: inp('date', t.due_date || ''),
      assignee_id: sel(users.map((u) => [u.id, u.name]), t.assignee_id, '— ninguém —'),
      event_id: sel(events.map((e) => [e.id, `${e.code} · ${e.title}`]), t.event_id, '— nenhum —'),
    };
    if (t.event_id && !events.some((e) => e.id === t.event_id)) f.event_id.append(el('option', { value: String(t.event_id) }, t.event_code ? `${t.event_code} · ${t.event_title}` : `Evento #${t.event_id}`));
    f.event_id.value = t.event_id ? String(t.event_id) : '';
    f.description.value = t.description || '';
    if (!isMgr()) { f.assignee_id.disabled = true; f.event_id.disabled = true; }
    const msg = el('div', { class: 'msg error', hidden: '' });
    const form = el('form', { class: 'inline-form', novalidate: '' },
      el('h3', {}, t.id ? 'Editar tarefa' : 'Nova tarefa'),
      el('div', { class: 'grid2' }, field('Tarefa *', f.title, true), field('Prioridade', f.priority), field('Até', f.due_date),
        field('Responsável', f.assignee_id), field('Evento', f.event_id), field('Descrição', f.description, true)),
      msg,
      el('div', { class: 'form-actions' }, el('button', { type: 'submit', class: 'btn' }, 'Guardar'), el('button', { type: 'button', class: 'ghost', onclick: () => box.replaceChildren() }, 'Cancelar')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = { title: f.title.value, description: f.description.value, priority: f.priority.value, due_date: f.due_date.value || null };
      if (isMgr()) { body.assignee_id = f.assignee_id.value || null; body.event_id = f.event_id.value || null; } else if (!t.id) body.assignee_id = ctx.state.me.id;
      const r = t.id ? await api('PUT', `/api/tasks/${t.id}`, body) : await api('POST', '/api/tasks', body);
      if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; return; }
      box.replaceChildren(); toast(t.id ? 'Tarefa guardada' : 'Tarefa criada'); onDone();
    });
    box.replaceChildren(form);
    f.title.focus();
  }

  function taskRow(t, me, reload, box) {
    const overdue = t.due_date && t.status !== 'concluida' && t.due_date < today();
    const done = el('input', { type: 'checkbox', title: 'Concluída', class: 'task-check' });
    done.checked = t.status === 'concluida';
    const canStatus = t.assignee_id === me || t.created_by === me || isMgr();
    done.disabled = !canStatus;
    done.addEventListener('change', async () => {
      const r = await api('PUT', `/api/tasks/${t.id}`, { status: done.checked ? 'concluida' : 'aberta' });
      if (!r.ok) toast(r.data.message); reload();
    });
    const canEdit = t.created_by === me || isMgr();
    const status = sel(TST, t.status); status.className = 'st-select';
    status.disabled = !canStatus;
    status.addEventListener('change', async () => { const r = await api('PUT', `/api/tasks/${t.id}`, { status: status.value }); if (!r.ok) toast(r.data.message); reload(); });
    const actions = el('div', { class: 'my-actions' }, status);
    if (canEdit) {
      const ed = el('button', { class: 'link-btn' }, 'Editar');
      ed.addEventListener('click', () => taskForm(box, t, reload));
      const del = el('button', { class: 'icon-btn', title: 'Apagar', 'aria-label': 'Apagar' }, '✕');
      del.addEventListener('click', async () => { if (!window.confirm('Apagar esta tarefa?')) return; await api('DELETE', `/api/tasks/${t.id}`); reload(); });
      actions.append(ed, del);
    }
    return el('div', { class: 'task-row' + (t.status === 'concluida' ? ' done' : '') },
      done,
      el('div', { class: 'grow' },
        el('strong', {}, t.title), ' ', el('span', { class: 'pill ' + PRI[t.priority][1] }, PRI[t.priority][0]),
        t.due_date ? el('span', { class: 'pill ' + (overdue ? 'off' : '') }, `${overdue ? 'Atrasada · ' : 'até '}${fmtD(t.due_date)}`) : '',
        el('div', { class: 'muted' }, [
          t.assignee ? `👤 ${t.assignee}` : 'Sem responsável',
          t.event_code ? `🎤 ${t.event_code} · ${t.event_title}` : '',
          t.creator && t.created_by !== t.assignee_id ? `criada por ${t.creator}` : '',
        ].filter(Boolean).join(' · ')),
        t.description ? el('div', { class: 'muted pre' }, t.description) : ''),
      actions);
  }

  async function tasksView() {
    const newBtn = el('button', { class: 'btn' }, '+ Tarefa');
    setTitle('Tarefas', [newBtn]);
    const box = el('div'); const list = el('div');
    let scope = 'mine'; let status = 'open';
    const tabs = el('div', { class: 'tabs' });
    const scopes = [['mine', 'As minhas'], ['created', 'Que criei'], ...(isMgr() ? [['all', 'Todas']] : [])];
    for (const [v, t] of scopes) {
      const b = el('button', { class: 'tab' + (scope === v ? ' active' : '') }, t);
      b.addEventListener('click', () => { scope = v; tabs.querySelectorAll('.tab').forEach((x) => x.classList.remove('active')); b.classList.add('active'); load(); });
      tabs.append(b);
    }
    const st = sel([['open', 'Por fazer e em curso'], ['concluida', 'Concluídas'], ['', 'Todas']], 'open');
    st.addEventListener('change', () => { status = st.value; load(); });
    view.append(box, el('div', { class: 'toolbar' }, tabs, st), list);
    newBtn.addEventListener('click', () => taskForm(box, null, load));
    async function load() {
      const { ok, data } = await api('GET', `/api/tasks?scope=${scope}&status=${status}`);
      if (!ok) { list.replaceChildren(errorBox(data.message)); return; }
      list.replaceChildren(el('div', { class: 'card' }, data.tasks.length
        ? el('div', { class: 'task-list' }, ...data.tasks.map((t) => taskRow(t, data.me, load, box)))
        : el('p', { class: 'muted' }, status === 'open' ? 'Nada por fazer. 👍' : 'Sem tarefas.')));
    }
    load();
  }

  // ======================= INSTRUÇÕES DE SERVIÇO =======================
  async function instructionsView() {
    const newBtn = isMgr() ? el('button', { class: 'btn' }, '+ Instrução') : '';
    setTitle('Instruções de serviço', newBtn ? [newBtn] : []);
    const box = el('div'); const list = el('div');
    view.append(el('p', { class: 'muted' }, 'Regras e procedimentos da empresa (segurança, cargas, comportamento em evento…). Leia cada instrução e confirme a leitura.'), box, list);
    const depts = ctx.state.meta.departments || [];

    function form(i) {
      const title = inp('text', i ? i.title : '', { maxlength: '200' });
      const body = el('textarea', { rows: '8' }); body.value = i ? i.body || '' : '';
      const dept = sel(depts.map((d) => [d.id, d.name]), i ? i.department_id : '', 'Todos os departamentos');
      const reset = el('input', { type: 'checkbox' });
      const file = el('input', { type: 'file' });
      const msg = el('div', { class: 'msg error', hidden: '' });
      const f = el('form', { class: 'card inline-form', novalidate: '' }, el('h3', {}, i ? 'Editar instrução' : 'Nova instrução'),
        el('div', { class: 'grid2' }, field('Título *', title, true), field('Para', dept), field('Anexo (opcional)', file), field('Texto', body, true)),
        i ? el('label', { class: 'switch' }, reset, 'Alteração importante: pedir a todos que voltem a confirmar') : '',
        msg,
        el('div', { class: 'form-actions' }, el('button', { type: 'submit', class: 'btn' }, i ? 'Guardar' : 'Publicar'), el('button', { type: 'button', class: 'ghost', onclick: () => box.replaceChildren() }, 'Cancelar')));
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = { title: title.value, body: body.value, department_id: dept.value || null, resetAcks: reset.checked };
        const r = i ? await api('PUT', `/api/instructions/${i.id}`, payload) : await api('POST', '/api/instructions', payload);
        if (!r.ok) { msg.textContent = r.data.message; msg.hidden = false; return; }
        const id = i ? i.id : r.data.id;
        if (file.files[0]) {
          const up = await AV.upload(`/api/files?scope=instruction&scopeId=${id}&name=${encodeURIComponent(file.files[0].name)}`, file.files[0]);
          if (!up.ok) toast(up.data.message);
        }
        box.replaceChildren(); toast(i ? 'Instrução guardada' : 'Instrução publicada'); load();
      });
      box.replaceChildren(f); title.focus();
    }
    if (newBtn) newBtn.addEventListener('click', () => form(null));

    async function load() {
      const { ok, data } = await api('GET', '/api/instructions');
      if (!ok) { list.replaceChildren(errorBox(data.message)); return; }
      if (!data.instructions.length) { list.replaceChildren(el('div', { class: 'card empty-state' }, el('h2', {}, 'Sem instruções'), el('p', {}, data.canManage ? 'Publique a primeira em “+ Instrução”.' : 'Ainda não há instruções publicadas.'))); return; }
      list.replaceChildren(...data.instructions.map((i) => {
        const ackBtn = el('button', { class: 'btn' }, '✔ Li e compreendi');
        ackBtn.addEventListener('click', async () => { const r = await api('POST', `/api/instructions/${i.id}/ack`); toast(r.ok ? 'Leitura confirmada' : r.data.message); load(); });
        const card = el('details', { class: 'card instr' + (i.my_ack ? '' : ' unread') },
          el('summary', {}, el('strong', {}, i.title), ' ',
            i.department ? el('span', { class: 'pill' }, i.department) : el('span', { class: 'pill' }, 'Todos'),
            i.my_ack ? el('span', { class: 'pill on' }, '✔ Lida') : el('span', { class: 'pill warn' }, 'Por confirmar'),
            data.canManage ? el('span', { class: 'muted' }, ` · ${i.acks}/${i.target} confirmaram`) : ''),
          el('div', { class: 'pre instr-body' }, i.body || ''),
          i.files.length ? el('div', { class: 'file-list' }, ...i.files.map((f) => el('a', { class: 'file-chip', href: `/api/files/${f.id}`, target: '_blank', rel: 'noopener' }, `📎 ${f.original_name}`, el('small', {}, AV.fmtSize(f.size))))) : '',
          el('div', { class: 'meta-line' }, `Publicada por ${i.author || '—'} · ${new Date(i.created_at).toLocaleDateString('pt-PT')}`),
          el('div', { class: 'toolbar add-row' }, i.my_ack ? el('span', { class: 'muted' }, `Confirmou a ${new Date(i.my_ack).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' })}`) : ackBtn,
            data.canManage ? el('button', { class: 'ghost', onclick: () => form(i) }, 'Editar') : '',
            data.canManage ? el('button', { class: 'ghost', onclick: async () => {
              const r = await api('GET', `/api/instructions/${i.id}/acks`);
              if (!r.ok) return;
              const p = r.data.people;
              window.alert(`Confirmaram (${p.filter((x) => x.acked_at).length}):\n${p.filter((x) => x.acked_at).map((x) => '✔ ' + x.name).join('\n') || '—'}\n\nFalta confirmar (${p.filter((x) => !x.acked_at).length}):\n${p.filter((x) => !x.acked_at).map((x) => '• ' + x.name).join('\n') || '—'}`);
            } }, 'Quem confirmou') : '',
            ctx.state.me.role.level >= 60 ? el('button', { class: 'danger-btn', onclick: async () => { if (!window.confirm('Arquivar esta instrução?')) return; await api('DELETE', `/api/instructions/${i.id}`); load(); } }, 'Arquivar') : ''));
        if (!i.my_ack) card.open = true;
        return card;
      }));
    }
    load();
  }

  window.AV_TASKS = { taskForm, taskRow };

  return [
    [/^ausencias$/, absencesView],
    [/^tarefas$/, tasksView],
    [/^instrucoes$/, instructionsView],
  ];
});
