// ES lives in the HTML; this is the EN dictionary. Toggle stores the choice in localStorage.
const en = {
  skip: 'Skip to content',
  'nav.services': 'Services', 'nav.packs': 'Packages', 'nav.about': 'About us', 'nav.faq': 'FAQ',
  'cta.book': 'Book a cleaning', 'cta.quote': 'Get a quote',
  'hero.h1': 'Professional cleaning in <em>Santo Domingo</em>',
  'hero.lead': 'Homes, Airbnb, offices and buildings. Book online Monday to Saturday, 7:00 AM to 7:00 PM, even for the same day, and we confirm on the spot; your quote arrives on WhatsApp.',
  'svc.h2': 'Cleaning and maintenance services', 'svc.lead': 'Nine main services for homes, rentals, businesses and buildings, and we do more: if you do not see what you need, ask us on WhatsApp. Hover each one to see the work.',
  'svc.1n': 'Residential', 'svc.1p': 'Bedrooms, bathrooms, kitchen and living room: dust, floors, surfaces and trash.',
  'svc.2n': 'Airbnb and rentals', 'svc.2p': 'Fresh sheets and towels, restocking and handover photos between guests.',
  'svc.3n': 'Offices, shops and public areas', 'svc.3p': 'Daily or weekly routines for desks, restrooms, hallways and shop windows.',
  'svc.4n': 'Deep cleaning', 'svc.4p': 'Inside the fridge and oven, inside cabinets, baseboards and bathroom disinfection.',
  'svc.5n': 'Windows, glass and facades', 'svc.5p': 'Glass, tracks and frames; pressure washing of facades, sidewalks and parking.',
  'svc.6n': 'Air conditioners', 'svc.6p': 'Cleaning of filters, coils and drip pans so the unit cools better.',
  'svc.7n': 'Maintenance and waterproofing', 'svc.7p': 'Roof waterproofing, water tanks and cisterns, touch-up painting and light repairs.',
  'svc.8n': 'Post-construction and moves', 'svc.8p': 'Construction dust, paint residue and a full clean to move in or hand over a property.',
  'svc.9n': 'Sofas, furniture and mattresses', 'svc.9p': 'Cleaning of sofas, chairs, upholstered furniture, mattresses and rugs.',
  'pack.h2': 'Cleaning packages designed for every space.',
  'pack.ask': 'Get a quote for this package',
  'pack.1n': 'Home Essentials', 'pack.1p': 'For the weekly or biweekly clean.',
  'pack.1l': '<li>Bedrooms, living and dining room</li><li>Bathrooms and kitchen surfaces</li><li>Floors swept and mopped</li><li>Furniture dusted, trash taken out</li>',
  'pack.2n': 'Airbnb Express', 'pack.2p': 'Between one checkout and the next check-in.',
  'pack.2l': '<li>Full clean of the unit</li><li>Sheets and towels changed</li><li>Soap, paper and coffee restocked</li><li>Handover photos for the host</li>',
  'pack.3n': 'Total Deep Clean', 'pack.3p': 'Once a month or before an important visit.',
  'pack.3l': '<li>Everything in Home Essentials</li><li>Inside the fridge, oven and microwave</li><li>Cabinets, baseboards and doors</li><li>Windows, tracks and bathroom disinfection</li>',
  'pack.4n': 'Move-in and Post-construction', 'pack.4p': 'To move into or hand over a property.',
  'pack.4l': '<li>Construction dust and fine debris</li><li>Paint and cement residue</li><li>Glass, frames and closets</li><li>Bathrooms and kitchen ready to use</li>',
  'pack.5n': 'Office and Retail', 'pack.5p': 'A fixed plan, outside your business hours.',
  'pack.5l': '<li>Desks, meeting rooms and common areas</li><li>Staff restrooms and kitchen</li><li>Shop windows and entrance</li><li>Daily, weekly or biweekly</li>',
  'pack.6n': 'Full Maintenance', 'pack.6p': 'For homes, buildings and premises you want to look after.',
  'pack.6l': '<li>Air conditioner cleaning</li><li>Roof inspection and waterproofing</li><li>Water tanks and cisterns</li><li>Facade pressure washing</li>',
  'about.label': 'Our mission',
  'follow.h2': 'Follow us on social media', 'follow.p': 'Before-and-after photos, cleaning tips and offers before anyone else.',
  'about.statement': 'Our mission is to make life simpler for our clients with <strong>quality cleaning</strong> services, delivered by an organised, committed team ready for every need. We work with dedication and the right tools to leave spaces clean and pleasant, and everyone who trusts us satisfied.',
  'val.h2': 'A&amp;C Aura Cleaning vision and values',
  'val.vision': 'We want to be the cleaning and maintenance company that families and businesses in Santo Domingo recommend for its care, its punctuality and its results.',
  'val.1n': 'Trust', 'val.1p': 'The same team on every visit, whenever possible.',
  'val.2n': 'Punctuality', 'val.2p': 'We arrive at the time you booked on the site.',
  'val.3n': 'Detail', 'val.3p': 'A task list for every space, checked before we leave.',
  'val.4n': 'Transparency', 'val.4p': 'A clear quote on WhatsApp before we start.',
  'book.h2': 'Book your cleaning online', 'book.lead': 'Pick a free day and time. If staff is available, the booking is confirmed instantly and sent to your email.',
  'book.change': 'Need to change or cancel? Message us on WhatsApp at +1 829 619 9555.',
  'f.name': 'Full name', 'f.phone': 'WhatsApp', 'f.email': 'Email', 'f.address': 'Exact property address',
  'f.type': 'Type of space', 'f.service': 'Service', 'f.rooms': 'Bedrooms', 'f.baths': 'Bathrooms',
  'f.date': 'Day', 'f.time': 'Time', 'f.notes': 'Notes (optional)',
  'f.consent': 'I agree that my data is stored to manage this booking, as per the <a href="privacy.html">privacy policy</a>.',
  'e.name': 'Write your name.', 'e.phone': 'Write a WhatsApp number with 10 digits or more.', 'e.email': 'Write an email with an @, like name@gmail.com.',
  'e.address': 'Write street, number and area.', 'e.type': 'Choose the type of space.', 'e.service': 'Choose a service.',
  'e.rooms': 'Write a number from 0 to 50.', 'e.baths': 'Write a number from 0 to 50.', 'e.date': 'Choose a day from Monday to Saturday.',
  'e.time': 'Choose a free time.', 'e.consent': 'Tick the box to book.',
  'o.choose': 'Choose one', 'o.res': 'House or apartment', 'o.airbnb': 'Airbnb or rental', 'o.office': 'Office', 'o.shop': 'Shop or premises',
  'o.public': 'Public area or building', 'o.general': 'General cleaning', 'o.deep': 'Deep cleaning', 'o.turnover': 'Guest turnover',
  'o.post': 'Post-construction or move', 'o.windows': 'Windows and facades', 'o.ac': 'Air conditioners', 'o.maint': 'Maintenance or waterproofing', 'o.sofa': 'Sofas, furniture and mattresses',
  'o.pickday': 'Pick a day first',
  'st.1n': 'You book', 'st.1p': 'Choose a day and time; taken times cannot be picked.',
  'st.2n': 'We confirm', 'st.2p': 'You get the confirmation by email and we message you the quote on WhatsApp.',
  'st.3n': 'We clean', 'st.3p': 'We remind you the day before. When we finish, we ask for your review on Google.',
  'rev.h2': 'What our clients say on Google',
  'faq.h2': 'Questions about cleaning and bookings',
  'faq.1q': 'How much does a cleaning cost?', 'faq.1a': 'It depends on size, bedrooms, bathrooms and the service. We send the quote on WhatsApp before the visit.',
  'faq.2q': 'Which areas do you cover?', 'faq.2a': 'All of Santo Domingo: Distrito Nacional, Santo Domingo Este, Oeste and Norte.',
  'faq.3q': 'How do I change or cancel my booking?', 'faq.3a': 'Message us on WhatsApp at <a href="https://wa.me/18296199555" target="_blank" rel="noopener">+1 829 619 9555</a> with your booking number.',
  'faq.4q': 'Do you bring products and equipment?', 'faq.4a': 'Yes. If you prefer we use your products, say so in the booking notes.',
  'faq.5q': 'Why is the time I want not available?', 'faq.5a': 'Because all our staff is already booked at that time. Try another time or day, or message us.',
  'faq.6q': 'Do you offer contracts for companies?', 'faq.6a': 'Yes: daily, weekly or biweekly cleaning for offices, shops and buildings.',
  'close.h2': 'Book your cleaning today', 'close.lead': 'Monday to Saturday, 7:00 AM to 7:00 PM.',
  'foot.lede': 'Cleaning and maintenance for homes, rentals and businesses in Santo Domingo.',
  'foot.contact': 'Contact', 'foot.links': 'This site', 'foot.privacy': 'Privacy', 'foot.credits': 'Illustrative photos from Wikimedia Commons',
  'hero.tag': 'Cleaning and maintenance', 'hero.1': 'Distrito Nacional, Santo Domingo Este, Oeste and Norte', 'hero.2': 'We bring the products and equipment',
  'hero.3': 'The same team on every visit, whenever possible', 'stat.1': 'services', 'stat.2': 'packages', 'stat.3b': 'Mon–Sat', 'stat.3': '7 AM to 7 PM',
  'how.h2': 'Book in 3 simple steps', 'how.1': 'Step 1', 'how.2': 'Step 2', 'how.3': 'Step 3', 'pack.inc': 'Includes',
  'ph.title': 'Your booking', 'ph.days': '<i>M</i><i>T</i><i class="is-on">W</i><i>T</i><i>F</i><i>S</i>', 'ph.ok': 'Booking confirmed', 'ph.okp': 'Wednesday at 11:00 AM',
  'al.h2': 'We keep you posted at every step', 'al.1n': 'Email confirmation', 'al.1p': 'With your booking code, the day and the time.',
  'al.2n': 'Quote on WhatsApp', 'al.2p': 'We send it before the visit.', 'al.3n': 'Reminder', 'al.3p': 'We remind you the day before.',
  'al.4n': 'Your opinion', 'al.4p': 'When we finish, we ask for your review on Google.',
  'msg.1': '<b>Your booking is confirmed</b><span>Service: Deep cleaning</span><span>Date: Wednesday at 11:00 AM</span><span>We will message you on WhatsApp with the quote.</span>',
  'msg.2': '<b>Reminder</b><span>We remind you of your cleaning tomorrow at 11:00 AM.</span><span>See you there!</span>',
  'msg.3': '<b>How did we do?</b><span>Thank you for trusting us. Would you leave us a review on Google?</span>',
  'faq.more': 'Another question?', 'l.theme': 'Switch between light and dark mode',
  'l.menu': 'Menu', 'l.wa': 'Message us on WhatsApp',
  title: 'A&C Aura Cleaning: cleaning and maintenance in Santo Domingo',
};

