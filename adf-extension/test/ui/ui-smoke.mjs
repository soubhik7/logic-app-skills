/**
 * UI smoke test of the built webview (media/webview, mock host) in headless Chrome over the
 * DevTools protocol: clicks through every screen, step, tab and settings page, and fails on
 * console errors, uncaught exceptions, horizontal overflow, unnamed buttons or a click that does
 * not do what it should.  node test/ui/ui-smoke.mjs [--shots <dir>]
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, '..', '..', 'media', 'webview');
const shotsDir = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : undefined;
const CHROME = process.env.CHROME ?? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(p => fs.existsSync(p));
if (!CHROME) { console.log('SKIP: no Chrome found'); process.exit(0); }
if (!fs.existsSync(path.join(web, 'index.html'))) { console.error('Build the webview first (npm run build-webview)'); process.exit(2); }

// ── static server ──
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
    const p = path.join(web, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(web) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(p)] ?? 'application/octet-stream' }).end(fs.readFileSync(p));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/index.html`;

// ── Chrome + CDP ──
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-smoke-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
let port;
for (let i = 0; i < 200 && !port; i++) {
    try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await new Promise(r => setTimeout(r, 100)); }
}
if (process.env.UI_DEBUG) { console.log('devtools port', port); }
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0;
const pending = new Map();
const problems = [];
let scenario = '';
ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.j(new Error(m.error.message)) : p.r(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') { problems.push(`[${scenario}] exception: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`); }
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning' || m.params.type === 'assert')) {
        problems.push(`[${scenario}] console.${m.params.type}: ${m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300)}`);
    }
    // Chrome asks every page for /favicon.ico; a VS Code webview never does.
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon\.ico$/.test(m.params.entry.url ?? '')) { problems.push(`[${scenario}] log: ${m.params.entry.text} ${m.params.entry.url ?? ''}`); }
};
const cdp = (method, params = {}) => new Promise((r, j) => { const id = ++seq; pending.set(id, { r, j }); ws.send(JSON.stringify({ id, method, params })); });
await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Page.enable');
// As if the window had focus: focus / blur events fire (the node panel saves a field when it is left)
// and timers run unthrottled (the host's state push comes a moment after its answer).
await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function js(expr) {
    const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) { throw new Error(`${expr.slice(0, 80)}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`); }
    return r.result.value;
}
async function size(width, height = 900) { await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(120); }
async function open(hash, query = '') {
    if (process.env.UI_DEBUG) { console.log('open', hash, query); }
    // A unique query forces a reload (a hash-only change keeps the old mock state).
    navs++;
    await cdp('Page.navigate', { url: `${base}${query}${query ? '&' : '?'}n=${navs}${hash}` });
    for (let i = 0; i < 100; i++) { if (await js(`!!document.querySelector('.app')`).catch(() => false)) { break; } await sleep(50); }
    await sleep(250);
}
let checks = 0;
let navs = 0;
function expect(cond, what) { if (process.env.UI_DEBUG) { console.log('check', scenario, what, !!cond); } checks++; if (!cond) { problems.push(`[${scenario}] FAILED: ${what}`); } }
/** Clicks the first element matching `sel` whose text includes `text` (or any if text is empty). */
async function click(sel, text = '') {
    const ok = await js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find(x => !${JSON.stringify(text)} || x.textContent.includes(${JSON.stringify(text)})); if (!e || e.disabled) return false; e.click(); return true; })()`);
    await sleep(150);
    return ok;
}
/** Text over other text, text sticking out of its box, text sliced without an ellipsis: see text-layout.js. */
const TEXT_LAYOUT = fs.readFileSync(path.join(here, 'text-layout.js'), 'utf8');
/** Waits for the entrance and resize animations to finish (endless ones, like a spinner, are not waited for). */
async function settle() {
    await js(`Promise.race([Promise.all(document.getAnimations().filter(a => a.playState === 'running' && a.effect?.getTiming?.().iterations !== Infinity).map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, 1500))]).then(() => true)`);
}
/** From a wide monitor down to a narrow side-by-side editor. */
const WIDTHS = (process.env.UI_WIDTHS ?? '1920,1280,1024,800,640,480,360').split(',').map(Number);
async function layoutChecks() {
    for (const w of WIDTHS) {
        await size(w);
        await settle();
        const tl = await js(TEXT_LAYOUT);
        expect(tl.over.length === 0, `no text over other text at ${w}px: ${tl.over.join(' | ')}`);
        expect(tl.escapes.length === 0, `no text sticking out of its box at ${w}px: ${tl.escapes.join(' | ')}`);
        expect(tl.cut.length === 0, `no text cut off without an ellipsis at ${w}px: ${tl.cut.join(' | ')}`);
        const overflow = await js(`Math.max(document.documentElement.scrollWidth - window.innerWidth, ...[...document.querySelectorAll('.header > *, .stepper, .main > *')].map(e => Math.round(-e.getBoundingClientRect().left)), 0)`);
        const who = overflow > 1 ? await js(`[...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > window.innerWidth + 1 && !(e.parentElement && e.parentElement.getBoundingClientRect().right > window.innerWidth + 1); }).slice(0, 4).map(e => e.tagName.toLowerCase() + '.' + [...e.classList].join('.') + ' w=' + Math.round(e.getBoundingClientRect().width)).join(', ')`) : '';
        expect(overflow <= 1, `no horizontal overflow at ${w}px (overflow ${overflow}px${who ? `: ${who}` : ''})`);
        // Inside a scrolling pane (not the canvas, which may scroll) a long line must wrap or truncate, not scroll sideways.
        const sideways = await js(`[...document.querySelectorAll('.col-body:not(.canvas), .settings-body, .drawer-body, .np-body')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => {
            const edge = e.getBoundingClientRect().left + e.clientWidth + 1;
            const clipped = x => { for (let p = x.parentElement; p && p !== e; p = p.parentElement) { if (getComputedStyle(p).overflowX !== 'visible') { return true; } } return false; };
            const who = [...e.querySelectorAll('*')].filter(x => x.getBoundingClientRect().right > edge && !clipped(x) && !(x.parentElement && x.parentElement !== e && x.parentElement.getBoundingClientRect().right > edge)).slice(0, 3).map(x => x.tagName.toLowerCase() + '.' + [...x.classList].join('.') + ' "' + x.textContent.trim().slice(0, 30) + '"');
            return e.className + ' +' + (e.scrollWidth - e.clientWidth) + 'px (' + who.join(', ') + ')';
        })`);
        expect(sideways.length === 0, `no sideways scrolling inside a pane at ${w}px: ${sideways.join(', ')}`);
    }
    await size(1280);
    const unnamed = await js(`[...document.querySelectorAll('button')].filter(b => !(b.textContent.trim() || b.title || b.getAttribute('aria-label'))).map(b => b.outerHTML.slice(0, 120))`);
    expect(unnamed.length === 0, `every button has an accessible name: ${unnamed.join(' | ')}`);
}
async function shot(name) {
    if (!shotsDir) { return; }
    fs.mkdirSync(shotsDir, { recursive: true });
    const r = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shotsDir, `${name}.png`), Buffer.from(r.data, 'base64'));
}
const text = () => js(`document.body.innerText`);
/** Sets a React-controlled input / textarea value. */
async function type(sel, value) {
    const ok = await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await sleep(100);
    return ok;
}
/** Types into a node-panel field and leaves it (the panel saves a field when it is left). */
async function typeAndLeave(sel, value) {
    const ok = await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.focus(); const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await sleep(60);
    await js(`document.activeElement && document.activeElement.blur()`);
    await sleep(250);
    return ok;
}
/** Picks an option of a React-controlled select. */
async function choose(sel, value) {
    const ok = await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e || e.disabled) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('change', { bubbles: true })); return e.value === ${JSON.stringify(value)}; })()`);
    await sleep(250);
    return ok;
}
const key = async (k, code = k, vk = 0) => { await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); await sleep(150); };
const panelText = () => js(`document.querySelector('.np')?.innerText ?? ''`);
const labels = () => js(`[...document.querySelectorAll('.np-body .p-label')].map(l => l.textContent.replace('*', '').trim())`);
async function panelTab(name) { const ok = await click('.np-tab', name); await sleep(100); return ok; }

