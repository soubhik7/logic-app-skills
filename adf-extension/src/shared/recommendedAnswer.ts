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
    const said = c?.how ? ` The documents say: ${sentence(c.how)}` : '';
    const kinds: Array<[RegExp, string]> = [
        [/\bnotebooks?\b|\bdatabricks\b/i, `${name} runs as a notebook activity on its linked service. The pipeline passes the parameters the documents name and reads only the exit value.`],
        [/\bdata\s?flows?\b/i, `${name} runs as a Data flow activity that already exists in the factory. The pipeline passes its parameters and does not change it.`],
        [/\bstored\s+proc(?:edure)?s?\b|\bsprocs?\b|^(?:usp|sp)_/i, `${name} is a stored procedure, called with a Stored procedure activity on the database's linked service. The pipeline passes the parameters the documents name; a database error fails the activity.`],
        [/\bfunctions?(?:\s+app)?\b/i, `${name} is called with an Azure Function activity through its linked service; the function key is in Key Vault. Any answer other than a success fails the activity.`],
        [/\bpipelines?\b/i, `${name} is called with an Execute Pipeline activity that waits for it to finish. When it fails, the calling pipeline fails too.`],
        [/\b(?:apis?|apim|rest|https?|endpoint|web\s?service)\b/i, `Web activity${/\bapim\b|api management/i.test(`${name} ${about}`) ? ' through APIM' : ''}; the address comes from a global parameter and the key from Key Vault.`],
    ];
    const kind = (kinds.find(([re]) => re.test(name)) ?? kinds.find(([re]) => re.test(about)))?.[1];
    if (!kind) { return `Use ${name} only as the documents describe it.${said} A value they do not give stays open as a TODO.`; }
    const reads = /\b(?:token|looks?\s+up|enrich\w*|get|gets|read|reads|fetch\w*)\b/i.test(`${name} ${about}`);
    return kind.startsWith('Web activity') ? `${kind}${said} Any 2xx is a success${reads ? ' and the pipeline uses the response as the documents describe' : ' and the response body is not used'}; 4xx, 5xx and a timeout fail the activity and go to the failure path.` : `${kind}${said}`;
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
        case 'gap': return 'Build it with a generic activity and flag it for review.';
        case 'template': {
            const verb = /\bneeds method,/.test(q.question) ? /"\s*(get|post|put|patch|delete)\b/i.exec(q.question)?.[1] : undefined;
            return verb ? verb.toUpperCase() : 'Use what the documents say; a value they do not give stays open as a TODO.';
        }
    }
    if (/what prevents duplicates/i.test(q.question)) {
        return 'Every run writes its own window or key range again: the data of that window is deleted or overwritten before it is loaded, or merged on the business key, so a rerun gives the same result. (To be confirmed with the owner of the target.)';
    }
    return suggestQuestionValue(q.question);
}

export const isOpen = (q: OpenQuestion): boolean => !q.answer && !q.sampleDocId && !q.sampleName;

/**
 * The answers "use all" saves (question id → answer). A BLOCKER is left out, because it is confirmed on its own,
 * and so is a text with a part to fill in ("PL_<Domain>_…").
 */
export function bulkAnswers(questions: OpenQuestion[], a?: Pick<Analysis, 'components'>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const q of questions) {
        const text = isOpen(q) && q.severity !== 'BLOCKER' ? recommendedAnswer(q, a) : undefined;
        if (text && !/<(?!TODO)[^<>]+>/i.test(text)) { out[q.id] = text; }
    }
    return out;
}
