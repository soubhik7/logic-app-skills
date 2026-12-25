/**
 * GitHub Copilot through the VS Code Language Model API (`vscode.lm`) — the same approach as the
 * Liquid Template Debugger's Copilot provider: no API key, VS Code handles GitHub sign-in and asks
 * the user once for consent to let this extension use Copilot models.
 */
import * as vscode from 'vscode';
import { modelTier, tierRank } from './modelTier';

const TIMEOUT_MS = 5 * 60_000;
const JUSTIFICATION = 'Logic App Workflow Builder uses Copilot to analyze your LLD and recommend workflow triggers and actions from your integration skills.';

export async function listCopilotModels(): Promise<vscode.LanguageModelChat[]> {
    try {
        return await vscode.lm.selectChatModels({ vendor: 'copilot' });
    } catch {
        return [];
    }
}

/**
 * Picks the requested model, else the preferred id/family from settings, else the most capable one
 * (by modelTier, then the largest input window) — never just the first the API lists, which may be a
 * small model whose accuracy is much lower.
 */
export function chooseModel(models: vscode.LanguageModelChat[], requested?: string, preferred?: string): vscode.LanguageModelChat | undefined {
    if (models.length === 0) { return undefined; }
    const byIdOrFamily = (key?: string) => key ? models.find(m => m.id === key) ?? models.find(m => m.family === key) ?? models.find(m => m.family.startsWith(key)) : undefined;
    const best = [...models].sort((a, b) => tierRank(modelTier(a.id, a.family)) - tierRank(modelTier(b.id, b.family)) || (b.maxInputTokens ?? 0) - (a.maxInputTokens ?? 0))[0];
    return byIdOrFamily(requested) ?? byIdOrFamily(preferred) ?? best;
}

export function unavailableMessage(): string {
    return 'No GitHub Copilot models are available. Install GitHub Copilot Chat and sign in to GitHub in VS Code, then try again.';
}

/** Characters of prompt the model can take (≈3 characters per token, capped for latency). */
export function promptBudgetChars(model: vscode.LanguageModelChat, cap = 360_000): number {
    const tokens = model.maxInputTokens > 0 ? model.maxInputTokens : 32_000;
    return Math.min(cap, Math.floor(tokens * 3 * 0.9));
}

function describeLmError(err: unknown): string {
    if (err instanceof vscode.LanguageModelError) {
        if (err.code === vscode.LanguageModelError.NoPermissions.name) { return 'permission to use Copilot models was not granted — run the action again and choose "Allow"'; }
        if (err.code === vscode.LanguageModelError.Blocked.name) { return 'the request was blocked (quota or content policy) — try again later or choose another model'; }
        if (err.code === vscode.LanguageModelError.NotFound.name) { return 'the selected Copilot model is no longer available — pick another model'; }
    }
    return (err as Error)?.message ?? String(err);
}

/**
 * Copilot's own token count for a text (`LanguageModelChat.countTokens`), or undefined when the
 * model cannot count or takes longer than `timeoutMs` — counting must never slow a request down.
 */
export async function countTokensSafe(model: vscode.LanguageModelChat, text: string, token?: vscode.CancellationToken, timeoutMs = 4_000): Promise<number | undefined> {
    if (typeof model.countTokens !== 'function' || !text) { return undefined; }
    let timer: NodeJS.Timeout | undefined;
    try {
        const n = await Promise.race([
            Promise.resolve(model.countTokens(text, token)),
            new Promise<undefined>(res => { timer = setTimeout(() => res(undefined), timeoutMs); }),
        ]);
        return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined;
    } catch {
        return undefined;
    } finally {
        if (timer) { clearTimeout(timer); }
    }
}

/**
 * Why this Copilot model cannot read pictures, or undefined when it can (or does not say).
 * Pictures go through `LanguageModelDataPart`, which older VS Code versions do not have.
 */
export function copilotPictureSupport(model: vscode.LanguageModelChat): string | undefined {
    const DataPart = (vscode as unknown as { LanguageModelDataPart?: { image?: unknown } }).LanguageModelDataPart;
    if (typeof DataPart?.image !== 'function') { return 'this VS Code version cannot send pictures to Copilot — update VS Code, or switch the AI engine to Claude or Gemini'; }
    const caps = (model as unknown as { capabilities?: { supportsImageToText?: boolean } }).capabilities;
    if (caps?.supportsImageToText === false) { return `the Copilot model ${model.name} cannot read pictures — choose one that can (for example a GPT-4.1/5 or Claude model) in Settings → AI engine`; }
    return undefined;
}

