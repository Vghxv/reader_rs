// Dark or light pages. theme_boot.js applies the saved choice before the first paint; this keeps
// it in sync afterwards with the toolbar button, other viewer tabs and the system setting.
// 'theme' in localStorage is 'light' | 'dark'; without it, the system setting decides.
const KEY = 'theme';
let button = null;

export function initTheme(btn) {
  button = btn;
  btn.addEventListener('click', toggleTheme);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    if (!localStorage.getItem(KEY)) setTheme(e.matches ? 'dark' : 'light', false);
  });
  addEventListener('storage', (e) => e.key === KEY && e.newValue && setTheme(e.newValue, false));
  paint();
}

export function toggleTheme() {
  setTheme(isDark() ? 'light' : 'dark');
}

function isDark() {
  return document.documentElement.dataset.theme === 'dark';
}

function setTheme(theme, remember = true) {
  document.documentElement.dataset.theme = theme;
  if (remember) localStorage.setItem(KEY, theme);
  paint();
}

function paint() {
  if (!button) return;
  const dark = isDark();
  button.setAttribute('aria-pressed', String(dark));
  button.title = dark ? 'Light pages (T)' : 'Dark pages (T)';
}
