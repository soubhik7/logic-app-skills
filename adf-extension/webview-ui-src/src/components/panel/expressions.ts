/**
 * What the pipeline expression builder offers: the functions and system variables of Data Factory's
 * expression language, the outputs an activity gives, and how a chosen one goes into the text. Plain data
 * and helpers (unit tested).
 */

/** What an expression can use where it is written. */
export interface ExprScope {
    parameters: string[];
    globals: string[];
    variables: string[];
    /** Activities that ran before this one. */
    activities: Array<{ name: string; type: string; firstRowOnly?: boolean }>;
    /** Inside a ForEach: @item() has a value. */
    loop: boolean;
    /** Set on a trigger: its own system variables apply. */
    triggerType?: string;
}

export type ExprTab = 'activities' | 'parameters' | 'system' | 'functions' | 'variables' | 'loop';
export interface ExprItem { label: string; expr: string; group?: string; /** The cursor goes between the brackets. */ call?: boolean }

const FUNCTIONS: Record<string, string> = {
    string: 'concat endsWith guid indexOf lastIndexOf replace split startsWith substring toLower toUpper trim',
    collection: 'contains empty first intersection join last length skip take union',
    logical: 'and equals greater greaterOrEquals if less lessOrEquals not or',
    conversion: 'array base64 base64ToBinary base64ToString binary bool coalesce createArray dataUri dataUriToBinary dataUriToString decodeBase64 decodeDataUri decodeUriComponent encodeUriComponent float int json string uriComponent uriComponentToBinary uriComponentToString xml xpath',
    math: 'add div max min mod mul rand range sub',
    date: 'addDays addHours addMinutes addSeconds addToTime convertFromUtc convertTimeZone convertToUtc dayOfMonth dayOfWeek dayOfYear formatDateTime getFutureTime getPastTime startOfDay startOfHour startOfMonth subtractFromTime ticks utcNow',
};
const PIPELINE_VARS = ['DataFactory', 'Pipeline', 'RunId', 'TriggerType', 'TriggerId', 'TriggerName', 'TriggerTime', 'GroupId', 'TriggeredByPipelineName', 'TriggeredByPipelineRunId'];
const TRIGGER_VARS: Record<string, string[]> = {
    scheduletrigger: ['trigger().scheduledTime', 'trigger().startTime'],
    tumblingwindowtrigger: ['trigger().outputs.windowStartTime', 'trigger().outputs.windowEndTime', 'trigger().scheduledTime', 'trigger().startTime'],
    blobeventstrigger: ['triggerBody().fileName', 'triggerBody().folderPath', 'trigger().startTime'],
    customeventstrigger: ['triggerBody().event.eventType', 'triggerBody().event.subject', 'triggerBody().event.data', 'trigger().startTime'],
};
/** Outputs worth a line of their own, next to the whole output. */
const OUTPUTS: Record<string, string[]> = {
    copy: ['rowsCopied', 'rowsRead', 'dataWritten', 'copyDuration'], getmetadata: ['childItems', 'exists', 'lastModified', 'size', 'itemName'],
    filter: ['Value', 'FilteredItemsCount'], executepipeline: ['pipelineRunId', 'pipelineReturnValue'], webactivity: [], script: ['resultSets', 'resultSetCount'],
};

const quote = (name: string) => `'${name.replace(/'/g, '\'\'')}'`;

export function exprItems(tab: ExprTab, scope: ExprScope): ExprItem[] {
    switch (tab) {
        case 'activities': return scope.activities.flatMap(a => {
            const out = `activity(${quote(a.name)}).output`;
            const more = a.type.toLowerCase() === 'lookup' ? (a.firstRowOnly === false ? ['value', 'count'] : ['firstRow']) : OUTPUTS[a.type.toLowerCase()] ?? [];
            return [{ label: a.name, expr: out, group: a.name }, ...more.map(m => ({ label: `${a.name} ${m}`, expr: `${out}.${m}`, group: a.name }))];
        });
        case 'parameters': return [
            ...scope.parameters.map(n => ({ label: n, expr: `pipeline().parameters.${n}`, group: 'parameters' })),
            ...scope.globals.map(n => ({ label: n, expr: `pipeline().globalParameters.${n}`, group: 'globals' })),
        ];
        case 'system': return scope.triggerType
            ? (TRIGGER_VARS[scope.triggerType.toLowerCase()] ?? []).map(expr => ({ label: expr, expr }))
            : PIPELINE_VARS.map(n => ({ label: n, expr: `pipeline().${n}` }));
        case 'functions': return Object.entries(FUNCTIONS).flatMap(([group, names]) => names.split(' ').map(n => ({ label: n, expr: `${n}()`, group, call: n !== 'guid' && n !== 'utcNow' })));
        case 'variables': return scope.variables.map(n => ({ label: n, expr: `variables(${quote(n)})` }));
        case 'loop': return scope.loop ? [{ label: 'item()', expr: 'item()' }] : [];
    }
}

/** The tabs that have something to offer here, in ADF Studio's order. */
export function exprTabs(scope: ExprScope): ExprTab[] {
    const all: ExprTab[] = ['activities', 'parameters', 'system', 'functions', 'variables', 'loop'];
    return all.filter(x => (x === 'loop' ? scope.loop : scope.triggerType ? x === 'system' || x === 'functions' : true));
}

/**
 * The text with an expression put in at the selection: "@…" when the field is empty, as it is inside an
 * expression, and "@{…}" in the middle of ordinary text. `at` is where the cursor goes.
 */
export function insertExpr(text: string, start: number, end: number, item: ExprItem): { text: string; at: number } {
    const before = text.slice(0, start);
    const after = text.slice(end);
    const open = before.lastIndexOf('@{');
    const inside = /^\s*@(?![@{])/.test(before) || (open >= 0 && before.slice(open).split('{').length > before.slice(open).split('}').length);
    const put = !before.trim() && !after.trim() ? `@${item.expr}` : inside ? item.expr : `@{${item.expr}}`;
    const cursor = item.call ? put.indexOf('()') + 1 : put.length;
    return { text: before + put + after, at: before.length + cursor };
}
