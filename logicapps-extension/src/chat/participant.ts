/**
 * @logicapp — GitHub Copilot Chat participant backed by the governed integration skills.
 *   /build    open the step-by-step builder with the current / attached file as the LLD
 *   /next     ask the builder for the next recommendation (decide in the panel)
 *   /catalog  search the skills catalog       /skill  show one skill's rules
 *   (no command) answer a question grounded on the catalog + skill rules
 */
import * as vscode from 'vscode';
import * as path from 'path';
import type { BuilderController } from '../controller';
import { buildChatPrompt } from '../ai/prompts';
import { countTokensSafe } from '../ai/copilot';
import { guardPrompt } from '../ai/prompt';
import { privacyOptions } from '../security/privacyConfig';
import { StreamRestorer, termResolver } from '../security/vault';
import { plainText } from '../shared/plainText';
import { tokenize } from '../skills/skillsLibrary';

function referencedFile(request: vscode.ChatRequest): vscode.Uri | undefined {
    for (const r of request.references) {
        if (r.value instanceof vscode.Uri) { return r.value; }
        if (r.value instanceof vscode.Location) { return r.value.uri; }
    }
    const ed = vscode.window.activeTextEditor;
    return ed && ed.document.uri.scheme === 'file' ? ed.document.uri : undefined;
}

