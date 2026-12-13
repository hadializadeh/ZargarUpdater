'use strict';
// Categories (دسته‌بندی) of the entries. Every entry has `type` = the id of its category.
// "site" and "app" are the two built-in starting categories; the person can rename, add and delete categories.
const DEFAULT_CATS = [
  { id: 'site', name: 'سایت' },
  { id: 'app', name: 'اپ' }
];
const slug = (s) => /^[a-z0-9_-]{1,40}$/i.test(String(s));

// the list of categories of a config; an old config without categories gets the two defaults
function normalizeCats(cfg) {
  const seen = new Set();
  const out = [];
  for (const c of (cfg && Array.isArray(cfg.categories) ? cfg.categories : [])) {
    if (!c || !slug(c.id) || seen.has(c.id) || !String(c.name || '').trim()) continue;
    seen.add(c.id);
    out.push({ id: String(c.id), name: String(c.name).trim().slice(0, 40) });
  }
  return out.length ? out : DEFAULT_CATS.map((c) => ({ ...c }));
}
// category id of an entry; an entry with an unknown or missing type belongs to the first category
const catIdOf = (site, cats) => (site && cats.some((c) => c.id === site.type) ? site.type : cats[0].id);
const newCatId = () => 'cat-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

module.exports = { DEFAULT_CATS, normalizeCats, catIdOf, newCatId, slug };
