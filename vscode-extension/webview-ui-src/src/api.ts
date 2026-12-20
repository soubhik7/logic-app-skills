/**
 * Webview ↔ extension host bridge and the (tiny) client store.
 * The host owns the session and pushes full `SessionView` snapshots; the webview only renders
 * them and sends API calls. Outside VS Code (vite dev / screenshots) a mock host is loaded.
 */
import { useSyncExternalStore } from 'react';
import type { HostMessage, SessionView } from '@shared/types';
import { openSettings, openSkills, openTokens, openReplay } from './ui';

interface VsCodeApi { postMessage(msg: unknown): void; getState(): unknown; setState(s: unknown): void }
declare function acquireVsCodeApi(): VsCodeApi;

export interface Toast { id: number; level: 'info' | 'warning' | 'error'; text: string }
interface Store { state: SessionView | null; toasts: Toast[] }

let store: Store = { state: null, toasts: [] };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());
const set = (patch: Partial<Store>) => { store = { ...store, ...patch }; emit(); };

const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
let nextId = 1;
let toastId = 1;

const isVsCode = typeof acquireVsCodeApi !== 'undefined';
const vscode: VsCodeApi | undefined = isVsCode ? acquireVsCodeApi() : undefined;

function handle(msg: HostMessage): void {
    if (!msg || typeof msg !== 'object') { return; }
    if (msg.type === 'apiResponse') {
        const p = pending.get(msg.id);
        if (!p) { return; }
        pending.delete(msg.id);
        if (msg.error) { p.reject(new Error(msg.error)); } else { p.resolve(msg.result); }
        if (msg.result && typeof msg.result === 'object' && 'sessionId' in (msg.result as object)) { set({ state: msg.result as SessionView }); }
    } else if (msg.type === 'state') {
        set({ state: msg.state });
    } else if (msg.type === 'toast') {
        toast(msg.text, msg.level);
    } else if (msg.type === 'ui') {
        if (msg.open === 'session') { openReplay(msg.sessionId); } else if (msg.open === 'settings') { openSettings(msg.tab); } else if (msg.open === 'tokens') { openTokens(); } else { openSkills(); }
    }
}

let mockCall: ((method: string, params: Record<string, unknown>) => Promise<unknown>) | undefined;

export async function init(): Promise<void> {
    if (vscode) {
        window.addEventListener('message', e => handle(e.data as HostMessage));
        vscode.postMessage({ type: 'ready' });
        void call('init').catch(() => undefined);
        return;
    }
    const mock = await import('./mock');
    mockCall = mock.createMockHost(s => set({ state: s }));
}

export function call<T = SessionView>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!vscode) { return (mockCall ? mockCall(method, params) : Promise.resolve(store.state)) as Promise<T>; }
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
        vscode.postMessage({ type: 'api', id, method, params });
    });
}

/** call() that reports failures as a toast instead of throwing. */
export async function act(method: string, params: Record<string, unknown> = {}): Promise<boolean> {
    try {
        await call(method, params);
        return true;
    } catch (e) {
        toast((e as Error).message, 'error');
        return false;
    }
}

export function toast(text: string, level: Toast['level'] = 'info'): void {
    const t = { id: toastId++, level, text };
    set({ toasts: [...store.toasts, t].slice(-4) });
    setTimeout(() => set({ toasts: store.toasts.filter(x => x.id !== t.id) }), level === 'error' ? 8000 : 4000);
}

export function dismissToast(id: number): void {
    set({ toasts: store.toasts.filter(x => x.id !== id) });
}

function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
export function useStore(): Store {
    return useSyncExternalStore(subscribe, () => store);
}
