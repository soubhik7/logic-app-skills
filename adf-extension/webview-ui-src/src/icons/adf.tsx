/**
 * Pictograms of the Data Factory activities, triggers and resources, drawn for this builder after the
 * shapes ADF Studio uses (two cylinders for Copy data, a globe for Web, an hourglass for Wait …), so a
 * pipeline reads the same here and there. 24 × 24, no external files.
 */
import type { ReactNode } from 'react';

const B = '#0078d4';   // Azure blue
const D = '#005ba1';   // its dark side
const L = '#50b0f0';   // its light side
const G = '#8a8886';   // neutral grey

const cylinder = (x: number, y: number, w: number, h: number, body = D, top = L) => {
    const r = w / 2;
    const e = w * 0.2;
    return (
        <g>
            <path d={`M${x} ${y + e} v${h - 2 * e} a${r} ${e} 0 0 0 ${w} 0 v${-(h - 2 * e)} z`} fill={body} />
            <ellipse cx={x + r} cy={y + e} rx={r} ry={e} fill={top} />
        </g>
    );
};
const square = (x: number, y: number, s = 5, fill = L) => <rect x={x} y={y} width={s} height={s} rx="0.6" fill={fill} />;
const line = (d: string, stroke = G, w = 1.5) => <path d={d} fill="none" stroke={stroke} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />;
const sheet = (fill = '#e8f3fb') => <><path d="M5 2.5h9.5L19 7v14.5H5z" fill={fill} stroke={B} strokeWidth="1.2" strokeLinejoin="round" /><path d="M14.5 2.5V7H19" fill="none" stroke={B} strokeWidth="1.2" strokeLinejoin="round" /></>;
const variable = (extra?: ReactNode) => (
    <>
        {line('M6.5 4.5c-3 4.4-3 10.6 0 15', B, 1.7)}{line('M17.5 4.5c3 4.4 3 10.6 0 15', B, 1.7)}
        {line('M9 8.5l6 7M15 8.5l-6 7', D, 1.9)}{extra}
    </>
);
const calendar = (extra?: ReactNode) => (
    <>
        <circle cx="12" cy="12" r="9.2" fill="#e8f3fb" stroke={B} strokeWidth="1.6" />{line('M12 6.5V12l3.8 2.3', D, 1.7)}{extra}
    </>
);
const notebook = (cover: string, dark: string) => (
    <>
        <rect x="5" y="2.8" width="14.5" height="18.4" rx="1.4" fill={cover} /><rect x="5" y="2.8" width="3.4" height="18.4" rx="1.2" fill={dark} />
        <rect x="10.6" y="6.4" width="6.4" height="4" rx="0.6" fill="#fff" fillOpacity="0.92" />
    </>
);

