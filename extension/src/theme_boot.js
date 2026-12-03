// Sets the colour theme before anything is drawn, so a dark reader never sees a white flash.
// 'theme' in localStorage is 'light' | 'dark'; without it, the system setting decides.
// 'hlStrength' scales every highlight's opacity (see hl_opacity.js).
(() => {
  const root = document.documentElement;
  const saved = localStorage.getItem('theme');
  const dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'dark' : 'light';
  const strength = parseFloat(localStorage.getItem('hlStrength'));
  if (strength > 0) root.style.setProperty('--hl-strength', String(strength));
})();