try {
    // 1 Setup → back to the workflow through the stepper
    scenario = 'setup';
    await open('#setup', '?theme=dark');
    expect((await text()).includes('Back to the pipeline'), 'resume banner on Documents');
    await layoutChecks();
    expect(await click('.stepper .step', 'Build step by step'), 'stepper "Build step by step" is clickable');
    expect(await js(`!!document.querySelector('.canvas')`), 'stepper returns to the build view');
    expect(await click('.stepper .step', 'Documents'), 'stepper "Documents" is clickable');
    expect(await js(`!document.querySelector('.canvas')`), 'Documents view shown');
    expect(await js(`[...document.querySelectorAll('.stepper .step')].find(b => b.textContent.includes('LLD outline'))?.disabled === true`), '"LLD outline" disabled when there is no outline');
    await open('#build', '?theme=dark');
    expect(await click('.stepper .step', 'LLD outline'), 'stepper "LLD outline" is clickable');
    expect((await text()).includes('Open questions'), 'outline view shown');
    expect(await click('.stepper .step', 'Build step by step'), 'stepper back to the build');
    expect(await js(`!!document.querySelector('.canvas')`), 'build view shown again');

    // 2 Outline: resume banner + start over label
    scenario = 'outline';
    await open('#outline', '?theme=light');
    expect((await text()).includes('Start over'), 'outline offers "Start over" (not a silent restart)');
    await layoutChecks();
    expect(await click('.resume-build button'), 'banner button works');
    expect(await js(`!!document.querySelector('.canvas')`), 'banner returns to the build view');

    // 3 Build: side tabs, node selection, alternatives
    scenario = 'build';
    await open('#build', '?theme=dark');
    await layoutChecks();
    for (const tab of ['Outline', 'pipeline.json', 'Checks', 'Decisions', 'Skills', 'Tokens']) {
        expect(await click('.tabs .tab', tab), `side tab ${tab} clickable`);
        expect(await js(`document.querySelector('.tabs .tab.on')?.textContent.includes(${JSON.stringify(tab)})`), `side tab ${tab} becomes active`);
    }
    expect(!(await js(`[...document.querySelectorAll('.tabs .tab')].some(t => t.textContent.includes('Inspector'))`)), 'no Inspector tab (the node panel replaces it)');
    await click('.tabs .tab', 'Checks');
    expect(await click('.node', 'Parse_Invoice_Message'), 'canvas node clickable');
    expect(await js(`!!document.querySelector('.np')`), 'selecting a node opens its panel');
    expect(await js(`document.querySelector('.np-title')?.value`) === 'Parse_Invoice_Message', 'the panel is titled with the step name');
    expect((await panelText()).includes('ParseJson'), 'the panel shows the step type');
    expect(await click('.np .p-icon-btn[aria-label="Close"]'), 'the panel closes');
    expect(await js(`!document.querySelector('.np') && !document.querySelector('[data-node="Parse_Invoice_Message"]').classList.contains('selected')`), 'closing it deselects the step');
    // The column comes back on the tab it was on.
    expect(await js(`document.querySelector('.tabs .tab.on')?.textContent.includes('Checks')`), 'side tab kept while the panel was open');
    // Stretchable columns: the divider moves with the pointer and with the arrow keys; double-click resets.
    const leftW = () => js(`Math.round(document.querySelector('.build > .col').getBoundingClientRect().width)`);
    const w0 = await leftW();
    expect(await js(`!!document.querySelector('.build > .col-split[role=separator]')`), 'a divider sits between the columns');
    await js(`(() => { const d = document.querySelector('.col-split'); d.focus(); d.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); })()`); await sleep(100);
    expect((await leftW()) > w0, `ArrowRight stretches the canvas column (${w0} → ${await leftW()})`);
    await js(`document.querySelector('.col-split').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`); await sleep(100);
    expect(Math.abs((await leftW()) - w0) <= 2, 'double-click puts the columns back');
    // Every section folds: one by its heading, all by the buttons above the column.
    expect(await click('.col-head .sections-toggle', 'Collapse all'), 'collapse all sections');
    expect(await js(`[...document.querySelectorAll('.col-body .coll-toggle')].every(b => b.getAttribute('aria-expanded') === 'false')`), 'every section is folded');
    expect(await click('.col-head .sections-toggle', 'Expand all'), 'expand all sections');
    expect(await js(`[...document.querySelectorAll('.col-body .coll-toggle')].every(b => b.getAttribute('aria-expanded') === 'true')`), 'every section is open again');
    const issueTarget = await js(`[...document.querySelectorAll('.issue.clickable')].length`);
    if (issueTarget) {
        expect(await click('.issue.clickable'), 'a check about a step is clickable');
        expect(await js(`!!document.querySelector('.np')`), 'a check opens its step in the panel');
        await key('Escape', 'Escape', 27);
        expect(await js(`!document.querySelector('.np')`), 'Escape closes the panel');
    }
    const alts = await js(`document.querySelectorAll('.alt-tabs [role=tab]').length`);
    expect(alts >= 2, 'recommendation alternatives shown');
    if (alts >= 2) { await js(`document.querySelectorAll('.alt-tabs [role=tab]')[1].click()`); await sleep(150); expect(await js(`document.querySelectorAll('.alt-tabs [role=tab]')[1].getAttribute('aria-selected') === 'true'`), 'alternative can be selected'); }
    await shot('build-1280');

    // 3b ADF Studio canvas: pipeline tab + toolbar, Activities pane, left-to-right cards with a header strip,
    //    coloured dependency links, scope drill-down with a breadcrumb
    scenario = 'adf-parallel';
    await open('#parallel', '?theme=dark');
    await layoutChecks();
    expect(await js(`document.querySelectorAll('.adf-node').length`) >= 2, 'activity cards on the ADF canvas');
    expect(await js(`[...document.querySelectorAll('.adf-node')].every(n => !!n.querySelector('.adf-head .adf-type') && !!n.querySelector('.adf-body'))`), 'every card has a header strip with its type and a body');
    expect(await js(`!!document.querySelector('.node.ghost')`), 'the recommended activity is drawn as a ghost card');
    expect(await js(`document.querySelectorAll('.adf-link').length`) >= 1, 'dependency links are drawn');
    expect(await js(`(() => { const x = [...document.querySelectorAll('.adf-node')].map(n => n.getBoundingClientRect().left); return new Set(x.map(v => Math.round(v))).size >= 2; })()`), 'cards are laid out in columns, left to right');
    await shot('adf-parallel-1280');

    // 3c Designer (every card type): scope rows open a scope, the breadcrumb leads back
    scenario = 'designer';
    await open('#designer', '?theme=light');
    await layoutChecks();
    expect((await text()).includes('Data Factory'), 'ADF top bar');
    expect(await js(`!!document.querySelector('.adf-pane') && document.querySelectorAll('.adf-group').length >= 5`), 'Activities pane with its groups');
    expect(await js(`document.querySelector('.adf-group-head')?.getAttribute('aria-expanded') === 'false'`), 'groups start collapsed');
    expect(await click('.adf-group-head', 'General'), 'a group opens');
    expect(await js(`[...document.querySelectorAll('.adf-group-head')].find(b => b.textContent.includes('General')).getAttribute('aria-expanded') === 'true'`), 'the opened group is expanded');
    expect(await js(`document.querySelectorAll('.adf-group .adf-item').length`) >= 1, 'activity items are listed');
    expect(await js(`!!document.querySelector('.adf-search input')`), 'the pane has a search box');
    expect(await js(`document.querySelectorAll('.adf-scope').length`) >= 1, 'scope activities list their inner scopes');
    await shot('designer-1280');
    expect(await js(`!!document.querySelector('.adf-crumb.here')`), 'breadcrumb shows where you are');
    await js(`document.querySelector('.adf-scope').click()`); await sleep(200);
    expect(await js(`document.querySelectorAll('.adf-crumb').length`) >= 2, 'opening a scope adds a breadcrumb step');
    expect(await click('.adf-crumb:not(.here)'), 'the breadcrumb leads back');
    expect(await js(`document.querySelectorAll('.adf-crumb').length`) === 1, 'back at the pipeline root');
    scenario = 'designer-dark'; await open('#designer', '?theme=dark'); await layoutChecks(); await shot('designer-dark-1280');
    scenario = 'designer-rtl'; await open('#designer', '?theme=dark&lang=ar'); await layoutChecks();


    // 3d Node panel on the ADF canvas: a card opens its panel, Escape closes it
    scenario = 'node-panel'; await open('#designer', '?theme=light');
    expect(await click('[data-node="Lookup_Order"]'), 'a card opens its panel');
    expect(await js(`!!document.querySelector('.np')`), 'the panel is open');
    expect(await js(`document.querySelector('.np-title')?.value`) === 'Lookup_Order', 'the panel is titled with the activity name');
    expect(await js(`document.querySelector('[data-node="Lookup_Order"]').classList.contains('selected')`), 'the card is selected');
    await key('Escape', 'Escape', 27);
    expect(await js(`!document.querySelector('.np')`), 'Escape closes the panel');
    scenario = 'node-panel-dark'; await open('#designer', '?theme=dark');
    await click('[data-node="Post_To_ERP"]');
    await layoutChecks(); await shot('panel-dark-1280');
    await open('#designer', '?theme=dark'); // the scenarios below read English text


    // 4 Skills tracker drawer: the header counts what the AI saw in this session, out of the library
    scenario = 'tracker';
    expect(/^\s*\d+\/\d+\s*$/.test(await js(`document.querySelector('.chip-btn').textContent`)) && /\d+ of \d+ skills and \d+ of \d+ catalog entries/.test(await js(`document.querySelector('.chip-btn').title`)), 'skills chip shows seen / total skills; the hover text has skills and entries');
    expect(await click('.chip-btn'), 'skills chip opens the tracker');
    expect(await js(`!!document.querySelector('.drawer')`), 'tracker drawer open');
    expect((await text()).includes('Seen by the AI in this session'), 'tracker shows what the AI saw this session');
    await layoutChecks();
    await shot('skills-seen-1280');
    expect(await click('.drawer .tab', 'Grades'), 'grades tab');
    const gt = await text();
    expect(gt.includes('adf-triggers') && /quality \d+/.test(gt) && gt.includes('no build evidence yet'), 'grades list every skill with quality and build evidence');
    expect(await js(`document.querySelectorAll('.drawer .pill.grade').length`) >= 5, 'grade badges shown');
    expect(await click('.drawer .act-head', 'design-migration'), 'a grade row expands');
    expect((await text()).includes('status proposed, not approved'), 'grade notes explain the quality');
    await layoutChecks();
    await js(`document.querySelector('.drawer .tab.on').scrollIntoView({ block: 'start' })`); await sleep(150);
    await shot('skills-grades-1280');
    await click('.drawer-head button[title="Close"]');
    await sleep(450); // the drawer slides out before it unmounts
    expect(await js(`!document.querySelector('.drawer')`), 'tracker drawer closes');

    // 4b Token tracker: drawer (header chip), context meter, section bar, forecast, tiles, calls
    scenario = 'tokens';
    expect(await click('.tok-chip'), 'token chip opens the token tracker');
    expect(await js(`!!document.querySelector('.drawer .tok-viz')`), 'token drawer open');
    const tt = await text();
    expect(tt.includes('Context window') && tt.includes('Where the tokens go'), 'context meter and section bar shown');
    expect(tt.includes('Forecast') && tt.includes('Next step') && tt.includes('Session + remaining'), 'forecast shown');
    expect(/\$0\.\d{3}/.test(tt), 'dollar figures shown');
    expect(await click('.drawer [data-coll="tok.forecast"] .coll-toggle'), 'the forecast folds');
    await sleep(500); // the body slides shut before it is hidden
    expect(await js(`document.querySelector('.drawer [data-coll="tok.forecast"] .coll-body').hidden && !!document.querySelector('.drawer [data-coll="tok.forecast"] .coll-toggle[aria-expanded=false]')`), 'a folded section hides its body');
    expect(await click('.drawer [data-coll="tok.forecast"] .coll-toggle'), 'the forecast opens again');
    expect(await js(`!document.querySelector('.drawer [data-coll="tok.forecast"] .coll-body').hidden`), 'an open section shows its body');
    expect(await js(`document.querySelectorAll('.tok-seg > span').length`) >= 5, 'section bar has its segments');
    expect(await js(`[...document.querySelectorAll('.tok-seg > span')].every(e => e.getAttribute('aria-label'))`), 'every segment has an accessible label');
    expect(await js(`getComputedStyle(document.querySelector('.tok-seg > span')).backgroundColor !== 'rgba(0, 0, 0, 0)'`), 'segments are colored');
    await js(`document.querySelector('.tok-seg > span').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`); await sleep(120);
    expect(await js(`!!document.querySelector('.tok-tip')`), 'segment hover shows a tooltip');
    expect(await click('.drawer .act-head', 'POST the invoice'), 'a call row expands');
    expect(await js(`document.querySelectorAll('.drawer .tok-row').length`) > 5, 'section rows (table view) listed');
    expect(await click('.drawer .tab', 'By activity'), 'by-activity tab');
    await layoutChecks();
    await shot('tokens-1280');
    expect((await text()).includes('This session') && (await text()).includes('started'), 'the session tiles say when the session started');
    expect(await click('.drawer .tab', 'Sessions'), 'sessions tab');
    const ts = await text();
    expect(ts.includes('All sessions') && ts.includes('wf-CRM-Customer-Sync') && ts.includes('current'), 'sessions history: all-session totals, earlier sessions, the current one');
    expect(await js(`document.querySelectorAll('.drawer .act').length`) >= 2, 'one row per session');
    await layoutChecks();
    await shot('tokens-sessions-1280');
    await click('.drawer-head button[title="Close"]');
    await sleep(450); // the drawer slides out before it unmounts
    expect(await js(`!document.querySelector('.drawer')`), 'token drawer closes');
    scenario = 'tokens-light'; await open('#tokens', '?theme=light'); await layoutChecks(); await shot('tokens-light-1280');
    expect(await js(`getComputedStyle(document.querySelector('.tok-viz')).getPropertyValue('--tok-1').trim()`) === '#257de0', 'light theme uses the light palette steps');
    scenario = 'tokens-dark'; await open('#tokens', '?theme=dark');
    expect(await js(`getComputedStyle(document.querySelector('.tok-viz')).getPropertyValue('--tok-1').trim()`) === '#338ced', 'dark theme uses the dark palette steps');

    // 4b+ An earlier session opens view only: what it built, read from its local snapshot.
    scenario = 'replay'; await open('#tokens');
    expect(await click('.drawer .tab', 'Sessions'), 'sessions tab (replay)');
    expect(await js(`document.querySelectorAll('.drawer .session-open').length`) === 1, 'only a session with a snapshot can be opened');
    expect(await js(`[...document.querySelectorAll('.drawer .pill')].some(p => p.textContent.trim() === 'finished' && /started another/.test(p.title))`), 'a session ended by New says finished, not new session');
    expect(await click('.drawer .session-open'), 'an earlier session opens');
    await sleep(500);
    expect(await js(`!document.querySelector('.drawer') && !!document.querySelector('.page.replay') && !document.querySelector('.stepper')`), 'the session view replaces the build; drawer and stepper go');
    expect(await js(`document.querySelector('.replay-title')?.textContent`) === 'wf-CRM-Customer-Sync', 'the session view names the session');
    expect(await js(`document.querySelectorAll('.replay-canvas [data-node]').length`) > 2, 'the flow is drawn');
    expect(await js(`document.querySelectorAll('.replay-canvas .edge-plus, .replay-canvas .node-del, .replay-canvas .slot-row, .replay-canvas .notes-layer').length`) === 0, 'the flow is view only: no insert, delete, slot or note');
    expect(await click('.replay-canvas [data-node]', 'Initialize_variables'), 'a step can be picked');
    expect(await js(`(document.querySelector('.replay-panel')?.textContent ?? '').includes('InitializeVariable')`), 'a picked step shows its JSON');
    await layoutChecks();
    await shot('replay-1280');
    expect(await click('.replay-tabs [role=tab]', 'Code'), 'code tab');
    await sleep(300);
    expect(await js(`(document.querySelector('.replay pre')?.textContent ?? '').includes('"definition"')`), 'the code tab shows workflow.json');
    expect(await click('.replay-tabs [role=tab]', 'Decisions'), 'decisions tab');
    await sleep(300);
    expect(await js(`[...document.querySelectorAll('.replay .log')].every(r => { const g = document.createRange(); g.selectNodeContents(r.querySelector('.log-act')); const a = g.getBoundingClientRect(), b = r.children[1].getBoundingClientRect(); return a.right <= b.left + 1; })`), 'decision labels never run into their text');
    expect(await click('.replay-wfs [role=tab]', 'wf-CRM-Customer-Retry'), 'the second workflow of the session');
    await sleep(300);
    expect((await text()).includes('Not saved to the project'), 'the second workflow says it was not saved');
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(400);
    expect(await js(`!document.querySelector('.page.replay') && !!document.querySelector('.stepper')`), 'Esc goes back to the current build');
    scenario = 'replay-rtl'; await open('#replay:s0', '?lang=ar&theme=dark-studio');
    await sleep(300);
    expect(await js(`!!document.querySelector('.page.replay') && document.documentElement.dir === 'rtl'`), 'the session view opens in Arabic, right to left');
    await layoutChecks();
    expect(await js(`!!document.querySelector('.page.replay')`), 'still on the session view after the layout checks');
    // Longer labels ("BEANTWORTET") must widen the label column, not run into the text.
    scenario = 'replay-de'; await open('#replay:s0', '?lang=de');
    await sleep(300);
    await js(`document.querySelectorAll('.replay-tabs [role=tab]')[3]?.click()`); await sleep(400);
    expect(await js(`document.querySelectorAll('.replay .log').length`) > 0, 'the decisions tab (German) lists the decisions');
    expect(await js(`[...document.querySelectorAll('.replay .log')].every(r => { const g = document.createRange(); g.selectNodeContents(r.querySelector('.log-act')); const a = g.getBoundingClientRect(), b = r.children[1].getBoundingClientRect(); return a.right <= b.left + 1; })`), 'long decision labels (German) never run into their text');
    scenario = 'replay-missing'; await open('#replay:nope');
    await sleep(300);
    expect(await js(`(document.querySelector('.page.replay')?.textContent ?? '').includes('not kept in this workspace')`), 'a session without a snapshot says why it cannot be opened');

    // 4c Named themes own their colours: simulate VS Code's own (opposite) colours and measure
    //    the contrast of input text, the model picker and JSON keys.
    const measure = sel => js(`(() => {
        const el = document.querySelector(${JSON.stringify(sel)});
        if (!el) return -1;
        const rgb = s => (s.match(/[0-9.]+/g) || []).slice(0, 3).map(Number);
        const lum = ([r, g, b]) => { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const clear = c => c === 'transparent' || c === 'rgba(0, 0, 0, 0)';
        let bgEl = el, bg = getComputedStyle(el).backgroundColor;
        while (bgEl.parentElement && clear(bg)) { bgEl = bgEl.parentElement; bg = getComputedStyle(bgEl).backgroundColor; }
        const a = lum(rgb(getComputedStyle(el).color)), b = lum(rgb(bg));
        return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 10) / 10;
    })()`);
    const vscodeVars = dark => js(`(() => { const r = document.documentElement.style;
        r.setProperty('--vscode-input-foreground', ${JSON.stringify(dark ? '#cccccc' : '#3b3b3b')});
        r.setProperty('--vscode-debugTokenExpression-name', ${JSON.stringify(dark ? '#9cdcfe' : '#264f78')});
        return true; })()`);
    for (const [theme, vsDark] of [['light', true], ['light-cool', true], ['light-warm', true], ['glass-light', true], ['dark', false], ['midnight', false], ['dark-warm', false], ['glass-dark', false]]) {
        scenario = `contrast-${theme}`;
        await open('#settings-guidelines', `?theme=${theme}`);
        await vscodeVars(vsDark);
        await js(`(() => { const i = document.querySelector('#gl-url'); i.value = 'https://example.org/standards'; return true; })()`);
        await sleep(60);
        const input = await measure('#gl-url');
        const picker = await measure('.ai-chip select');
        expect(input >= 4.5, `input text readable in ${theme} inside a ${vsDark ? 'dark' : 'light'} VS Code (contrast ${input})`);
        expect(picker >= 4.5, `model picker readable in ${theme} (contrast ${picker})`);
        await open('#build', `?theme=${theme}`);
        await vscodeVars(vsDark);
        const key = await measure('.j-key');
        if (key !== -1) { expect(key >= 3, `JSON keys readable in ${theme} (contrast ${key})`); }
    }
    if (shotsDir) { await open('#settings-guidelines', '?theme=light-warm'); await vscodeVars(true); await shot('settings-guidelines-light-warm'); }

    // 5 Thinking / done / saved + judges
    scenario = 'thinking'; await open('#thinking', '?theme=dark'); await layoutChecks();
    expect(await js(`!!document.querySelector('.tok-chip .live-dot')`), 'token chip is live while a call runs');
    scenario = 'done'; await open('#done', '?theme=dark'); await layoutChecks();
    expect((await text()).includes('Review & save'), 'done card offers save');
    scenario = 'saved'; await open('#saved', '?theme=dark'); await layoutChecks();
    const t5 = await text();
    expect(t5.includes('Judges') && t5.includes('Product judge') && t5.includes('LLM judge'), 'judges card after save');
    expect(t5.includes('Safe to retry'), 'failed criterion listed');
    await shot('saved-1280');

    // 5b Hand edits: a finding opens its step on the canvas with an inline editor; workflow.json editor; add from JSON
    scenario = 'hand-edits'; await open('#saved', '?theme=dark');
    await js(`document.querySelectorAll('.judge-passed').forEach(b => b.click())`); await sleep(100);
    expect(await click('.finding button.judge-c', 'Parse_Invoice_Message'), 'a finding is clickable');
    await sleep(300);
    expect(await js(`!!document.querySelector('.finding.open .finding-body')`), 'the finding expands');
    expect(await js(`document.querySelector('[data-node="Parse_Invoice_Message"]')?.classList.contains('selected')`), 'its step is selected on the canvas');
    expect(await js(`document.querySelector('[data-node="Parse_Invoice_Message"]')?.classList.contains('flash')`), 'and highlighted');
    expect(await js(`(document.querySelector('.finding .node-editor textarea')?.value ?? '').includes('"type"')`), 'the inline editor holds the step JSON');
    expect(await js(`document.querySelector('.finding .node-editor button.primary')?.disabled === true`), 'save is off until something changes');
    await type('.finding .node-editor textarea', '{ "type": ');
    expect(await js(`!!document.querySelector('.finding .json-status.bad')`), 'invalid JSON is flagged');
    expect(await js(`document.querySelector('.finding .node-editor button.primary')?.disabled === true`), 'invalid JSON cannot be saved');
    await type('.finding .node-editor textarea', '{ "type": "ParseJson", "inputs": { "content": "@triggerBody()", "schema": {} } }');
    expect(await click('.finding .node-editor button.primary'), 'save to canvas');
    await sleep(200);
    expect((await text()).includes('pipeline changed'), 'verdicts marked stale after an edit');
    await layoutChecks();
    await shot('hand-edit-finding-1280');
    expect(await click('.finding button.judge-c', 'Safe to retry'), 'a finding without a step');
    expect((await text()).includes('No step of this pipeline'), 'says when no step is named');
    expect(await js(`[...document.querySelectorAll('.finding.open button')].some(b => b.textContent.includes('Fix with AI'))`), 'a failed finding offers Fix with AI');
    expect(await click('.judges button', 'Paste corrected pipeline'), 'paste corrected workflow');
    await sleep(300);
    expect(await js(`document.querySelector('.tabs[role=tablist] .tab.on')?.textContent.includes('pipeline.json')`), 'opens the pipeline.json tab');
    expect(await js(`!!document.querySelector('textarea.tall')`), 'whole-workflow editor open');
    await sleep(500);
    expect(await js(`(() => { const r = document.querySelector('textarea.tall').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; })()`), `the workflow editor is scrolled into view (top ${await js(`Math.round(document.querySelector('textarea.tall').getBoundingClientRect().top)`)})`);
    expect(await js(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Apply & judge'))`), 'apply & judge offered');
    expect(await js(`(() => { const l = [...document.querySelectorAll('label.wf-learn')].find(x => x.textContent.includes('Learn from it')); return !!l && l.querySelector('input[type=checkbox]').disabled === false; })()`), 'learn from the pasted workflow offered (hub connected)');
    await shot('hand-edit-workflow-1280');
    await layoutChecks();
    expect(await click('.adf-crumb-add[aria-label="Add from JSON here"]'), 'a slot offers add from JSON');
    expect(await js(`!!document.querySelector('.dialog textarea')`), 'add-from-JSON dialog');
    await type('.dialog textarea', '{ "type": "Compose", "inputs": 1 }');
    expect(await js(`document.querySelector('.dialog button.primary').disabled === true`), 'a bare definition needs a name');
    await type('.dialog input', 'Compose_Note');
    expect(await js(`document.querySelector('.dialog button.primary').disabled === false`), 'named → can add');
    await shot('hand-edit-add-json-1280');
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(150);
    expect(await js(`!document.querySelector('.dialog')`), 'Escape closes the dialog');

    // 5c Workflow switcher: every workflow of the project can be opened on the canvas
    scenario = 'switcher'; await open('#build', '?theme=dark');
    expect(await js(`document.querySelectorAll('select.wf-switch option').length`) === 3, 'switcher lists the project workflows');
    expect(await js(`document.querySelector('select.wf-switch').value`) === 'wf-SolacetoPartner-Invoice', 'the canvas workflow is selected');
    expect(await js(`[...document.querySelectorAll('select.wf-switch option')].some(o => o.textContent.includes('v2') && o.textContent.includes('not saved'))`), 'version and unsaved state in the label');
    await layoutChecks();
    await js(`(() => { const e = document.querySelector('select.wf-switch'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, 'wf-partner-invoice-status'); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(300);
    expect(await js(`document.querySelector('select.wf-switch').value`) === 'wf-partner-invoice-status', 'switching opens the other workflow');
    expect((await text()).includes('Opened src/DataFactory/wf-partner-invoice-status'), 'says which workflow was opened');
    await layoutChecks();
    await shot('switcher-opened-1280');
    scenario = 'auto-open'; await open('#auto', '?theme=dark');
    expect(!(await js(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Open on canvas'))`)), 'no open-on-canvas while the auto run is running');

    // 5d Learn from the actual workflow → review branch
    scenario = 'learn-from-workflow'; await open('#learnwf', '?theme=dark');
    const t5d = await text();
    expect(t5d.includes('Learning from wf-SolacetoPartner-Invoice'), 'learn card names the workflow');
    expect(t5d.includes('learning/4.2.2-from-workflow-a1b2'), 'learn card names the review branch');
    expect(await js(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Open pull request'))`), 'open pull request offered');
    await layoutChecks();
    await shot('learn-from-workflow-1280');
    expect(await click('.learn-wf button[aria-label="Close"]'), 'learn card can be dismissed');
    expect(!(await text()).includes('Learning from wf-SolacetoPartner-Invoice'), 'learn card dismissed');

    // 6 Settings: every tab, theme + language switch, learning details
    scenario = 'settings';
    await open('#build', '?theme=dark');
    expect(await click('button[title="Settings"]'), 'gear opens settings');
    for (const tab of ['Appearance', 'AI engine', 'Build controls', 'Project guidelines', 'Learning', 'Language', 'About']) {
        expect(await click('.settings-nav .nav-item', tab), `settings tab ${tab} clickable`);
        expect(await js(`document.querySelector('.settings-nav .nav-item.on')?.textContent.includes(${JSON.stringify(tab)})`), `settings tab ${tab} active`);
        await layoutChecks();
    }
    // Build controls: eight switches; a click flips strict values on
    await click('.settings-nav .nav-item', 'Build controls');
    expect(await js(`document.querySelectorAll('.settings-body [role=switch]').length`) === 8, 'build controls: eight switches');
    expect((await text()).includes('Correct a step once') && (await text()).includes('Stop for review'), 'build controls: full auto switches shown');
    expect((await text()).includes('Strict values') && (await text()).includes('Values by fact reference'), 'build controls: strict and fact-reference switches shown');
    const strictOn = () => js(`[...document.querySelectorAll('.settings-body .toggle')].find(l => l.textContent.includes('Strict values'))?.querySelector('[role=switch]')?.getAttribute('aria-checked')`);
    expect(await strictOn() === 'false', 'strict values starts off');
    expect(await click('.settings-body .toggle', 'Strict values'), 'strict values switch clickable');
    await new Promise(r => setTimeout(r, 120));
    expect(await strictOn() === 'true', 'strict values switch turns on');
    await shot('settings-build-controls');
    // Project guidelines: pages with kind and status, credentials form per host
    await click('.settings-nav .nav-item', 'Project guidelines');
    const gl = await text();
    expect(gl.includes('Integration standards') && gl.includes('Naming conventions') && gl.includes('Error policy'), 'guideline pages listed');
    expect(gl.includes('Confluence') && gl.includes('GitHub wiki') && gl.includes('Azure DevOps wiki'), 'page kinds shown');
    expect(gl.includes('Access denied (401)'), 'a failed page shows why');
    expect(await js(`document.querySelectorAll('.gl-row').length`) === 3, 'three guideline rows');
    expect(await click('.gl-row button[title^="Add credentials for dev.azure.com"]'), 'credentials button');
    expect(await js(`!!document.querySelector('.gl-cred input[type=password]')`), 'credentials form with a masked token field');
    await layoutChecks();
    expect(await js(`document.querySelectorAll('.gl-row select.select').length`) >= 3, 'every guideline page has a priority picker');
    expect(await js(`document.querySelector('.gl-row select.select').value`) === 'must', 'the page priority is shown');
    expect((await text()).includes('Must follow'), 'must-follow badge shown');
    await shot('settings-guidelines-1280');
    await click('.settings-nav .nav-item', 'Learning');
    expect(await click('.proposal-head', 'exponential retry'), 'proposal expands');
    expect((await text()).includes('Stopped by the evals'), 'gate result visible in the proposal');
    expect((await text()).includes('Signal resolved'), 'failed check named');
    const learnt = await text();
    expect(['Golden cases rebuilt', 'Prompt size and mandatory rules', 'Reaches the prompts', 'An eval of a newer hub'].every(x => learnt.includes(x)), 'every eval has a name, also one this version does not know');
    expect(!/learn\.[a-z]+/.test(learnt), 'no string key on the learning page');
    expect(learnt.includes('Calls: 3 · 19K tokens'), 'what the last run cost');
    await shot('settings-learning-1280');
    await click('.settings-nav .nav-item', 'Appearance');
    await click('.theme-card', 'Light');
    for (let i = 0; i < 20 && await js(`document.documentElement.getAttribute('data-theme')`) !== 'light'; i++) { await sleep(100); } // the theme grows in through a view transition
    expect(await js(`document.documentElement.getAttribute('data-theme')`) === 'light', 'theme switch applies');
    await click('.settings-nav .nav-item', 'Language');
    await click('.lang', 'العربية');
    expect(await js(`document.documentElement.dir`) === 'rtl', 'Arabic switches to right-to-left');
    await layoutChecks();
    await click('.settings-nav .nav-item', 'التعلّم');
    await layoutChecks();
    await shot('settings-learning-ar');
    expect(await click('.settings-nav .nav-item:last-of-type'), 'back from settings');

    // 6b A new GitHub hub: the policy file does not exist yet, and the hint names what the signals wait for.
    scenario = 'learning-new-hub'; await open('#settings-learning', '?theme=light-studio&hub=new');
    const hubNew = await text();
    expect(hubNew.includes('Create the hub policy') && !hubNew.includes('Open the hub policy'), 'a missing policy file is created, not opened');
    expect(hubNew.includes('Built-in values: this hub has no learning/policy.json yet'), 'the values are called built-in');
    expect(hubNew.includes('6 from the judges') && hubNew.includes('1 seen fewer than 3 times') && hubNew.includes('1 from fewer than 2 different users'), 'each group of signals has its own reason');
    expect(hubNew.includes('Learn from it: update the skills on a review branch'), 'the way to a review branch right now is named');
    expect(!hubNew.includes('Calls:'), 'a run without an AI call shows no cost');
    await layoutChecks();
    await shot('settings-learning-new-hub');
    for (const lang of ['de', 'ja', 'ar']) { scenario = `learning-new-hub-${lang}`; await open('#settings-learning', `?theme=dark&hub=new&lang=${lang}`); await layoutChecks(); }

    // 7 narrow window screenshots
    // 9 Every screen in long words (German), CJK (Japanese) and right to left (Arabic), each with another theme
    //   (the studio themes have bolder, wider buttons), at every width: no text over text, nothing pushed sideways.
    for (const [lang, theme] of [['de', 'light-studio'], ['ja', 'dark'], ['ar', 'dark-studio']]) {
        for (const hash of ['#setup', '#outline', '#build', '#parallel', '#thinking', '#done', '#saved', '#tokens', '#skills', '#replay:s0',
            '#settings-appearance', '#settings-ai', '#settings-build', '#settings-guidelines', '#settings-learning', '#settings-language', '#settings-about']) {
            scenario = `sweep-${lang}-${hash.slice(1)}`;
            await open(hash, `?lang=${lang}&theme=${theme}`);
            await layoutChecks();
        }
    }

    scenario = 'narrow';
    await open('#build', '?theme=dark');
    await size(800, 900); await shot('build-800'); await size(1280);
} catch (e) {
    problems.push(`[${scenario}] crashed: ${e.message}`);
} finally {
    ws.close();
    chrome.kill();
    server.close();
    await sleep(200);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* */ }
}
console.log(`UI smoke: ${checks} checks, ${problems.length} problem(s)`);
for (const p of problems) { console.log(`  ${p}`); }
process.exit(problems.length ? 1 : 0);
