/**
 * The recommended answer shown under an open question. The analysis writes one from the documents; a question
 * the tool asks itself, or one of an outline stored before that, gets one from the rules below. It is a proposal:
 * nothing uses it until the engineer accepts it. Pure; shared by the webview and the host.
 */
import type { Analysis, ComponentView, OpenQuestion } from './types';
import { suggestQuestionValue } from './fixAll';

const sentence = (s: string): string => `${s.trim().replace(/[.\s]+$/, '')}.`;

/** What a component most likely is, from its name first and from what the documents say about it second. */
function componentAnswer(name: string, c?: ComponentView): string {
    const about = `${c?.role ?? ''} ${c?.how ?? ''}`;
    const isMap = (s: string) => /\bliquid\b|\bxslt?\b/i.test(s);
    const isApi = (s: string) => /\b(?:apis?|apim|rest|https?|endpoint)\b/i.test(s);
    const said = c?.how ? ` The documents say: ${sentence(c.how)}` : '';
    if (isMap(name) || (!isApi(name) && isMap(about))) {
        return `${name} is in the Maps folder of the Logic App (source LogicApp). The workflow only refers to its name and passes its output on unchanged.`;
    }
    if (isApi(name) || isApi(about)) {
        const reads = /\b(?:token|look\s?up|enrich\w*|get|gets|read|reads|fetch\w*)\b/i.test(`${name} ${about}`);
        return `Plain HTTP action${/\bapim\b|api management/i.test(`${name} ${about}`) ? ' through APIM' : ''}; address and key come from app settings.${said} Any 2xx is a success${reads ? ' and the workflow uses the response as the documents describe' : ' and the response body is not used'}; 4xx, 5xx and a timeout are errors for the Catch.`;
    }
    return `Use ${name} only as the documents describe it.${said} A value they do not give stays open as a TODO.`;
}

/** The recommended answer of a question, or undefined when only the engineer can know it. */
export function recommendedAnswer(q: OpenQuestion, a?: Pick<Analysis, 'components'>): string | undefined {
    const given = q.proposedDefault?.trim();
    if (given && !/^<TODO/i.test(given)) { return given; }
    switch (q.kind) {
        case 'component': {
            const c = a?.components?.find(x => x.questionId === q.id);
            const name = q.component ?? c?.name;
            return name ? componentAnswer(name, c) : undefined;
        }
        // Whether a workflow is missing is a decision about the scope: no rule can make it.
        case 'workflow': return undefined;
        case 'change': return 'Keep it.';
        case 'gap': return 'Build it with a generic action and flag it for review.';
        case 'template': {
            const verb = /\bneeds method,/.test(q.question) ? /"\s*(get|post|put|patch|delete)\b/i.exec(q.question)?.[1] : undefined;
            return verb ? verb.toUpperCase() : 'Use what the documents say; a value they do not give stays open as a TODO.';
        }
    }
    if (/what prevents duplicates/i.test(q.question)) {
        return 'The target treats the business key as unique: a repeated call with the same key creates nothing new. The workflow sends the key with every call and needs no extra step. (To be confirmed with the owner of the target.)';
    }
    return suggestQuestionValue(q.question);
}

export const isOpen = (q: OpenQuestion): boolean => !q.answer && !q.sampleDocId && !q.sampleName;

/**
 * The answers "use all" saves (question id → answer). A BLOCKER is left out, because it is confirmed on its own,
 * and so is a text with a part to fill in ("wf-<domain>-…").
 */
export function bulkAnswers(questions: OpenQuestion[], a?: Pick<Analysis, 'components'>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const q of questions) {
        const text = isOpen(q) && q.severity !== 'BLOCKER' ? recommendedAnswer(q, a) : undefined;
        if (text && !/<(?!TODO)[^<>]+>/i.test(text)) { out[q.id] = text; }
    }
    return out;
}
