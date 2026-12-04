// Runs before first paint (CSP forbids inline scripts): the page is light unless the visitor chose dark.
if (localStorage.getItem('theme') === 'dark') document.documentElement.dataset.theme = 'dark';
