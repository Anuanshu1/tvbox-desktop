export const HIDDEN_CAT_RE = /(理论|伦理|情色|成人|福利)/;

export function isHiddenCat(name) {
  return HIDDEN_CAT_RE.test(String(name ?? ''));
}

export function filterVisibleSubs(subs, testMode = false) {
  const list = Array.isArray(subs) ? subs : [];
  return testMode ? list : list.filter((s) => !isHiddenCat(s?.name));
}
