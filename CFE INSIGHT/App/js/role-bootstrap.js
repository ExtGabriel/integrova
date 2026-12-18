(() => {
  try {
    const raw = sessionStorage.getItem('userUI');
    if (!raw) return;
    const u = JSON.parse(raw);
    const role = String(u.role || u.rol || '').trim().toLowerCase().replace(/\s+/g, '_');
    if (role) {
      document.documentElement.setAttribute('data-user-role', role);
      window.__userUIRole = role;
    }
  } catch (e) { /* ignore */ }
})();
