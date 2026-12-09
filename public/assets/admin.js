'use strict';

(async () => {
  const { t, api, h, errorText } = PB;
  await PB.initI18n();
  await PB.renderHeader();
  const main = document.getElementById('main');
  let defaults = { retentionDays: 30, lang: 'en' };

  function field(labelKey, input, id) {
    return [h('label', { for: id }, t(labelKey)), input];
  }

  function openDialog(ev) {
    const editing = !!ev;
    const f = {
      name: h('input', { id: 'f-name', maxlength: 100, required: true, value: ev?.name || '' }),
      shots: h('input', { id: 'f-shots', type: 'number', min: 1, max: 4, value: ev?.shots ?? 1 }),
      countdown: h('input', { id: 'f-cd', type: 'number', min: 0, max: 10, value: ev?.countdown ?? 3 }),
      retention: h('input', { id: 'f-ret', type: 'number', min: 1, max: 365, value: ev?.retentionDays ?? defaults.retentionDays }),
      lang: h('select', { id: 'f-lang' },
        ['en', 'da'].map((l) => h('option', { value: l, selected: (ev?.lang || defaults.lang) === l }, l === 'da' ? 'Dansk' : 'English'))),
      subject: h('input', { id: 'f-sub', maxlength: 200, value: ev?.emailSubject || '' }),
      body: h('textarea', { id: 'f-body', maxlength: 2000 }, ev?.emailBody || ''),
    };
    const err = h('p', { class: 'error', role: 'alert' });
    const dlg = h('dialog', {});
    const form = h('form', { method: 'dialog' },
      h('h2', {}, t(editing ? 'events.edit' : 'events.new')),
      ...field('events.name', f.name, 'f-name'),
      h('div', { class: 'grid2' },
        h('div', {}, ...field('events.shots', f.shots, 'f-shots')),
        h('div', {}, ...field('events.countdown', f.countdown, 'f-cd'))),
      h('div', { class: 'grid2' },
        h('div', {}, ...field('events.retention', f.retention, 'f-ret')),
        h('div', {}, ...field('events.lang', f.lang, 'f-lang'))),
      ...field('events.email_subject', f.subject, 'f-sub'),
      ...field('events.email_body', f.body, 'f-body'),
      h('p', { class: 'muted' }, t('events.email_hint')),
      err,
      h('div', { class: 'row between' },
        h('button', { type: 'button', onclick: () => dlg.close() }, t('common.cancel')),
        h('button', { class: 'primary', type: 'submit' }, t('common.save'))),
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      const body = {
        name: f.name.value, shots: Number(f.shots.value), countdown: Number(f.countdown.value),
        retentionDays: Number(f.retention.value), lang: f.lang.value, emailSubject: f.subject.value, emailBody: f.body.value,
      };
      try {
        await api(editing ? `/api/events/${ev.id}` : '/api/events', { method: editing ? 'PUT' : 'POST', body });
        dlg.close();
        load();
      } catch (ex) { err.textContent = errorText(ex); }
    });
    dlg.append(form);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  async function remove(ev) {
    if (!confirm(t('events.confirm_delete'))) return;
    try { await api(`/api/events/${ev.id}`, { method: 'DELETE' }); load(); } catch (ex) { alert(errorText(ex)); }
  }

  async function load() {
    let data;
    try { data = await api('/api/events'); } catch (ex) { main.replaceChildren(h('p', { class: 'error' }, errorText(ex))); return; }
    defaults = data.defaults;
    const list = data.events;
    main.replaceChildren(
      h('div', { class: 'row between' },
        h('h1', {}, t('events.title')),
        h('button', { class: 'primary', onclick: () => openDialog(null) }, t('events.new'))),
      list.length
        ? h('div', { class: 'card' }, h('table', {},
          h('tbody', {}, list.map((ev) => h('tr', {},
            h('td', {}, h('strong', {}, ev.name), h('div', { class: 'muted' },
              `${t('events.photos', { n: ev.photoCount })} · ${t('events.sessions', { n: ev.sessionCount })} · ${ev.retentionDays} d`)),
            h('td', { class: 'actions' },
              h('a', { class: 'btn primary', href: `/booth/${ev.id}`, target: '_blank', rel: 'noopener' }, t('events.open_booth')), ' ',
              h('a', { class: 'btn', href: `/gallery/${ev.id}` }, t('events.gallery')), ' ',
              h('button', { onclick: () => openDialog(ev) }, t('common.edit')), ' ',
              h('button', { class: 'danger', onclick: () => remove(ev) }, t('common.delete'))))))))
        : h('p', { class: 'muted' }, t('events.empty')),
    );
  }

  load();
})();