const ART: Record<string, ReactNode> = {
    copy: <>{cylinder(2, 2.2, 11, 12)}{cylinder(10.6, 8.6, 11.4, 13, B, '#9cd4f8')}</>,
    executedataflow: <><path d="M3 21c0-5 2.6-7.4 6-9.6C11.4 13.6 12 16 12 21z" fill={B} /><path d="M3 21h18l-6.6-5.2z" fill={D} /><path d="M16 2.8c3 3.4 4.4 5.4 4.4 7.6a4.4 4.4 0 0 1-8.8 0c0-2.2 1.4-4.2 4.4-7.6z" fill={L} /></>,
    lookup: <>{line('M2.8 7V2.8H7M17 2.8h4.2V7M21.2 17v4.2H17M7 21.2H2.8V17', G)}<circle cx="11" cy="11" r="4.4" fill="#e8f3fb" stroke={B} strokeWidth="1.8" />{line('M14.3 14.3l3.7 3.7', D, 2.2)}</>,
    getmetadata: <><circle cx="12" cy="12" r="9.2" fill={B} /><circle cx="12" cy="7.6" r="1.4" fill="#fff" /><rect x="10.8" y="10.4" width="2.4" height="7" rx="0.6" fill="#fff" /></>,
    delete: <><path d="M5.5 7h13l-1 14h-11z" fill={L} /><path d="M9.5 10l.4 8M14.5 10l-.4 8M12 10v8" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" /><rect x="3.8" y="4.4" width="16.4" height="2.4" rx="0.8" fill={D} /><rect x="9" y="2.4" width="6" height="2.4" rx="0.8" fill={D} /></>,
    webactivity: <><circle cx="12" cy="12" r="10" fill={B} /><path d="M12 2v20M2 12h20M4 6.6c4.6 2.4 11.4 2.4 16 0M4 17.4c4.6-2.4 11.4-2.4 16 0M12 2c-5.4 5.2-5.4 14.8 0 20M12 2c5.4 5.2 5.4 14.8 0 20" fill="none" stroke="#a9dcfb" strokeWidth="1" /></>,
    webhook: <>{line('M9.6 8.6L6.6 15M14 8.2l3.4 6.6M8.6 17.4h7', B, 1.8)}<circle cx="11.8" cy="6" r="3.2" fill={B} /><circle cx="5.8" cy="17.2" r="3.2" fill={D} /><circle cx="18.2" cy="17.2" r="3.2" fill={L} /></>,
    wait: <><path d="M6.4 4h11.2c0 4.4-3.4 5.6-3.4 8s3.4 3.6 3.4 8H6.4c0-4.4 3.4-5.6 3.4-8S6.4 8.4 6.4 4z" fill="#8fd0f7" /><path d="M8.2 7.6h7.6c-.9 1.7-2.6 2.6-3.2 4.2h-1.2c-.6-1.6-2.3-2.5-3.2-4.2zM12 13.4c1 2.4 3.6 3 4.2 6.6H7.8c.6-3.6 3.2-4.2 4.2-6.6z" fill="#f2c811" /><rect x="4.6" y="2" width="14.8" height="2.4" rx="0.6" fill="#6b6a69" /><rect x="4.6" y="19.6" width="14.8" height="2.4" rx="0.6" fill="#6b6a69" /></>,
    setvariable: variable(),
    appendvariable: variable(<><circle cx="18.6" cy="18.6" r="4.2" fill={B} stroke="#fff" strokeWidth="1" />{line('M18.6 16.6v4M16.6 18.6h4', '#fff', 1.3)}</>),
    fail: <><circle cx="12" cy="12" r="9.6" fill="#c50f1f" />{line('M8.4 8.4l7.2 7.2M15.6 8.4l-7.2 7.2', '#fff', 2)}</>,
    executepipeline: <><rect x="6" y="7.4" width="12" height="9.2" fill={L} /><rect x="6" y="7.4" width="12" height="3" fill="#9cd4f8" /><rect x="2" y="5.4" width="4.6" height="13.2" rx="1.6" fill={B} /><rect x="17.4" y="5.4" width="4.6" height="13.2" rx="1.6" fill={B} /><path d="M10.2 9.4v5.2l4.4-2.6z" fill="#fff" /></>,
    ifcondition: <>{line('M12 5.4H6v7.4M12 5.4h6v7.4', G, 1.7)}<path d="M12 1.8l3.6 3.6L12 9 8.4 5.4z" fill="#3b3a39" /><path d="M3 12.4h2v4.2h2v-4.2h2v6.2H3z" fill={B} /><path d="M15 12.4h2v4.2h2v-4.2h2v6.2h-6z" fill={B} />{line('M6 18.6v2.6M18 18.6v2.6', G, 1.7)}</>,
    switch: <>{line('M6 5v14h7M6 12h7M6 5h7', G, 1.7)}<path d="M6 1.6L9.2 4.8 6 8 2.8 4.8z" fill="#3b3a39" />{square(14.6, 2.2, 5.4)}{square(14.6, 9.3, 5.4, B)}{square(14.6, 16.4, 5.4)}</>,
    foreach: <>{square(3, 2.6)}{square(3, 9.5, 5, B)}{square(3, 16.4)}{line('M11 5h8.4v14H12', G, 1.8)}{line('M14.4 16.4L11.8 19l2.6 2.6', G, 1.8)}</>,
    until: <>{line('M19.4 9A8.4 8.4 0 1 0 20 14.4', B, 2)}<path d="M20.8 4.6V10h-5.4z" fill={B} />{square(9.4, 9.4, 5.2)}</>,
    filter: <><path d="M3 4h18l-7 8.4V20l-4 1.6v-9.2z" fill={B} /><path d="M3 4h18l-1.7 2H4.7z" fill={L} /></>,
    validation: <>{sheet()}{line('M8.4 13.6l2.6 2.6 4.8-5.4', '#107c10', 2)}</>,
    script: <>{sheet()}{line('M9.6 11l-2.2 2.4 2.2 2.4M14.4 11l2.2 2.4-2.2 2.4', D, 1.5)}</>,
    sqlserverstoredprocedure: <><rect x="2.6" y="3.4" width="18.8" height="17.2" rx="1.2" fill="#e8f3fb" stroke={B} strokeWidth="1.2" /><rect x="2.6" y="3.4" width="18.8" height="4.2" fill={B} />{line('M6 11h7M6 14h12M6 17h9', D, 1.5)}</>,
    azurefunctionactivity: <>{line('M6.6 6L1.8 12l4.8 6M17.4 6l4.8 6-4.8 6', L, 2.2)}<path d="M13.6 2.6L7.8 12.8h3.6l-1.8 8.6 7-11h-3.8l2.6-7.8z" fill="#f2a900" /></>,
    databricksnotebook: notebook('#ff5a3c', '#c8351b'),
    databrickssparkjar: <><path d="M12 2.6l9.4 5.2L12 13 2.6 7.8z" fill="#ff5a3c" />{line('M2.8 12l9.2 5 9.2-5M2.8 16.2l9.2 5 9.2-5', '#c8351b', 1.8)}</>,
    databrickssparkpython: <>{sheet('#fdeeea')}{line('M8.6 11.4l2.6 2.4-2.6 2.4M12.6 17h3', '#c8351b', 1.6)}</>,
    synapsenotebook: notebook(B, D),
    sparkjob: <><path d="M12 1.8l8.8 5.1v10.2L12 22.2l-8.8-5.1V6.9z" fill={B} /><path d="M12.8 5.8L8 12.8h3l-1 5.4 5.4-7.4h-3.2z" fill="#fff" /></>,
    scheduletrigger: calendar(),
    tumblingwindowtrigger: calendar(<path d="M15.4 15.4h7v7h-7z" fill={B} stroke="#fff" />),
    blobeventstrigger: <><rect x="2.8" y="3.4" width="18.4" height="17.2" rx="1.2" fill="#e8f3fb" stroke={B} strokeWidth="1.3" /><rect x="2.8" y="3.4" width="18.4" height="4.4" fill={B} /><path d="M13 9.2l-4 5.4h2.6l-1 4.4 4.6-6h-2.8z" fill="#f2a900" /></>,
    customeventstrigger: <><circle cx="12" cy="12" r="9.4" fill="#e8f3fb" stroke={B} strokeWidth="1.5" /><path d="M13.2 4.8L7.8 13h3.4l-1.2 6.2 6.2-8.6h-3.8z" fill="#f2a900" /></>,
};
ART.synapsesparkjob = ART.sparkjob;

