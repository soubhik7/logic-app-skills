/** Local view state (not session state): which page / drawer is open. */
import { useSyncExternalStore } from 'react';

export type SettingsTab = 'appearance' | 'ai' | 'build' | 'guidelines' | 'learning' | 'language' | 'about';
interface Ui {
    settingsOpen: boolean; settingsTab: SettingsTab; skillsOpen: boolean; tokensOpen: boolean;
    /** An earlier session opened read-only (its session id). */
    replayId?: string;
    /** A request to open the workflow.json editor (optionally with the clipboard pasted in). */
    wfEditor?: { paste: boolean; tick: number };
    /** Counts the presses of the top bar's search box; the build view opens its search pane on each. */
    searchTick: number;
}

let ui: Ui = { settingsOpen: false, settingsTab: 'appearance', skillsOpen: false, tokensOpen: false, searchTick: 0 };
const listeners = new Set<() => void>();
const set = (patch: Partial<Ui>) => { ui = { ...ui, ...patch }; listeners.forEach(l => l()); };

export const openSettings = (tab: SettingsTab = ui.settingsTab) => set({ settingsOpen: true, settingsTab: tab, skillsOpen: false, tokensOpen: false, replayId: undefined });
/** Opens an earlier session (view only) in place of the build; the drawers close. */
export const openReplay = (sessionId: string) => set({ replayId: sessionId, settingsOpen: false, skillsOpen: false, tokensOpen: false });
export const closeReplay = () => set({ replayId: undefined });
export const closeSettings = () => set({ settingsOpen: false });
export const setSettingsTab = (tab: SettingsTab) => set({ settingsTab: tab });
export const openSkills = () => set({ skillsOpen: true, tokensOpen: false });
export const closeSkills = () => set({ skillsOpen: false });
export const openTokens = () => set({ tokensOpen: true, skillsOpen: false });
export const closeTokens = () => set({ tokensOpen: false });
export const openWorkflowEditor = (paste: boolean) => set({ wfEditor: { paste, tick: (ui.wfEditor?.tick ?? 0) + 1 } });
export const requestSearch = () => set({ searchTick: ui.searchTick + 1 });
export const consumeWorkflowEditor = () => set({ wfEditor: undefined });

export function useUi(): Ui {
    return useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => ui);
}

// Initial screen for the dev mock (#settings, #settings-ai, #skills, #tokens).
if (typeof location !== 'undefined') {
    const h = location.hash.replace('#', '');
    if (h.startsWith('settings')) { ui = { ...ui, settingsOpen: true, settingsTab: (h.split('-')[1] as SettingsTab) || 'appearance' }; }
    if (h === 'skills') { ui = { ...ui, skillsOpen: true }; }
    if (h === 'tokens') { ui = { ...ui, tokensOpen: true }; }
    if (h.startsWith('replay')) { ui = { ...ui, replayId: h.split(':')[1] || 's0' }; }
}
