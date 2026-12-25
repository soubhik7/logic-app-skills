/**
 * Language Model tools — how the GitHub Copilot agent (agent mode, or any chat participant) uses
 * the governed skills and drives the builder:
 *   #logicappCatalog  search the catalog          #logicappEntry  exact shape of one entry
 *   #logicappSkill    rules of one skill           #logicappDraft  workflow being built
 *   #logicappPropose  show ONE step in the builder; the user accepts / refines / skips there and
 *                     the tool returns that decision to the agent.
 */
import * as vscode from 'vscode';
import type { BuilderController } from '../controller';
import { sanitizeName } from '../builder/workflowModel';
import { guardPrompt } from '../ai/prompt';
import { privacyOptions } from '../security/privacyConfig';
import { nextPendingStep, type RawRecommendation } from '../ai/prompts';

function text(s: string): vscode.LanguageModelToolResult {
    return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(s)]);
}

const MAX_TOOL_TEXT = 60_000;
function clip(s: string): string {
    return s.length > MAX_TOOL_TEXT ? `${s.slice(0, MAX_TOOL_TEXT)}\n…(truncated)` : s;
}

export function registerTools(controller: BuilderController): vscode.Disposable[] {
    const noSkills = () => text('The integration skills are not loaded. Ask the user to run "Logic App Builder: Select Skills Folder…".');

    return [
        vscode.lm.registerTool<{ query: string; kind?: string; limit?: number }>('logicAppBuilder_searchCatalog', {
            async invoke(options) {
                const lib = controller.skills;
                if (!lib) { return noSkills(); }
                const { query, kind } = options.input;
                const limit = Math.min(Math.max(Number(options.input.limit) || 10, 1), 30);
                const hits = controller.trackSkills('tool', `#logicappCatalog ${String(query ?? '')}`.slice(0, 80), () => lib.search(String(query ?? ''), { kinds: kind ? [kind] : undefined, limit }));
                if (!hits.length) { return text(`No catalog entries match "${query}". Treat the capability as a GAP: do not invent a shape; use <TODO:...> and tell the user.`); }
                return text(hits.map(h => `${h.entry.id} | ${h.entry.kind} | ${h.entry.title} | tier ${h.entry.verification?.tier ?? 'unknown'}`).join('\n') +
                    '\n\nCall logicAppBuilder_getCatalogEntry for the exact codeView before writing JSON.');
            },
            prepareInvocation(options) {
                return { invocationMessage: `Searching the skills catalog for "${options.input.query}"` };
            },
        }),
        vscode.lm.registerTool<{ id: string }>('logicAppBuilder_getCatalogEntry', {
            async invoke(options) {
                const lib = controller.skills;
                if (!lib) { return noSkills(); }
                const e = controller.trackSkills('tool', `#logicappEntry ${String(options.input.id ?? '')}`.slice(0, 80), () => lib.entryForPrompt(String(options.input.id ?? ''), 2));
                if (!e) { return text(`No catalog entry "${options.input.id}". Search with logicAppBuilder_searchCatalog first.`); }
                return text(clip(JSON.stringify(e, null, 1)));
            },
            prepareInvocation(options) {
                return { invocationMessage: `Reading catalog entry ${options.input.id}` };
            },
        }),
        vscode.lm.registerTool<{ name?: string }>('logicAppBuilder_getSkill', {
            async invoke(options) {
                const lib = controller.skills;
                if (!lib) { return noSkills(); }
                const name = String(options.input.name ?? '').trim();
                if (!name) { return text(lib.listSkills().map(s => `${s.name} — ${s.title} (${s.phase}, ${s.status})`).join('\n')); }
                return text(clip(controller.trackSkills('tool', `#logicappSkill ${name}`.slice(0, 80), () => lib.skillMarkdown(name))));
            },
            prepareInvocation(options) {
                return { invocationMessage: options.input.name ? `Reading skill ${options.input.name}` : 'Listing integration skills' };
            },
        }),
        vscode.lm.registerTool<Record<string, never>>('logicAppBuilder_getWorkflowDraft', {
            async invoke() {
                const s = controller.current;
                const d = s.data;
                if (d.phase !== 'build') { return text('No workflow is being built. The user can start one with @logicapp /build (or the "Open Workflow Builder" command).'); }
                const next = nextPendingStep(s.outline);
                const lines = [
                    `Workflow: ${d.settings.workflowName} (project ${d.settings.projectName}, profile ${s.effectiveProfile() ?? 'not set'})`,
                    `Cursor (where the next step goes): ${d.cursor}`,
                    'Containers:',
                    ...s.containers().map(c => `${'  '.repeat(c.depth)}- ${c.id} (${c.label}): ${c.actions.join(', ') || 'empty'}`),
                    `Accepted steps: ${d.steps.map(x => `${x.name} [${x.catalogId ?? 'no catalog'}]`).join(', ') || 'none'}`,
                    next ? `Next pending outline item: ${next.kind === 'trigger' ? 'TRIGGER' : next.id} ${next.title}${next.candidates.length ? ` (candidates ${next.candidates.join(', ')})` : ''}` : 'Outline: none or complete',
                    d.pending ? `A recommendation is waiting for the user's decision: ${d.pending.recommendations.map(r => r.name).join(' / ')}` : '',
                    '', 'workflow.json (values marked [HIDDEN:…] stay on the user\'s machine — copy them unchanged, only into the same action):', controller.workflowForAgent(),
                ];
                // The agent is a model too: the same egress guard as every other prompt.
                return text(clip(guardPrompt(lines.filter(Boolean).join('\n'), privacyOptions(), s.vault.knownValues()).prompt as string));
            },
            prepareInvocation() {
                return { invocationMessage: 'Reading the workflow being built' };
            },
        }),
        vscode.lm.registerTool<{ kind?: string; name?: string; container?: string; catalogId?: string; title?: string; rationale?: string; lldRef?: string; definition?: Record<string, unknown> }>('logicAppBuilder_proposeStep', {
            async invoke(options, token) {
                const i = options.input;
                const def = i.definition;
                if (!def || typeof def !== 'object' || Array.isArray(def) || typeof def.type !== 'string') {
                    return text('definition must be the trigger/action object with a "type" (without its name key).');
                }
                const raw: RawRecommendation = {
                    kind: i.kind === 'trigger' ? 'trigger' : 'action',
                    mode: 'add',
                    name: sanitizeName(String(i.name ?? 'New_Action')),
                    container: typeof i.container === 'string' ? i.container : undefined,
                    runAfter: (def as Record<string, unknown>).runAfter,
                    catalogId: typeof i.catalogId === 'string' ? i.catalogId : undefined,
                    title: String(i.title ?? i.name ?? ''),
                    rationale: String(i.rationale ?? ''),
                    lldRef: typeof i.lldRef === 'string' ? i.lldRef : undefined,
                    definition: def,
                    appSettings: [], connections: [], todos: [], assumptions: [], skillRules: [],
                    confidence: 'medium',
                };
                return text(await controller.proposeFromAgent(raw, token));
            },
            prepareInvocation(options) {
                return { invocationMessage: `Showing ${options.input.kind ?? 'step'} "${options.input.name}" in the Logic App Builder for your decision` };
            },
        }),
    ];
}