export function registerParticipant(context: vscode.ExtensionContext, controller: BuilderController): vscode.Disposable {
    const handler: vscode.ChatRequestHandler = async (request, _ctx, stream, token) => {
        const lib = controller.skills;
        if (!lib) {
            stream.markdown('The integration skills are not loaded. Run **Logic App Builder: Select Skills Folder…** and pick the folder that contains `logicapps-catalog/`.');
            stream.button({ command: 'logicAppBuilder.selectSkillsFolder', title: 'Select Skills Folder…' });
            return {};
        }

        if (request.command === 'build') {
            const uri = referencedFile(request);
            controller.revealPanel();
            if (uri) {
                try {
                    await controller.addDocumentFromFile(uri.fsPath, 'lld');
                    stream.markdown(`Opened the **Logic App Builder** with \`${path.basename(uri.fsPath)}\` as the LLD (personal data redacted before Copilot reads it).\n\nNext: **Analyze LLD** to get the outline, then accept or refine each trigger and action as it is recommended.`);
                } catch (e) {
                    stream.markdown(`Opened the builder, but \`${path.basename(uri.fsPath)}\` could not be added: ${(e as Error).message}`);
                }
            } else {
                stream.markdown('Opened the **Logic App Builder**. Add your LLD there (Markdown, Word .docx or text), or attach it here with `#file` and run `/build` again.');
            }
            return {};
        }

        if (request.command === 'next') {
            const d = controller.current.data;
            if (d.phase !== 'build') {
                stream.markdown('No workflow is being built yet. Use `/build` to open the builder, analyze the LLD and press **Start building**.');
                return {};
            }
            if (controller.autoRunning) {
                stream.markdown('A **full auto build** is running in the Logic App Builder — it takes every step itself. Press **Stop** in the panel to take over.');
                controller.revealPanel();
                return {};
            }
            stream.progress('Asking Copilot for the next step from the skills catalog…');
            controller.revealPanel();
            try {
                const recs = await controller.recommend(request.prompt.trim() || undefined);
                const pending = controller.current.data.pending;
                if (pending?.done) { stream.markdown(`Copilot thinks **${d.settings.workflowName}** is complete${pending.doneReason ? `: ${pending.doneReason}` : '.'} Review and save it in the builder.`); return {}; }
                const r = recs?.[0];
                if (!r) { stream.markdown(`No recommendation: ${controller.view().lastError ?? 'unknown error'}`); return {}; }
                stream.markdown(`**${r.kind === 'trigger' ? 'Trigger' : 'Action'} \`${r.name}\`** → ${r.containerLabel}\n\n${r.rationale}\n\nCatalog: \`${r.catalogId ?? 'none'}\` (${r.tier ?? 'UNVERIFIED'})${r.warnings.length ? `\n\n⚠️ ${r.warnings.join('  \n⚠️ ')}` : ''}\n\n\`\`\`json\n${JSON.stringify({ [r.name]: r.definition }, null, 2)}\n\`\`\`\n\nAccept, pick an alternative, refine or skip it in the **Logic App Builder** panel.`);
            } catch (e) {
                stream.markdown(`Could not get a recommendation: ${(e as Error).message}`);
            }
            return {};
        }

        if (request.command === 'catalog') {
            const q = request.prompt.trim();
            if (!q) { stream.markdown('Usage: `/catalog service bus peek lock`'); return {}; }
            const { hits, top } = controller.trackSkills('chat', `@logicapp /catalog ${controller.current.protect(q, privacyOptions())}`.slice(0, 80), () => {
                const h = lib.search(q, { limit: 8 });
                return { hits: h, top: h.length ? lib.getEntry(h[0].entry.id, 'catalog → chat') : undefined };
            });
            if (!hits.length) {
                controller.recordGap(q);
                stream.markdown(`Nothing in the catalog matches **${q}**. That is a GAP — the skills say: do not invent a shape (GRD-01). The miss is recorded for the shared learning loop; when several users accept the same uncatalogued shape, the learning agent proposes a catalog entry (documentedUnverified, LRN-02) and publishes it only after the evals pass.`);
                return {};
            }
            stream.markdown(hits.map(h => `- \`${h.entry.id}\` — ${h.entry.title} _(${h.entry.kind}, ${h.entry.verification?.tier ?? 'unknown'})_`).join('\n'));
            if (top?.codeView !== undefined) {
                stream.markdown(`\n\n**${top.id}** — ${top.summary ?? ''}\n\n\`\`\`json\n${JSON.stringify(top.codeView, null, 2)}\n\`\`\``);
                if (top.standards?.length) { stream.markdown(`\n**Standards**\n${top.standards.map(s => `- ${s}`).join('\n')}`); }
            }
            return {};
        }

        if (request.command === 'skill') {
            const name = request.prompt.trim();
            stream.markdown(controller.trackSkills('chat', `@logicapp /skill ${name}`.slice(0, 80), () =>
                name ? lib.skillMarkdown(name) : lib.listSkills().map(s => `- \`${s.name}\` — ${s.title} _(${s.phase}, ${s.status})_`).join('\n')));
            return {};
        }

        // Grounded Q&A.
        const q = request.prompt.trim();
        if (!q) { stream.markdown('Ask about a trigger, action, setting or project rule — or use `/build` to build a workflow from an LLD step by step.'); return {}; }
        const d = controller.current.data;
        // What reaches the model: the question and the workflow with personal data, credentials and
        // client-confidential values replaced (the catalog is searched locally with the real question).
        const privacy = privacyOptions();
        const safeQ = controller.current.protect(q, privacy);
        await controller.guidelines.ensureReady(8_000);
        const { hits, skills, prompt } = controller.trackSkills('chat', `@logicapp: ${safeQ}`.slice(0, 80), () => {
            const h = lib.search(q, { limit: 6 });
            const qTokens = new Set(tokenize(q));
            const sk = lib.skillsForEntries(h.map(x => x.entry.id), 3);
            for (const s of lib.listSkills()) {
                if (sk.length >= 4) { break; }
                if (!sk.includes(s.name) && tokenize(`${s.name} ${s.title}`).some(t => qTokens.has(t))) { sk.push(s.name); }
            }
            return {
                hits: h,
                skills: sk,
                prompt: guardPrompt(buildChatPrompt({
                    lib,
                    question: safeQ,
                    entryIds: h.map(x => x.entry.id),
                    skills: sk,
                    workflowJson: d.phase === 'build' ? controller.protectedWorkflow().json.slice(0, 30000) : undefined,
                    guidelines: controller.chatGuidelines(q),
                }), privacy, controller.current.vault.knownValues()).prompt as string,
            };
        });
        if (hits.length) { stream.progress(`Grounding on ${hits.slice(0, 3).map(h => h.entry.id).join(', ')}…`); }
        const call = controller.tokens.begin('chat', `@logicapp: ${safeQ}`.slice(0, 80), { provider: request.model.vendor || 'copilot', modelId: request.model.id }, prompt);
        const restorer = new StreamRestorer(termResolver(privacy.sensitiveTerms ?? []));
        const counting = countTokensSafe(request.model, prompt, token);
        let answer = '';
        try {
            const response = await request.model.sendRequest([vscode.LanguageModelChatMessage.User(prompt)], {}, token);
            for await (const chunk of response.text) { answer += chunk; const out = plainText(restorer.push(chunk)); if (out) { stream.markdown(out); } }
            const tail = plainText(restorer.flush());
            if (tail) { stream.markdown(tail); }
            const [input, output] = await Promise.all([counting, countTokensSafe(request.model, answer, token)]);
            controller.tokens.end(call, { fromCache: false, answerChars: answer.length, ...(input !== undefined ? { usage: { inputTokens: input, outputTokens: output, source: 'tokenizer' as const } } : {}) });
            if (hits.length) {
                stream.markdown(`\n\n---\n_Sources: ${hits.slice(0, 5).map(h => `\`${h.entry.id}\``).join(', ')}${skills.length ? `; skills ${skills.map(s => `\`${s}\``).join(', ')}` : ''}_`);
            }
        } catch (e) {
            controller.tokens.fail(call, token.isCancellationRequested ? 'cancelled' : 'error', (e as Error).message);
            stream.markdown(`Copilot request failed: ${(e as Error).message}`);
        }
        return {};
    };

    const participant = vscode.chat.createChatParticipant('logicAppBuilder.agent', handler);
    participant.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', 'icon.png');
    participant.followupProvider = {
        provideFollowups(_result, _ctx, _token) {
            const d = controller.current.data;
            if (d.phase === 'build') { return [{ prompt: '', command: 'next', label: 'Recommend the next step' }]; }
            return [{ prompt: '', command: 'build', label: 'Build a workflow from the current LLD' }];
        },
    };
    return participant;
}
