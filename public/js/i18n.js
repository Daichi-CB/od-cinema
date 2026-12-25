// Localization: UI strings are keyed by their Mongolian text (gettext style). Add a language by adding a dictionary.
// shortcut: English covers navigation and common chrome; untranslated keys fall back to Mongolian.
const DICT = {
  en: {
    'Нүүр': 'Home', 'Бүх кино': 'All movies', 'Шинээр нэмэгдсэн': 'New releases', 'Төрөл жанр': 'Genres', 'Монгол кино': 'Mongolian', 'AI кино': 'AI films',
    'Миний жагсаалт': 'My list', 'Хайх...': 'Search...', 'Кино': 'Movies', 'AI хайлт': 'AI search', 'Жагсаалт': 'List', 'Профайл': 'Profile',
    'Нэвтрэх': 'Sign in', 'Бүртгүүлэх': 'Sign up', 'Үзэх': 'Watch', 'Дэлгэрэнгүй': 'Details', 'Тренд болж буй': 'Trending', 'Үргэлжлүүлэн үзэх': 'Continue watching',
    'Кино оруулах': 'Upload', 'Тохиргоо': 'Settings', 'Админы удирдлага': 'Admin dashboard', 'Ачаалж байна': 'Loading', 'Үр дүн олдсонгүй': 'No results', 'Гарах': 'Sign out',
    'Мэдэгдэл': 'Notifications', 'Үзэлтийн түүх': 'Watch history',
  },
};
let lang = localStorage.getItem('lang') || document.documentElement.lang || 'mn';
export const getLang = () => lang;
export function setLang(l) { lang = l; localStorage.setItem('lang', l); document.documentElement.lang = l; apply(); }
export const t = (s) => (lang !== 'mn' && DICT[lang]?.[s]) || s;
export function apply(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.dataset.mn ??= el.textContent; el.textContent = t(el.dataset.mn); });
  root.querySelectorAll('.bottom-nav span').forEach((el) => { el.dataset.mn ??= el.textContent; el.textContent = t(el.dataset.mn); });
  const s = root.querySelector('.nav-search input'); if (s) s.placeholder = t('Хайх...');
}