const es = {};
document.querySelectorAll('[data-i18n]').forEach(el => { es[el.dataset.i18n] ??= el.innerHTML; });
document.querySelectorAll('[data-i18n-label]').forEach(el => { es[el.dataset.i18nLabel] ??= el.getAttribute('aria-label'); });
es.title = document.title;
export let lang = localStorage.getItem('lang') === 'en' ? 'en' : 'es';

function apply() {
  const dict = lang === 'en' ? en : es;
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach(el => { const t = dict[el.dataset.i18n]; if (t != null) el.innerHTML = t; });
  document.querySelectorAll('[data-i18n-label]').forEach(el => { const t = dict[el.dataset.i18nLabel]; if (t != null) el.setAttribute('aria-label', t); });
  document.title = dict.title;
  const btn = document.querySelector('[data-lang-toggle]');
  if (btn) { btn.textContent = lang === 'en' ? 'ES' : 'EN'; btn.setAttribute('aria-label', lang === 'en' ? 'Ver en español' : 'Read in English'); }
  document.dispatchEvent(new CustomEvent('langchange', { detail: lang }));
}
document.querySelector('[data-lang-toggle]')?.addEventListener('click', () => {
  lang = lang === 'en' ? 'es' : 'en'; localStorage.setItem('lang', lang); apply();
});
if (lang === 'en') apply();
