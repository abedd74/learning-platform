// Welcome: pick a profile, or make one. On a device with progress from the
// old app, the names found in the data are offered as "Profil gefunden".
import { el, mount, append } from '../dom.js';
import { horizon } from '../horizon.js';
import { listProfiles, getProfile, detectLegacyProfiles, legacyCustomProfiles, legacyLastProfile, saveProfile, setCurrentProfile, currentProfileKey, keyFromName, validKey, AVATARS, GRADES, PROVISIONAL } from '../../core/profiles.js';
import { seedLegacySettings } from '../../core/settings.js';

export function renderWelcome(root, ctx, params = {}) {
  const { i18n, store } = ctx;
  const profiles = listProfiles(store);
  const found = detectLegacyProfiles(store);
  const custom = legacyCustomProfiles(store).filter(c => !profiles.some(p => p.key === c.key) && !found.some(f => f.key === c.key));
  const hintKey = currentProfileKey(store) || legacyLastProfile(store);

  const col = el('div', { class: 'col welcome enter' });
  col.appendChild(el('div', { class: 'brand' }, i18n.t('app.name')));

  if (params.form) {
    col.appendChild(renderForm(ctx, params.form, () => ctx.go('home'), () => ctx.go('welcome')));
  } else {
    col.appendChild(el('h1', {}, i18n.t('welcome.who')));
    const row = el('div', { class: 'avatars' });
    for (const p of profiles) {
      row.appendChild(el('button', { class: `avatar${p.key === hintKey ? ' selected' : ''}`, type: 'button', onClick: () => {
        // the list on screen can be older than the data (another tab, a sync): then show what is there now
        if (!getProfile(store, p.key)) { renderWelcome(root, ctx, {}); return; }
        setCurrentProfile(store, p.key); ctx.profileChosen?.(); if (ctx.afterPick) ctx.afterPick(); else ctx.go('home');
      } },
        el('span', { class: 'disc' }, p.avatar || AVATARS[0]), el('span', { class: 'name' }, p.name)));
    }
    for (const f of [...found.map(f => ({ key: f.key, name: f.key, avatar: '🌱' })), ...custom]) {
      row.appendChild(el('button', { class: 'avatar found', type: 'button', title: i18n.t('welcome.found.hint'),
        onClick: () => ctx.go('welcome', { form: { key: f.key, name: f.name, avatar: f.avatar, found: true } }) },
        el('span', { class: 'disc' }, f.avatar), el('span', { class: 'name' }, f.name), el('span', { class: 'sub' }, i18n.t('welcome.found'))));
    }
    row.appendChild(el('button', { class: 'avatar new', type: 'button', onClick: () => ctx.go('welcome', { form: {} }) },
      el('span', { class: 'disc' }, '+'), el('span', { class: 'name' }, i18n.t('welcome.new'))));
    col.appendChild(row);
    // staging: offer to copy this device's live data into the namespace (never the family code)
    if (ctx.namespace && !profiles.length && !found.length) {
      const liveKeys = (() => { try { return Object.keys(localStorage).filter(k => !k.startsWith(ctx.namespace) && /^(wq_|gram_|wr_)/.test(k)).length; } catch { return 0; } })();
      if (liveKeys) col.appendChild(el('section', { class: 'card stack' }, el('div', { class: 'soft' }, 'Vorschau: Auf diesem Gerät gibt es schon Lerndaten. Die Vorschau arbeitet mit einer Kopie — die echte App bleibt unberührt.'),
        el('button', { class: 'btn', type: 'button', onClick: () => { store.copyFromLive(); seedLegacySettings(store); renderWelcome(root, ctx, {}); } }, 'Daten von diesem Gerät kopieren')));
    }
    col.appendChild(el('div', { class: 'bottom' }, el('button', { class: 'btn ghost', type: 'button', onClick: () => ctx.go('eltern') }, i18n.t('welcome.parents'))));
  }
  mount(root, el('div', { class: 'stage' }, horizon(), col));
}

function renderForm(ctx, preset, onDone, onCancel) {
  const { i18n, store } = ctx;
  let avatar = preset.avatar && AVATARS.includes(preset.avatar) ? preset.avatar : (preset.avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)]);
  const card = el('div', { class: 'card form' });
  const name = el('input', { type: 'text', id: 'profile-name', value: preset.name || '', autocomplete: 'off', autocapitalize: 'words', maxlength: 24, readOnly: !!preset.found });
  const picks = el('div', { class: 'avatar-pick' });
  const paint = () => picks.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.textContent === avatar));
  for (const a of [...new Set([avatar, ...AVATARS])]) picks.appendChild(el('button', { type: 'button', onClick: () => { avatar = a; paint(); } }, a));
  paint();
  const grade = el('select', { id: 'profile-grade' }, el('option', { value: '' }, '–'), ...GRADES.map(g => el('option', { value: String(g), selected: preset.grade === g }, `${i18n.t('profile.grade')} ${g}`)));
  const gentle = el('input', { type: 'checkbox', id: 'profile-gentle', checked: !!preset.gentle });
  const error = el('div', { class: 'form-error', hidden: true });
  const save = () => {
    const n = name.value.trim();
    const key = preset.key || keyFromName(n);
    if (!n || !validKey(key)) { error.textContent = i18n.t('profile.invalid'); error.hidden = false; name.focus(); return; }
    try {
      // "Profil gefunden": if the family's profile has arrived meanwhile (the other device made it),
      // it is taken as it is. Otherwise this device's entry is provisional — any entry a parent
      // made on purpose wins over it when the devices sync, whichever came first.
      const arrived = preset.found && !preset.edit ? getProfile(store, key) : null;
      const p = arrived || saveProfile(store, { key, name: n, avatar, grade: grade.value ? Number(grade.value) : null, gentle: gentle.checked }, preset.found && !preset.edit ? PROVISIONAL : undefined);
      setCurrentProfile(store, p.key);
      ctx.profileChosen?.();
      onDone();
    } catch (e) { error.textContent = e.message; error.hidden = false; }
  };
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  append(card, [
    el('h1', {}, preset.found ? i18n.t('welcome.found') : i18n.t('welcome.new')),
    preset.found ? el('div', { class: 'soft' }, i18n.t('welcome.found.hint')) : null,
    el('label', { for: 'profile-name' }, i18n.t('profile.name'), name),
    el('label', {}, i18n.t('profile.avatar'), picks),
    el('label', { for: 'profile-grade' }, i18n.t('profile.grade'), grade),
    el('label', { class: 'check' }, gentle, i18n.t('profile.gentle')),
    error,
    el('div', { class: 'row end' }, el('button', { class: 'btn ghost', type: 'button', onClick: onCancel }, i18n.t('profile.cancel')), el('button', { class: 'btn primary', type: 'button', onClick: save }, i18n.t('profile.save'))),
  ]);
  setTimeout(() => { if (!preset.found) name.focus(); }, 80);
  return card;
}
