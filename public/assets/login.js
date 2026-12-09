'use strict';

(async () => {
  const { t, api, errorText } = PB;
  await PB.initI18n();
  const form = document.getElementById('form');
  const err = document.getElementById('err');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      await api('/api/login', { method: 'POST', body: { password: document.getElementById('pw').value }, redirectOn401: false });
      const next = new URLSearchParams(location.search).get('next') || '/admin';
      location.href = next.startsWith('/') && !next.startsWith('//') ? next : '/admin';
    } catch (ex) {
      err.textContent = ex.code === 'wrong_password' ? t('login.wrong_password') : errorText(ex);
    }
  });
})();
