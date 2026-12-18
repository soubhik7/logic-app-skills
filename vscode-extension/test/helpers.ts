import * as path from 'path';
import { gzipSync } from 'fflate';
import { SkillsLibrary } from '../src/skills/skillsLibrary';
import type { TarFile } from '../src/learning/tar';

export const SKILLS_DIR = process.env.SKILLS_DIR || path.resolve(process.cwd(), '..', 'integration-skills', 'skills');

let cached: SkillsLibrary | undefined;
export function lib(): SkillsLibrary {
    cached ??= SkillsLibrary.load(SKILLS_DIR, 'workspace');
    return cached;
}

/** Anthropic Messages streaming (SSE) body for a text reply. */
export function anthropicSse(text: string, opts: { model?: string; stopReason?: string; category?: string; usage?: Record<string, number> } = {}): string {
    const ev = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    const parts: string[] = [
        ev('message_start', { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: opts.model ?? 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1, ...opts.usage } } }),
    ];
    if (text) {
        parts.push(ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
        for (let i = 0; i < text.length; i += 400) {
            parts.push(ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(i, i + 400) } }));
        }
        parts.push(ev('content_block_stop', { type: 'content_block_stop', index: 0 }));
    }
    const stop = opts.stopReason ?? 'end_turn';
    parts.push(ev('message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null, ...(stop === 'refusal' ? { stop_details: { type: 'refusal', category: opts.category ?? null, explanation: null } } : {}) }, usage: { output_tokens: 5 } }));
    parts.push(ev('message_stop', { type: 'message_stop' }));
    return parts.join('');
}

export interface Recorded { url: string; method: string; headers: Record<string, string>; body: any }

function headersOf(init: RequestInit | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    const h = init?.headers;
    if (!h) { return out; }
    if (h instanceof Headers) { h.forEach((v, k) => { out[k.toLowerCase()] = v; }); }
    else if (Array.isArray(h)) { for (const [k, v] of h) { out[k.toLowerCase()] = v; } }
    else { for (const [k, v] of Object.entries(h)) { out[k.toLowerCase()] = String(v); } }
    return out;
}

/**
 * fetch stub: `route(url, method, body)` returns a Response; every call is recorded.
 * Bodies sent as JSON strings are parsed for assertions.
 */
export function stubFetch(route: (r: Recorded) => Response | Promise<Response>): { fetch: typeof fetch; calls: Recorded[] } {
    const calls: Recorded[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (init?.signal?.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
        let body: any = init?.body;
        if (typeof body === 'string') { try { body = JSON.parse(body); } catch { /* keep text */ } }
        else if (body instanceof URLSearchParams) { body = Object.fromEntries(body.entries()); }
        const rec = { url, method: (init?.method ?? 'GET').toUpperCase(), headers: headersOf(init), body };
        calls.push(rec);
        return route(rec);
    }) as typeof fetch;
    return { fetch: f, calls };
}

export const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
export const sse = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });

export const CLAUDE_MODEL_JSON = {
    type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-10-01T00:00:00Z', max_input_tokens: 1_000_000, max_tokens: 128_000,
    capabilities: { thinking: { supported: true, types: { adaptive: { supported: true }, enabled: { supported: false } } }, effort: { supported: true } },
};

/** Writes a .tar.gz in the ustar layout GitHub serves from /tarball/{ref} (pax header for long paths). */
export function writeTarGz(files: TarFile[]): Uint8Array {
    const enc = new TextEncoder();
    const chunks: Uint8Array[] = [];
    const header = (name: string, size: number, type: string) => {
        const h = new Uint8Array(512);
        const put = (s: string, o: number, l: number) => h.set(enc.encode(s).subarray(0, l), o);
        put(name, 0, 100);
        put('0000644\0', 100, 8); put('0000000\0', 108, 8); put('0000000\0', 116, 8);
        put(size.toString(8).padStart(11, '0') + '\0', 124, 12);
        put('00000000000\0', 136, 12);
        put('        ', 148, 8);
        put(type, 156, 1);
        put('ustar\u000000', 257, 8);
        let sum = 0;
        for (const x of h) { sum += x; }
        put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
        return h;
    };
    const pad = (n: number) => new Uint8Array((512 - (n % 512)) % 512);
    for (const f of files) {
        let name = f.path;
        if (enc.encode(name).length > 99) {
            const rec = ` path=${name}\n`;
            let len = rec.length;
            while (String(len).length + rec.length !== len) { len = String(len).length + rec.length; }
            const pax = enc.encode(`${len}${rec}`);
            chunks.push(header('PaxHeader', pax.length, 'x'), pax, pad(pax.length));
            name = name.slice(-90);
        }
        chunks.push(header(name, f.data.length, '0'), f.data, pad(f.data.length));
    }
    chunks.push(new Uint8Array(1024));
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return gzipSync(out);
}
