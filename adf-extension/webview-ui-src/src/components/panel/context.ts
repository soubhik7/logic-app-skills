/** What the field editors know about the pipeline: names to offer, and what an expression can use here. */
import { useMemo } from 'react';
import type { SessionView } from '@shared/types';
import { useT } from '../../i18n';
import { activitiesBefore, eachNode, insideLoop, resourcesOf } from '../../resources';
import { findNode } from '../NodeEditor';
import type { PanelCtx } from './fields';
import { getAt, isObj, type Obj } from './model';

/** The AI is working on the pipeline: it can be read, not changed. */
export const isReadOnly = (s: SessionView): boolean => !!s.busy || !!s.autoRun?.running;

/** `name`: the activity or trigger that is being edited; none for the pipeline itself. */
export function usePanelCtx(s: SessionView, name?: string): PanelCtx {
    const t = useT();
    const def = s.workflowJson.definition as Obj;
    const readOnly = isReadOnly(s);
    return useMemo(() => {
        const keys = (v: unknown) => (isObj(v) ? Object.keys(v) : []);
        const uses = resourcesOf(def);
        const names = (list: Array<{ name: string }>) => list.map(x => x.name);
        const trigger = name && isObj(def.triggers) && isObj(def.triggers[name]) ? def.triggers[name] as Obj : undefined;
        const types = new Map<string, Obj>();
        eachNode(def, (n, a) => types.set(n, a));
        const variables = keys(def.variables);
        return {
            t, readOnly, variables,
            refs: {
                DatasetReference: names(uses.datasets), LinkedServiceReference: names(uses.linkedServices), DataFlowReference: names(uses.dataflows),
                PipelineReference: [...new Set([...names(uses.pipelines), ...s.projectWorkflows.filter(w => !w.current).map(w => w.name)])],
            },
            scope: {
                parameters: keys(def.parameters), globals: [...new Set([...names(uses.globals), ...(s.analysis?.appSettings ?? [])])], variables,
                activities: name && !trigger && findNode(def, name) ? activitiesBefore(def, name).map(n => ({ name: n, type: String(types.get(n)?.type ?? ''), firstRowOnly: getAt(types.get(n), ['typeProperties', 'firstRowOnly']) !== false })) : [],
                loop: !!name && insideLoop(def, name),
                triggerType: trigger ? String(trigger.type ?? '') : undefined,
            },
        };
    }, [t, def, name, readOnly, s.projectWorkflows, s.analysis?.appSettings]);
}
