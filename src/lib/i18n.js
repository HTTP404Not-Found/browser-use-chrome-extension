// Shared with the service worker: no document dependency or async module import.
let language = 'zh-TW';
const supported = ['en', 'zh-TW', 'zh-CN'];

export async function initI18n() {
  const { language: saved } = await chrome.storage.local.get('language');
  language = supported.includes(saved) ? saved : 'zh-TW';
  if (typeof document !== 'undefined') document.documentElement.lang = language;
  return language;
}

export function t(en, tw, cn) {
  return language === 'en' ? en : language === 'zh-CN' ? cn ?? tw ?? en : tw ?? en;
}
