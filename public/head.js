// Runs before first paint (CSP forbids inline scripts): the saved theme, dark by default.
if (localStorage.getItem('theme') === 'light') document.documentElement.dataset.theme = 'light';
