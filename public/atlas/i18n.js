// Prefer the study URL's explicit choice, then the first supported browser language.
export function selectLanguage(search = '', preferences = []) {
  const explicit = new URLSearchParams(search).get('lang');
  if (explicit === 'fi' || explicit === 'en') return explicit;
  for (const tag of preferences) {
    const primary = String(tag).toLowerCase().split('-')[0];
    if (primary === 'fi' || primary === 'en') return primary;
  }
  return 'en';
}

export const lang = selectLanguage(
  globalThis.location?.search,
  globalThis.navigator?.languages ?? [globalThis.navigator?.language]
);
export const t = (english, finnish) => (lang === 'fi' ? finnish : english);
export const locale = t('en-US', 'fi-FI');

export function bindLanguageSwitch(select) {
  select.value = lang;
  select.onchange = () => {
    const url = new URL(location.href);
    url.searchParams.set('lang', select.value);
    location.assign(url);
  };
}