/** Sends a prompt with pictures (PNG/JPEG/GIF/WebP) to Copilot. Check `copilotPictureSupport` first. */
export async function completeWithPictures(model: vscode.LanguageModelChat, prompt: string, pictures: Array<{ mime: string; data: Uint8Array }>, token?: vscode.CancellationToken): Promise<string> {
    const DataPart = (vscode as unknown as { LanguageModelDataPart: { image(data: Uint8Array, mime: string): unknown } }).LanguageModelDataPart;
    const parts = [...pictures.map(p => DataPart.image(p.data, p.mime)), new vscode.LanguageModelTextPart(prompt)];
    return completeText(model, parts as unknown as vscode.LanguageModelTextPart[], token);
}

export async function completeText(model: vscode.LanguageModelChat, prompt: string | vscode.LanguageModelTextPart[], token?: vscode.CancellationToken): Promise<string> {
    const cts = new vscode.CancellationTokenSource();
    const outer = token?.onCancellationRequested(() => cts.cancel());
    const timer = setTimeout(() => cts.cancel(), TIMEOUT_MS);
    try {
        const response = await model.sendRequest([vscode.LanguageModelChatMessage.User(prompt)], { justification: JUSTIFICATION }, cts.token);
        let text = '';
        for await (const chunk of response.text) { text += chunk; }
        if (cts.token.isCancellationRequested) {
            throw new Error(token?.isCancellationRequested ? 'Cancelled' : `Copilot did not answer within ${TIMEOUT_MS / 60_000} minutes`);
        }
        if (!text.trim()) { throw new Error('Copilot returned an empty response'); }
        return text;
    } catch (err) {
        if ((err as Error)?.message === 'Cancelled' || token?.isCancellationRequested) { throw new Error('Cancelled'); }
        throw new Error(`Copilot request failed: ${describeLmError(err)}`);
    } finally {
        clearTimeout(timer);
        outer?.dispose();
        cts.dispose();
    }
}

/**
 * M-3 (opt-in spike, `logicAppBuilder.ai.copilotStructuredOutput`): the answer as the forced input of one tool
 * whose input schema is the answer's JSON schema, so a model that tends to wrap the JSON in prose or fences
 * returns the object itself. Returns undefined when the model made no tool call (the caller then asks for
 * plain text, as before); an API error is rethrown for the caller to treat the same way.
 */
export async function completeStructured(model: vscode.LanguageModelChat, prompt: string, schema: Record<string, unknown>, token?: vscode.CancellationToken): Promise<string | undefined> {
    const cts = new vscode.CancellationTokenSource();
    const outer = token?.onCancellationRequested(() => cts.cancel());
    const timer = setTimeout(() => cts.cancel(), TIMEOUT_MS);
    try {
        const response = await model.sendRequest([vscode.LanguageModelChatMessage.User(prompt)], {
            justification: JUSTIFICATION,
            tools: [{ name: 'answer', description: 'Return the answer as the input of this tool (the JSON object described in the prompt).', inputSchema: schema }],
            toolMode: vscode.LanguageModelChatToolMode.Required,
        }, cts.token);
        const parts: unknown[] = [];
        for await (const part of response.stream) { parts.push(part); }
        return toolInputOf(parts);
    } catch (err) {
        if ((err as Error)?.message === 'Cancelled' || token?.isCancellationRequested) { throw new Error('Cancelled'); }
        throw new Error(`Copilot request failed: ${describeLmError(err)}`);
    } finally {
        clearTimeout(timer);
        outer?.dispose();
        cts.dispose();
    }
}

/** The JSON text of the first tool call named "answer" in a response stream (undefined when there is none). */
export function toolInputOf(parts: unknown[]): string | undefined {
    for (const p of parts) {
        const c = p as { name?: unknown; input?: unknown };
        if (c && typeof c === 'object' && c.name === 'answer' && c.input && typeof c.input === 'object') { return JSON.stringify(c.input); }
    }
    return undefined;
}
