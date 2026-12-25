/**
 * Minimal i18n (no dependency): flat dictionaries, `{name}` interpolation, English fallback.
 * Same 10 languages as the Liquid Template Debugger; Arabic is right-to-left.
 */
import { useStore } from '../api';
import type { LanguageCode } from '@shared/types';
import { en, type Dict, type Key } from './en';
import { zhCN } from './zh-CN';
import { zhTW } from './zh-TW';
import { es } from './es';
import { fr } from './fr';
import { de } from './de';
import { ja } from './ja';
import { ko } from './ko';
import { ptBR } from './pt-BR';
import { ar } from './ar';

export type { Key };

export const LANGUAGES: Array<{ code: LanguageCode; name: string; native: string; rtl?: boolean }> = [
    { code: 'en', name: 'English', native: 'English' },
    { code: 'zh-CN', name: 'Chinese (Simplified)', native: '中文 (简体)' },
    { code: 'zh-TW', name: 'Chinese (Traditional)', native: '中文 (繁體)' },
    { code: 'es', name: 'Spanish', native: 'Español' },
    { code: 'fr', name: 'French', native: 'Français' },
    { code: 'de', name: 'German', native: 'Deutsch' },
    { code: 'ja', name: 'Japanese', native: '日本語' },
    { code: 'ko', name: 'Korean', native: '한국어' },
    { code: 'pt-BR', name: 'Portuguese (Brazil)', native: 'Português (Brasil)' },
    { code: 'ar', name: 'Arabic', native: 'العربية', rtl: true },
];

const DICTS: Record<LanguageCode, Partial<Dict>> = { en, 'zh-CN': zhCN, 'zh-TW': zhTW, es, fr, de, ja, ko, 'pt-BR': ptBR, ar };

/** Maps a VS Code / browser locale ("de-de", "zh-hant", "pt") to a supported code. */
export function resolveLocale(locale: string): LanguageCode {
    const lc = (locale || 'en').toLowerCase().replace('_', '-');
    const exact = LANGUAGES.find(l => l.code.toLowerCase() === lc);
    if (exact) { return exact.code; }
    const base = lc.split('-')[0];
    if (base === 'zh') { return /-(tw|hk|mo|hant)/.test(lc) ? 'zh-TW' : 'zh-CN'; }
    if (base === 'pt') { return 'pt-BR'; }
    return LANGUAGES.find(l => l.code === base)?.code ?? 'en';
}

export function effectiveLanguage(pref: LanguageCode | 'auto' | undefined, vscodeLanguage: string | undefined): LanguageCode {
    return pref && pref !== 'auto' ? pref : resolveLocale(vscodeLanguage || navigator.language || 'en');
}

export function translate(lang: LanguageCode, key: Key, vars?: Record<string, string | number>): string {
    const s = (DICTS[lang]?.[key] ?? en[key] ?? key) as string;
    return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] !== undefined ? String(vars[k]) : m)) : s;
}

export type T = (key: Key, vars?: Record<string, string | number>) => string;

/** Translator bound to the language in the current session view. */
export function useT(): T {
    const { state } = useStore();
    const lang = effectiveLanguage(state?.prefs.language, state?.vscodeLanguage);
    return (key, vars) => translate(lang, key, vars);
}

export function useLang(): LanguageCode {
    const { state } = useStore();
    return effectiveLanguage(state?.prefs.language, state?.vscodeLanguage);
}
