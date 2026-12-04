// Page behaviour: theme, phone menu, current section in the menu, service photos, form errors.
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const root = document.documentElement;

$('[data-theme-toggle]').addEventListener('click', () => {
  const light = root.dataset.theme !== 'light';
  root.dataset.theme = light ? 'light' : 'dark';
  localStorage.setItem('theme', root.dataset.theme);
});

const nav = $('.nav'), burger = $('.burger');
const menu = open => { nav.classList.toggle('is-open', open); burger.setAttribute('aria-expanded', open); };
burger.addEventListener('click', () => menu(!nav.classList.contains('is-open')));
$('#menu').addEventListener('click', e => { if (e.target.closest('a')) menu(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('is-open')) { menu(false); burger.focus(); } });
document.addEventListener('click', e => { if (!nav.contains(e.target)) menu(false); });

// the section crossing the middle of the screen is the current one
const links = $$('#menu a');
const seen = new IntersectionObserver(entries => entries.forEach(e => {
  const a = links.find(l => l.hash === '#' + e.target.id);
  if (e.isIntersecting) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
}), { rootMargin: '-50% 0px -50% 0px' });
links.forEach(a => seen.observe($(a.hash)));

const pick = li => {
  $$('[data-peek]').forEach(x => x.classList.toggle('is-on', x === li));
  $$('[data-peek-for]').forEach(p => { p.hidden = p.dataset.peekFor !== li.dataset.peek; });
};
$$('[data-peek]').forEach(li => ['pointerenter', 'focus', 'click'].forEach(ev => li.addEventListener(ev, () => pick(li))));
pick($('[data-peek]'));

// Registered before site.js, which sends the form only if nothing here called preventDefault.
const form = $('#booking-form');
const check = el => {
  const err = document.getElementById(el.getAttribute('aria-describedby')), bad = !el.checkValidity();
  err.hidden = !bad; el.setAttribute('aria-invalid', bad);
  return bad;
};
form.addEventListener('submit', e => {
  const bad = [...form.querySelectorAll('[required]')].filter(check);
  if (bad.length) { e.preventDefault(); bad[0].focus(); }
});
form.addEventListener('input', e => { if (e.target.getAttribute('aria-invalid') === 'true') check(e.target); });