const OTHER = <><circle cx="12" cy="12" r="4" fill="none" stroke={B} strokeWidth="2" />{line('M12 2.6v3M12 18.4v3M2.6 12h3M18.4 12h3M5.4 5.4l2.1 2.1M16.5 16.5l2.1 2.1M18.6 5.4l-2.1 2.1M7.5 16.5l-2.1 2.1', B, 2.2)}</>;

const svg = (body: ReactNode, size: number, cls: string) => <svg className={cls} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">{body}</svg>;

/** The pictogram of an activity or trigger type. */
export function ActivityIcon({ type, size = 24 }: { type: string; size?: number }) {
    return svg(ART[(type || '').toLowerCase()] ?? OTHER, size, 'adf-ico');
}

/** The outline icons of the Studio's own chrome: resources, the navigation rail, the dependency handles. */
const CHROME = {
    /** A pipeline: a pipe between two flanges. */
    pipeline: <><rect x="6.4" y="7.4" width="11.2" height="9.2" fill="none" stroke="currentColor" strokeWidth="1.5" /><rect x="2.4" y="5.4" width="4" height="13.2" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.5" /><rect x="17.6" y="5.4" width="4" height="13.2" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.5" />{line('M12 7.4v9.2', 'currentColor')}</>,
    dataset: <><rect x="3" y="4" width="18" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" />{line('M3 9h18M3 14.5h18M9 9v11M15 9v11', 'currentColor', 1.3)}</>,
    dataflow: <>{line('M8.6 6h4v12h2.8M12.6 12h2.8', 'currentColor')}<rect x="2.6" y="3" width="6" height="6" fill="none" stroke="currentColor" strokeWidth="1.5" /><circle cx="18.4" cy="12" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.5" /><circle cx="18.4" cy="18.6" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.5" /></>,
    factory: <><path d="M3 21V4.6h5.4V12L13 8.4V12l4.4-3.6V12l3.6-2.8V21z" fill={B} /><rect x="3" y="4.6" width="2.7" height="16.4" fill={D} /><ellipse cx="5.7" cy="4.6" rx="2.7" ry="1.1" fill="#b4d455" /><path d="M10.6 15h2v2.4h-2zM14 15h2v2.4h-2zM17.4 15h2v2.4h-2z" fill="#fff" /></>,
    skip: line('M4 16.5c1.4-6.6 8.6-9.4 14-4.6M18.8 6.4v6h-6', 'currentColor', 2.8),
    success: line('M4.4 12.6l5 5L19.8 7', 'currentColor', 3.4),
    failure: line('M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4', 'currentColor', 3.4),
    completion: line('M3.6 12h16M13 5.4l6.6 6.6-6.6 6.6', 'currentColor', 2.8),
    inactive: <><circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" strokeWidth="1.7" />{line('M3.4 3.4l17.2 17.2', 'currentColor', 1.7)}</>,
    trigger: <>{line('M13.4 2.6L5.4 13h5l-2.6 8.4L18.2 10h-5.4l3-7.4z', 'currentColor')}</>,
} satisfies Record<string, ReactNode>;
export type ChromeIconId = keyof typeof CHROME;
export function ChromeIcon({ id, size = 16 }: { id: ChromeIconId; size?: number }) { return svg(CHROME[id], size, 'adf-chrome-ico'); }
