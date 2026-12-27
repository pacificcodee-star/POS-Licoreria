(function () {
  const KEY = 'licorpos_theme';
  const root = document.documentElement;
  const saved = localStorage.getItem(KEY) || 'dark';
  root.setAttribute('data-theme', saved);

  window.toggleTheme = function () {
    const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    localStorage.setItem(KEY, next);
    updateThemeButton();
  };

  function updateThemeButton() {
    const icon = document.getElementById('themeIcon');
    const button = document.getElementById('themeToggle');
    const light = root.getAttribute('data-theme') === 'light';
    if (icon) icon.className = light ? 'ri-moon-line' : 'ri-sun-line';
    if (button) button.title = light ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', updateThemeButton);
  } else {
    updateThemeButton();
  }
})();
