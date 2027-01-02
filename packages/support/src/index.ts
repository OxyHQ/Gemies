export {
  DEFAULT_AI_NOTICE_VERSION,
  DEFAULT_API_BASE_URL,
  normalizeConfig,
  SupportConfigError,
} from './config';
export type {
  NormalizedSupportConfig,
  SupportBranding,
  SupportConfig,
  SupportHandoffInfo,
  SupportPosition,
} from './config';
export { resolveLocale, SUPPORT_LOCALES } from './i18n';
export type { SupportLocale } from './i18n';
export { SupportLauncher, SupportProvider, SupportWidget, useSupport } from './react';
export type { SupportProviderProps, UseSupport } from './react';
