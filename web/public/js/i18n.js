import { state, elements, getServerNowSeconds } from "./state.js";

export const uiLanguages = [
  { code: "zh", label: "简体中文", locale: "zh-CN", contentLanguageCode: "CHS", regionPriority: ["China"] },
  { code: "ja", label: "日本語", locale: "ja-JP", contentLanguageCode: "JA", regionPriority: ["Japan"] },
  { code: "en", label: "English", locale: "en-US", contentLanguageCode: "EN", regionPriority: ["North America", "Europe"] },
  { code: "de", label: "Deutsch", locale: "de-DE", contentLanguageCode: "DE", regionPriority: ["Europe", "North America"] },
  { code: "fr", label: "Français", locale: "fr-FR", contentLanguageCode: "FR", regionPriority: ["Europe", "North America"] },
  { code: "ko", label: "한국어", locale: "ko-KR", contentLanguageCode: "KO", regionPriority: ["Korea"] }
];

export function t(key, params = {}) {
  let text = window.uiTranslations?.[state.uiLanguageCode]?.[key] ?? window.uiTranslations?.zh?.[key] ?? key;
  for (const [name, value] of Object.entries(params))
    text = text.replaceAll(`{${name}}`, String(value));
  return text;
}

export function getUILanguage() {
  return uiLanguages.find(language => language.code === state.uiLanguageCode) ?? uiLanguages[0];
}

export function getSelectedLanguage() {
  return state.languages.find(language => language.code === getUILanguage().contentLanguageCode) ?? state.languages[0];
}

export function restoreUILanguage() {
  const storedLanguage = localStorage.getItem("ce-crowdsource-ui-language");
  if (uiLanguages.some(language => language.code === storedLanguage)) {
    state.uiLanguageCode = storedLanguage;
    return;
  }

  const browserLanguage = navigator.language.toLowerCase();
  if (browserLanguage.startsWith("ko"))
    state.uiLanguageCode = "ko";
  else if (browserLanguage.startsWith("ja"))
    state.uiLanguageCode = "ja";
  else if (browserLanguage.startsWith("de"))
    state.uiLanguageCode = "de";
  else if (browserLanguage.startsWith("fr"))
    state.uiLanguageCode = "fr";
  else if (browserLanguage.startsWith("zh"))
    state.uiLanguageCode = "zh";
  else
    state.uiLanguageCode = "en";
}

export function populateUILanguages() {
  const fragment = document.createDocumentFragment();
  for (const uiLanguage of uiLanguages) {
    const option = document.createElement("option");
    option.value = uiLanguage.code;
    option.textContent = uiLanguage.label;
    fragment.append(option);
  }

  elements.uiLanguageSelect.replaceChildren(fragment);
  elements.uiLanguageSelect.value = state.uiLanguageCode;
}

export function syncUILanguageSelects() {
  elements.uiLanguageSelect.value = state.uiLanguageCode;
}

export function applyUILanguage() {
  document.documentElement.lang = getUILanguage().locale;
  document.title = t("siteTitle");
  for (const element of document.querySelectorAll("[data-i18n]"))
    element.textContent = t(element.dataset.i18n);
  for (const element of document.querySelectorAll("[data-i18n-aria-label]"))
    element.setAttribute("aria-label", t(element.dataset.i18nAriaLabel));
  for (const element of document.querySelectorAll("[data-i18n-title]"))
    element.setAttribute("title", t(element.dataset.i18nTitle));
  for (const element of document.querySelectorAll("[data-i18n-placeholder]"))
    element.setAttribute("placeholder", t(element.dataset.i18nPlaceholder));
}

export function formatAbsoluteTime(unixSeconds) {
  return new Intl.DateTimeFormat(getSelectedLanguage().locale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(new Date(unixSeconds * 1000));
}

export function formatRelativeTime(unixSeconds) {
  const difference = Math.max(0, getServerNowSeconds() - unixSeconds);
  const formatter = new Intl.RelativeTimeFormat(getSelectedLanguage().locale, { numeric: "always" });
  if (difference < 60) return formatter.format(-difference, "second");
  if (difference < 3600) return formatter.format(-Math.floor(difference / 60), "minute");
  return formatter.format(-Math.floor(difference / 3600), "hour");
}

export function formatCooldownMinutes(unixSeconds) {
  const minutes = Math.max(1, Math.ceil((unixSeconds - getServerNowSeconds()) / 60));
  return t("statusCooldown", { minutes });
}

export function formatTimeOfDay(unixSeconds) {
  return new Intl.DateTimeFormat(getSelectedLanguage().locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(new Date(unixSeconds * 1000));
}
