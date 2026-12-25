/**
 * Theme, accent and text direction — the same choices as the Liquid Template Debugger.
 * 'auto' uses VS Code's own colour tokens (follows every VS Code theme live); the named themes
 * are palettes defined in styles.css under html[data-theme="…"].
 */
import type { ThemeId, UiPrefs, LanguageCode } from '@shared/types';
import { LANGUAGES } from './i18n';
import { revealTheme } from './motion';

export const ACCENTS: Array<{ id: string; a: string; b: string }> = [
    { id: 'azure', a: '#0078d4', b: '#2899f5' },
    { id: 'indigo', a: '#6366f1', b: '#8b5cf6' },
    { id: 'violet', a: '#8b5cf6', b: '#a855f7' },
    { id: 'blue', a: '#3b82f6', b: '#6366f1' },
    { id: 'cyan', a: '#06b6d4', b: '#3b82f6' },
    { id: 'emerald', a: '#10b981', b: '#14b8a6' },
    { id: 'orange', a: '#f97316', b: '#f59e0b' },
    { id: 'rose', a: '#f43f5e', b: '#ec4899' },
    // Monochrome: near-black in light themes, near-white in dark ones (see --ink in styles.css).
    { id: 'ink', a: 'var(--ink)', b: 'var(--ink-2)' },
];

/** Swatch colours for the theme picker: [background, panel, text]. */
export const THEMES: Array<{ id: ThemeId; dark: boolean; swatch: [string, string, string] }> = [
    { id: 'auto', dark: true, swatch: ['var(--vscode-editor-background, #1e1e1e)', 'var(--vscode-sideBar-background, #252526)', 'var(--vscode-foreground, #ccc)'] },
    { id: 'dark', dark: true, swatch: ['#0a0a12', '#16161f', '#e2e8f0'] },
    { id: 'midnight', dark: true, swatch: ['#02040a', '#161b22', '#c9d1d9'] },
    { id: 'dark-cool', dark: true, swatch: ['#060810', '#0f162c', '#d1e8f8'] },
    { id: 'dark-warm', dark: true, swatch: ['#0d0906', '#1c1209', '#f0e6d8'] },
    { id: 'glass-dark', dark: true, swatch: ['#030712', 'rgba(31,41,55,.7)', '#f8fafc'] },
    { id: 'light', dark: false, swatch: ['#f0f2f5', '#ffffff', '#1e293b'] },
    { id: 'light-cool', dark: false, swatch: ['#eef4fb', '#ffffff', '#0c2440'] },
    { id: 'light-warm', dark: false, swatch: ['#fdf6ee', '#ffffff', '#2c1608'] },
    { id: 'glass-light', dark: false, swatch: ['#f8fafc', 'rgba(255,255,255,.75)', '#0f172a'] },
    { id: 'light-studio', dark: false, swatch: ['#e5e5e2', '#f2f2f2', '#0a0a0a'] },
    { id: 'dark-studio', dark: true, swatch: ['#0d0d0d', '#161616', '#e0e0e0'] },
];

export function accentColors(accent: string): { a: string; b: string } {
    const preset = ACCENTS.find(x => x.id === accent);
    if (preset) { return { a: preset.a, b: preset.b }; }
    if (/^#[0-9a-f]{6}$/i.test(accent)) { return { a: accent, b: `color-mix(in srgb, ${accent} 65%, #2899f5)` }; }
    return ACCENTS[0];
}

/** Applies theme, accent, language and direction to the document (idempotent). */
export function applyPrefs(prefs: UiPrefs, lang: LanguageCode): void {
    const root = document.documentElement;
    const { a, b } = accentColors(prefs.accent);
    const theme = prefs.theme === 'auto' ? null : prefs.theme;
    const paint = () => {
        if (theme) { root.setAttribute('data-theme', theme); } else { root.removeAttribute('data-theme'); }
        root.style.setProperty('--accent', a);
        root.style.setProperty('--accent-2', b);
        // Text on an accent fill: white, except on the monochrome ink accent (inverts with the theme).
        root.style.setProperty('--on-accent', prefs.accent === 'ink' ? 'var(--ink-on)' : '#fff');
    };
    // A real change of theme or accent (not the first paint) grows in as a circle from the click.
    const changed = root.dataset.painted === '1' && (root.getAttribute('data-theme') !== theme || root.style.getPropertyValue('--accent') !== a);
    if (changed) { revealTheme(paint); } else { paint(); }
    root.dataset.painted = '1';
    root.lang = lang;
    root.dir = LANGUAGES.find(l => l.code === lang)?.rtl ? 'rtl' : 'ltr';
}
