/**
 * UI smoke test of the built webview (media/webview, mock host) in headless Chrome over the
 * DevTools protocol: clicks through every screen, step, tab and settings page, and fails on
 * console errors, uncaught exceptions, horizontal overflow, unnamed buttons or a click that does
 * not do what it should.  node test/ui/ui-smoke.mjs [--shots <dir>] [--only <section>,<section>]
 *
 * The sections do not depend on each other. They are handed out to a few worker processes, each with a
 * browser of its own (UI_JOBS sets how many), so the whole run takes as long as its slowest sections.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork, spawn } from 'node:child_process';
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

const sections = [];
/** One part of the test. It opens its own page and must not rely on another section having run. */
function section(name, run) { sections.push({ name, run }); }
const worker = process.argv.includes('--worker');

// ── static server ──
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
    const p = path.join(web, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(web) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(p)] ?? 'application/octet-stream' }).end(fs.readFileSync(p));
});
if (worker) { await new Promise(r => server.listen(0, '127.0.0.1', r)); }
const base = `http://127.0.0.1:${server.address()?.port}/index.html`;

// ── Chrome + CDP ──
let profile = '', chrome, ws;
const removeProfile = () => { try { if (profile) { fs.rmSync(profile, { recursive: true, force: true }); } } catch { /* Chrome may still write to it */ } };
/** Whatever ends the worker ends its browser too. */
if (worker) { process.on('exit', () => { chrome?.kill(); }); }
/** Starts a browser with a tab of its own. The first tab is not used: on a busy machine it may not be there yet, or be replaced. */
async function startBrowser() {
    const dir = profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-smoke-'));
    const started = chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
    let port;
    while (!port) {
        try { port = fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* not yet */ }
        if (!port) { await new Promise(r => setTimeout(r, 100)); }
        if (started.killed || started.exitCode !== null) { throw new Error('the browser ended before it was ready'); }
    }
    const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const socket = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((r, j) => { socket.onopen = r; socket.onerror = j; });
    return socket;
}
const inTime = (work, ms, what) => { let clock; return Promise.race([work, new Promise((_, j) => { clock = setTimeout(() => j(new Error(`${what}: no answer in ${ms / 1000} s`)), ms); })]).finally(() => clearTimeout(clock)); };
for (let attempt = 1; worker && !ws; attempt++) {
    try { ws = await inTime(startBrowser(), 30_000, 'the browser'); } catch (e) {
        chrome?.kill(); await new Promise(r => setTimeout(r, 300)); removeProfile();
        if (attempt === 3) { throw e; }
    }
}
let seq = 0;
const pending = new Map();
const problems = [];
let scenario = '';
if (worker) {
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
    // The browser went away: every open request fails instead of waiting for ever.
    ws.onclose = () => { for (const p of pending.values()) { p.j(new Error('the browser closed the connection')); } pending.clear(); };
}
const cdp = (method, params = {}) => new Promise((r, j) => { if (ws.readyState !== 1) { j(new Error('the browser is gone')); return; } const id = ++seq; pending.set(id, { r, j }); ws.send(JSON.stringify({ id, method, params })); });
if (worker) { await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Page.enable'); }
// As if the window had focus: focus / blur events fire (the node panel saves a field when it is left)
// and timers run unthrottled (the host's state push comes a moment after its answer).
if (worker) { await cdp('Emulation.setFocusEmulationEnabled', { enabled: true }); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function js(expr) {
    const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) { throw new Error(`${expr.slice(0, 80)}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`); }
    return r.result.value;
}
async function size(width, height = 900) { await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(120); }
async function open(hash, query = '') {
    // A unique query forces a reload (a hash-only change keeps the old mock state).
    navs++;
    await cdp('Page.navigate', { url: `${base}${query}${query ? '&' : '?'}n=${navs}${hash}` });
    for (let i = 0; i < 100; i++) { if (await js(`!!document.querySelector('.app')`).catch(() => false)) { break; } await sleep(50); }
    await sleep(250);
}
let checks = 0;
let navs = 0;
function expect(cond, what) { checks++; if (!cond) { problems.push(`[${scenario}] FAILED: ${what}`); } }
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
const centreOf = sel => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);

section('setup', async () => {
    // 1 Setup → back to the pipeline through the stepper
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
});

section('outline', async () => {
    // 2 Outline: resume banner + start over label
    scenario = 'outline';
    await open('#outline', '?theme=light');
    expect((await text()).includes('Start over'), 'outline offers "Start over" (not a silent restart)');
    // Step templates: what a step needs, what the LLD does not say, and one approval per pipeline
    const outline = await text();
    expect(/\d+ of \d+ step templates written from the LLD/.test(outline), 'the outline counts the step templates');
    expect(outline.includes('Delivers the invoices') && outline.includes('1 missing') && outline.includes('Needs:'), 'a template with a missing input is open and says so');
    await layoutChecks();
    expect(await click('.banner button', 'Approve templates'), 'templates can be approved');
    expect((await text()).includes('Approved') && !(await text()).includes('Approve templates'), 'approved once: the button goes');
    // Recommended answers: in full under every open question, one click to take one, one for the rest but the blockers
    const recs = () => js(`[...document.querySelectorAll('.q-rec-text')].map(e => ({ text: e.textContent, cut: e.scrollWidth > e.clientWidth + 1 }))`);
    const first = await recs();
    expect(first.length === 3 && first.every(r => !r.cut), `every open question shows its recommended answer in full (${JSON.stringify(first)})`);
    expect(await js(`[...document.querySelectorAll('select')].every(e => parseFloat(getComputedStyle(e).paddingInlineEnd) >= 20 && getComputedStyle(e).appearance === 'none')`), 'every dropdown has its own arrow, with room for it');
    expect(first[0].text.startsWith('Web activity; the address comes from a global parameter'), 'a component without one gets it from the rules');
    expect(await click('.q button', 'Edit first'), 'the answer can be changed first');
    expect(await js(`document.querySelector('.q textarea').value.startsWith('Web activity')`), 'it is copied into the field');
    expect(await click('button', 'Use all 2 recommended answers'), 'all other answers with one click');
    await sleep(150);
    expect(await js(`[...document.querySelectorAll('.q textarea')].slice(1).every(t => t.value)`), 'the answers appear in their fields');
    expect(await js(`document.querySelector('.q textarea').value.startsWith('Web activity') && !document.querySelector('.q .btn.sm:last-child').disabled`), 'the blocker is still to be saved');
    expect((await recs()).length === 0, 'no recommendation is left');
    expect(await click('.resume-build button'), 'banner button works');
    expect(await js(`!!document.querySelector('.canvas')`), 'banner returns to the build view');
});

section('build', async () => {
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
    expect(await click('.node', 'Lookup_New_Invoices'), 'canvas node clickable');
    expect(await js(`!!document.querySelector('.np')`), 'selecting a node opens its panel');
    expect(await js(`document.querySelector('.np-title')?.value`) === 'Lookup_New_Invoices', 'the panel is titled with the step name');
    expect((await panelText()).includes('Lookup'), 'the panel shows the step type');
    expect(await click('.np .p-icon-btn[aria-label="Close"]'), 'the panel closes');
    expect(await js(`!document.querySelector('.np') && !document.querySelector('[data-node="Lookup_New_Invoices"]').classList.contains('selected')`), 'closing it deselects the step');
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
});

section('parallel', async () => {
    // 3b Parallel branches: lanes side by side, the join previewed under them, placement badge
    scenario = 'parallel';
    await open('#parallel', '?theme=dark');
    await layoutChecks();
    expect(await js(`document.querySelectorAll('.par').length`) === 1, 'one parallel block');
    expect(await js(`document.querySelectorAll('.par .par-lane').length`) === 2, 'two lanes');
    expect(await js(`[...document.querySelectorAll('.par .par-lane')].some(l => l.textContent.includes('Archive_Invoice_To_Blob')) && [...document.querySelectorAll('.par .par-lane')].some(l => l.textContent.includes('Post_Invoice_To_Partner_Api'))`), 'each branch in its own lane');
    expect(await js(`(() => { const p = document.querySelector('.par'); const g = document.querySelector('.node.ghost'); return !!g && !p.contains(g) && (p.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING) > 0; })()`), 'the join is previewed below the lanes');
    expect((await text()).includes('Joins Post_Invoice_To_Partner_Api + Archive_Invoice_To_Blob'), 'placement badge on the recommendation');
    expect((await text()).toLowerCase().includes('parallel · 2 branches'), 'parallel label');
    // Selecting a step lights every connector that leaves or enters it, through the fork and join lines too
    expect(await click('[data-node="Archive_Invoice_To_Blob"]'), 'select a step in a parallel lane');
    expect(await js(`(() => { const lane = [...document.querySelectorAll('.par .par-lane')].find(l => l.textContent.includes('Archive_Invoice_To_Blob')); return !!lane.querySelector('.lane-in.hl') && !!lane.querySelector('.lane-out.hl'); })()`), 'its fork line and join line are lit');
    expect(await js(`(() => { const other = [...document.querySelectorAll('.par .par-lane')].find(l => l.textContent.includes('Post_Invoice_To_Partner_Api')); return !other.querySelector('.lane-in.hl') && !other.querySelector('.lane-out.hl'); })()`), 'the other lane stays grey');
    expect(await js(`getComputedStyle(document.querySelector('.par .lane-in.hl .edge-cap, .par .lane-in.hl')).getPropertyValue('--d-edge').trim().toLowerCase() === '#1f85ff'`), 'lit lines are blue');
    await click('[data-node="Archive_Invoice_To_Blob"]');

    await shot('parallel-1280');
});

section('designer', async () => {
    // The designer (after the Logic App Builder's): container header cards, branch cards, brand colours,
    // run-after lights, badges, "+" on every connector, zoom / fit, collapse, minimap
    scenario = 'designer';
    await open('#designer', '?theme=light');
    await layoutChecks();
    expect(await js(`document.querySelectorAll('.cont-head').length`) === 4, 'a header card per container (If Condition, ForEach, Switch, Until)');
    expect(await js(`[...document.querySelectorAll('.branch-card')].map(b => b.textContent).join('|')`) === 'True|False|North|South|Default', 'True / False and case cards');
    expect(await js(`getComputedStyle(document.querySelector('[data-node="Check_Order_Type"]')).backgroundColor`) === 'rgb(72, 79, 88)', 'an If Condition header in its brand colour');
    expect(await js(`getComputedStyle(document.querySelector('[data-node="For_each_line"]')).backgroundColor`) === 'rgb(72, 105, 145)', 'a loop header in its brand colour');
    expect(await js(`getComputedStyle(document.querySelector('[data-node="Post_To_ERP"] .node-icon')).backgroundColor`) === 'rgb(112, 151, 39)', 'a Web card with its brand icon tile');
    const iconOf = n => js(`(() => { const i = document.querySelector('[data-node="${n}"] .node-icon img.op-img'); return i ? (/^data:image\\/(svg\\+xml|png);base64,/.exec(i.getAttribute('src')) || ['other'])[0] + (i.complete && i.naturalWidth > 0 ? 'loaded' : 'broken') : 'none'; })()`);
    for (const n of ['TR_Order_Hourly', 'Initialize_status', 'Lookup_Order', 'Check_Order_Type', 'Copy_B2B_Order', 'Post_To_ERP', 'Set_Retail_Order', 'For_each_line', 'Route_By_Warehouse', 'Log_Unknown_Warehouse', 'Until_confirmed', 'Delay', 'Log_Failure', 'Fail_Run']) {
        const v = await iconOf(n);
        expect(/^data:image\/(svg\+xml|png);base64,loaded$/.test(v), `${n}: its own icon, loaded (${v})`);
    }
    expect(await js(`document.querySelectorAll('.designer .node-icon svg').length`) === 0, 'no drawn glyph stands in for an activity icon');
    const badges = n => js(`[...document.querySelectorAll('[data-node="${n}"] .card-badge')].map(b => b.dataset.badge + (b.classList.contains('inactive') ? '-' : '')).join(',')`);
    const badgeText = (n, b) => js(`document.querySelector('[data-node="${n}"] [data-badge="${b}"]')?.getAttribute('aria-label') ?? ''`);
    expect(await badges('Get_Status') === 'inactive', `inactive badge on a deactivated activity (${await badges('Get_Status')})`);
    expect((await badgeText('Get_Status', 'inactive')).includes('does not run'), 'the inactive badge says what it means');
    expect(await badges('Lookup_Order') === 'connection' && (await badgeText('Lookup_Order', 'connection')).includes('DS_Sql_Order'), `the connection badge names the dataset (${await badgeText('Lookup_Order', 'connection')})`);
    expect((await badgeText('Copy_B2B_Order', 'connection')).includes('DS_Sql_Order, DS_Lake_Order'), 'a Copy names its source and its sink');
    expect(await badges('Archive_South') === 'connection-' && (await badgeText('Archive_South', 'connection')).includes('required'), `a Copy without datasets says they are required (${await badges('Archive_South')})`);
    expect(await badges('Log_Failure') === 'description,connection,secure', `description, linked service and lock badges, in the designer's order (${await badges('Log_Failure')})`);
    expect((await badgeText('Log_Failure', 'connection')).includes('LS_AzureSql_Finance'), 'an activity without a dataset names its linked service');
    expect((await badgeText('Log_Failure', 'secure')).includes('monitoring logs'), 'the lock badge says why');
    expect(await badges('Post_To_ERP') === '', 'no badges where nothing applies');
    expect(await js(`(() => { const b = document.querySelector('[data-node="Lookup_Order"] > .card-badges'); const n = document.querySelector('[data-node="Lookup_Order"]'); return !!b && b.getBoundingClientRect().top >= n.getBoundingClientRect().bottom - 1; })()`), 'the badges are below the card');

    // The failure path: a lane of its own beside the way that goes on after success
    expect(await js(`document.querySelectorAll('.par.cond').length`) === 1 && await js(`document.querySelectorAll('.lane-in.cond').length`) === 1, 'one failure lane');
    expect(await js(`(() => { const l = [...document.querySelectorAll('.par.cond .par-lane')]; return l.length === 2 && l[0].textContent.includes('Notify_Done') && !l[0].querySelector('.lane-in.cond') && l[1].textContent.includes('Log_Failure') && l[1].textContent.includes('Fail_Run') && !!l[1].querySelector('.lane-in.cond'); })()`), 'the way after success comes first, the failure lane second');
    expect(await js(`(() => { const c = getComputedStyle(document.querySelector('.lane-in.cond'), '::before'); return [c.borderTopStyle, c.borderInlineEndStyle].includes('dashed') && c.borderBottomStyle !== 'dashed'; })()`), 'its connector is dashed');
    expect((await js(`document.querySelector('.lane-in.cond .ra-lights').getAttribute('aria-label')`)) === 'Runs after Until_confirmed: has failed, is skipped', 'its lights name the activity and the outcomes it waits for');
    expect(await js(`document.querySelectorAll('.lane-in.cond .ra-dot.on').length`) === 2, 'one light per outcome');
    expect(await js(`document.querySelectorAll('.edge.dashed .ra-lights').length`) === 1, 'Fail_Run waits for "has completed": dashed, with lights');

    // A "+" on the connectors: a menu to add an activity here or a parallel branch; the choice aims the next step
    expect(await js(`document.querySelectorAll('.edge.has-plus .plus').length`) > 5, 'a "+" on the connectors');
    expect(await js(`getComputedStyle(document.querySelector('.edge.has-plus .plus')).borderRadius`) === '50%', 'the "+" is round');
    await js(`document.querySelector('.edge.has-plus .plus').click()`);
    expect(await js(`[...document.querySelectorAll('.plus-menu [role=menuitem]')].length >= 1`), 'the "+" opens its menu');
    await js(`document.querySelector('.plus-menu [role=menuitem]').click()`);
    expect(await js(`document.querySelectorAll('.plus-menu').length === 0 && document.querySelectorAll('.edge-plus.active').length === 1`), 'choosing "Add an activity" closes the menu and keeps the "+" lit');

    const zoom = () => js(`document.querySelector('.d-zoom').textContent`);
    const z0 = await zoom();
    expect(await click('.d-ctl[aria-label="Zoom in"]'), 'zoom in');
    expect((await zoom()) !== z0, `zoom in changes the zoom (${z0} → ${await zoom()})`);
    expect(await click('.d-zoom'), 'zoom to 100%');
    expect((await zoom()) === '100%', 'back to 100%');
    expect(await click('.d-ctl[aria-label="Zoom view to fit"]'), 'fit');
    await sleep(350);
    const fb = await js(`(() => { const s = document.querySelector('.d-stage').getBoundingClientRect(); const r = document.querySelector('.flow').getBoundingClientRect(); return { s: [s.left, s.top, s.right, s.bottom].map(Math.round), r: [r.left, r.top, r.right, r.bottom].map(Math.round), z: document.querySelector('.d-zoom').textContent }; })()`);
    expect(fb.r[1] >= fb.s[1] - 1 && fb.r[3] <= fb.s[3] + 1 && fb.r[0] >= fb.s[0] - 1 && fb.r[2] <= fb.s[2] + 1, `fit shows the whole pipeline (stage ${fb.s}, flow ${fb.r}, zoom ${fb.z})`);
    expect(await click('[data-node="For_each_line"] .cont-toggle'), 'collapse a container');
    expect(await js(`!document.querySelector('[data-node="Route_By_Warehouse"]') && !!document.querySelector('.collapsed-card')`), 'its activities fold into a summary card');
    expect((await js(`document.querySelector('.collapsed-card').textContent`)).includes('+4'), 'the summary counts the activities inside');
    expect(await click('.collapsed-card'), 'expand from the summary');
    expect(await js(`!!document.querySelector('[data-node="Send_To_North"]')`), 'the activities are back');
    expect(await click('.d-ctl[aria-label="Collapse all containers"]'), 'collapse all');
    expect(await js(`document.querySelectorAll('.cont.collapsed').length`) === 3, 'the three containers of the pipeline are collapsed (the one inside is hidden)');
    expect(await click('.d-ctl[aria-label="Expand all containers"]'), 'expand all');
    expect(await js(`document.querySelectorAll('.cont.collapsed').length`) === 0, 'every container open again');
    expect(await click('.d-ctl[aria-label="Show or hide the minimap"]'), 'minimap toggle');
    expect(await js(`document.querySelectorAll('.d-minimap rect.mm-node').length`) === 14 && await js(`document.querySelectorAll('.d-minimap rect.mm-head').length`) === 4, 'the minimap draws every card and container header');
    await layoutChecks();
    await shot('designer-light-1280');
});

section('drag', async () => {
    scenario = 'drag'; await open('#designer', '?theme=light');
    await click('.d-ctl[aria-label="Zoom view to fit"]'); await sleep(400);
    const moved = await js(`document.querySelector('.d-content').style.transform`);
    const p = await js(`(() => { const r = document.querySelector('.d-stage').getBoundingClientRect(); return { x: Math.round(r.right - 30), y: Math.round(r.top + 30) }; })()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 5; i++) { await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x - i * 20, y: p.y + i * 12, button: 'left', buttons: 1 }); }
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x - 100, y: p.y + 60, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(150);
    expect((await js(`document.querySelector('.d-content').style.transform`)) !== moved, 'dragging the canvas pans it');
    // Drag and drop a step: press a card, move, drop on a connector → one moveStep call
    await click('.d-ctl[aria-label="Zoom view to fit"]'); await sleep(400);
    const centre = centreOf;
    const src = await centre('[data-node="Delay"]');
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: src.x, y: src.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: src.x + 12, y: src.y + 12, button: 'left', buttons: 1 });
    await sleep(120);
    expect(await js(`!!document.querySelector('.drag-preview') && !!document.querySelector('.node.drag-src')`), 'dragging a card shows its picture at the pointer and leaves a placeholder');
    expect(await js(`(() => { const p = document.querySelector('.drag-preview'); const o = document.querySelector('.node.drag-src'); const r = p.getBoundingClientRect(); const q = o.getBoundingClientRect(); const cs = getComputedStyle(p); return Math.abs(r.width - q.width) < 2 && Math.abs(r.height - q.height) < 2 && Number(cs.opacity) > 0.8 && cs.visibility === 'visible' && p.textContent.includes('Delay'); })()`), 'the picture is the card itself: same size, opaque, with its title');
    expect(await js(`Number(getComputedStyle(document.querySelector('.node.drag-src')).opacity) >= 0.4`), 'the placeholder stays visible');
    expect(await js(`(() => { const p = document.querySelector('.drag-preview').getBoundingClientRect(); return Math.abs((p.left + p.width / 2) - ${src.x - 0} - 12) < 6 && Math.abs((p.top + p.height / 2) - ${src.y - 0} - 12) < 6; })()`), 'the picture follows the pointer');
    expect(await js(`document.querySelectorAll('.edge-drop.block').length`) >= 1, 'a connector where the step cannot land shows the blocked marker');
    expect(await js(`document.querySelectorAll('.edge-drop').length`) > 3, 'every connector becomes a drop zone');
    expect(await js(`!document.querySelector('.edge-drop[data-anchor="Get_Status"]') && !document.querySelector('.edge-drop[data-anchor="Delay"]')`), 'the dragged step has no drop zone on its own connectors');
    const dst = await centre('.edge-drop[data-container="Until_confirmed"][data-mode="first"]');
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dst.x, y: dst.y, button: 'left', buttons: 1 });
    await sleep(120);
    expect(await js(`!!document.querySelector('.edge-drop.over')`), 'the connector under the pointer lights up');
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dst.x, y: dst.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(200);
    expect(await js(`JSON.stringify((window.__moves || []).at(-1))`) === JSON.stringify({ name: 'Delay', container: 'Until_confirmed', mode: 'first' }), `dropping on a connector moves the step (${await js(`JSON.stringify(window.__moves || [])`)})`);
    expect(await js(`!document.querySelector('.drag-preview') && !document.querySelector('.edge-drop') && !document.querySelector('.np')`), 'the drag ends cleanly and does not open the panel');
    const n0 = await js(`(window.__moves || []).length`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: src.x, y: src.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: src.x + 14, y: src.y + 14, button: 'left', buttons: 1 });
    await sleep(100);
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dst.x, y: dst.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(150);
    expect(await js(`(window.__moves || []).length`) === n0 && await js(`!document.querySelector('.drag-preview')`), 'Escape cancels the drag');
});

section('designer-look', async () => {
    scenario = 'designer-dark'; await open('#designer', '?theme=dark'); await layoutChecks(); await shot('designer-dark-1280');
    scenario = 'designer-rtl'; await open('#designer', '?theme=dark&lang=ar');
    expect(await js(`document.documentElement.dir`) === 'rtl', 'the designer in right-to-left');
    expect(await js(`(() => { const s = document.querySelector('.d-stage').getBoundingClientRect(); const r = document.querySelector('[data-node="TR_Order_Hourly"]').getBoundingClientRect(); return r.left >= s.left && r.right <= s.right; })()`), 'right-to-left: the trigger starts in view');
    expect(await js(`(() => { const t = document.querySelector('.branch-card.t').getBoundingClientRect(); const f = document.querySelector('.branch-card.f').getBoundingClientRect(); return t.left > f.left; })()`), 'right-to-left: the True branch is on the right');
    expect(await js(`(() => { const c = n => document.querySelector('[data-node="' + n + '"]').getBoundingClientRect().left; return c('Notify_Done') > c('Log_Failure'); })()`), 'right-to-left: the failure lane is on the left');
    await layoutChecks(); await shot('designer-rtl-1280');
    expect(await click('[data-node="Post_To_ERP"]'), 'right-to-left: a card opens its panel');
    expect(await js(`(() => { const i = document.querySelector('.np-icon').getBoundingClientRect(); const t = document.querySelector('.np-title').getBoundingClientRect(); return i.left > t.left; })()`), 'right-to-left: the panel icon is on the right');
    await layoutChecks(); await shot('panel-rtl-1280');
});

section('designer-extras', async () => {
    // 3c-2 Designer extras: Go to operation (search), sticky notes, multi-select
    scenario = 'designer-extras'; await open('#designer', '?theme=light');
    expect(await click('.d-ctl[aria-label="Search pipeline activities"]'), 'the search control opens "Go to operation"');
    expect(await js(`!!document.querySelector('.np[role=dialog]') && document.querySelectorAll('.ns-item').length >= 10`), 'every step is listed');
    await type('.ns-box input', 'post erp');
    expect(await js(`document.querySelector('.ns-item .ns-name')?.textContent`) === 'Post_To_ERP', 'typing narrows the list; the best match is first');
    await type('.ns-box input', 'zzzz');
    expect(await js(`document.querySelectorAll('.ns-item').length === 0 && document.body.innerText.includes('No activity matches')`), 'no match says so');
    await type('.ns-box input', 'delay');
    expect(await click('.ns-item'), 'choosing a result');
    expect(await js(`!!document.querySelector('.np-title') && document.querySelector('.np-title').value === 'Delay'`), 'it opens that step\'s panel');
    await click('.np .p-icon-btn[aria-label="Close"]');
    // Sticky notes
    expect(await click('.d-ctl[aria-label="Add a note"]'), 'add a note');
    await sleep(300);
    expect(await js(`document.querySelectorAll('.note').length === 1 && !!document.querySelector('.note textarea')`), 'a note appears, ready for typing');
    await type('.note textarea', '# Heads up\n- check **retries**');
    await js(`document.querySelector('.note textarea').blur()`);
    await sleep(300);
    expect(await js(`document.querySelector('.note .note-h')?.textContent`) === 'Heads up' && await js(`!!document.querySelector('.note li strong')`), 'the note renders its Markdown');
    expect(await js(`getComputedStyle(document.querySelector('.note')).backgroundColor`) === 'rgb(255, 251, 204)', 'a note starts yellow');
    expect(await click('.note-swatch[aria-label$="#CCE5FF"]'), 'recolour the note');
    await sleep(300);
    expect(await js(`getComputedStyle(document.querySelector('.note')).backgroundColor`) === 'rgb(204, 229, 255)', 'the note is blue');
    expect(await js(`document.querySelector('.note').offsetWidth > 100`), 'the note has a size on the canvas');
    expect(await click('.note-del'), 'delete the note');
    await sleep(300);
    expect(await js(`document.querySelectorAll('.note').length === 0`), 'the note is gone');
    // Multi-select: Shift + click picks, a bar offers Copy / Delete
    const centre = centreOf;
    const shiftClick = async sel => { const c = await centre(sel); await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 }); await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 }); await sleep(150); };
    await click('.d-ctl[aria-label="Zoom view to fit"]'); await sleep(400);
    await shiftClick('[data-node="Delay"]');
    await shiftClick('[data-node="Post_To_ERP"]');
    expect(await js(`document.querySelectorAll('.node.multi').length === 2 && !!document.querySelector('.multi-bar') && !document.querySelector('.np')`), `Shift + click picks several steps without opening a panel (${await js(`JSON.stringify({ multi: document.querySelectorAll('.node.multi').length, bar: !!document.querySelector('.multi-bar'), np: !!document.querySelector('.np'), notes: document.querySelectorAll('.note').length })`)})`);
    expect((await js(`document.querySelector('.multi-count').textContent`)).includes('2'), 'the bar counts them');
    expect(await click('.multi-bar button', 'Delete'), 'delete the selection');
    expect(await js(`JSON.stringify((window.__removed || []).at(-1))`) === JSON.stringify({ names: ['Delay', 'Post_To_ERP'] }), `one call removes both (${await js(`JSON.stringify(window.__removed || [])`)})`);
    expect(await js(`!document.querySelector('.multi-bar')`), 'the selection is cleared');
    await shiftClick('[data-node="Delay"]');
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(150);
    expect(await js(`!document.querySelector('.multi-bar') && document.querySelectorAll('.node.multi').length === 0`), 'Escape clears the selection');
    expect(await click('.edge.has-plus .plus'), 'the "+" menu opens');
    expect(await js(`[...document.querySelectorAll('.plus-menu [role=menuitem]')].some(b => b.textContent.includes('Paste copied activity'))`), 'the "+" menu can paste a copied action');
    await layoutChecks(); await shot('designer-extras-1280');
});

section('studio', async () => {
    // The ADF Studio view of the same pipeline: left to right, Activities pane, coloured dependency links,
    // containers opened one at a time with a breadcrumb
    scenario = 'studio-parallel';
    const studio = () => click('.view-btn', 'ADF Studio');
    await open('#parallel', '?theme=dark');
    expect(await js(`[...document.querySelectorAll('.view-btn')].map(b => b.textContent).join('|')`) === 'Pipeline|ADF Studio|Code', 'three views: Pipeline, ADF Studio, Code');
    expect(await js(`document.querySelector('.view-btn.on').textContent`) === 'Pipeline', 'the designer is the first view');
    expect(await studio(), 'the ADF Studio view opens');
    expect(await js(`!document.querySelector('.designer .par') && document.querySelectorAll('.adf-node').length >= 2`), 'activity cards on the ADF Studio canvas');
    await layoutChecks();
    expect(await js(`[...document.querySelectorAll('.adf-node')].every(n => !!n.querySelector('.adf-head .adf-type') && !!n.querySelector('.adf-body'))`), 'every card has a header strip with its type and a body');
    expect(await js(`!!document.querySelector('.node.ghost')`), 'the recommended activity is drawn as a ghost card');
    expect(await js(`document.querySelectorAll('.adf-link').length`) >= 1, 'dependency links are drawn');
    expect(await js(`(() => { const x = [...document.querySelectorAll('.adf-node')].map(n => n.getBoundingClientRect().left); return new Set(x.map(v => Math.round(v))).size >= 2; })()`), 'cards are laid out in columns, left to right');
    expect(await js(`(() => { const s = document.querySelector('.d-stage').getBoundingClientRect(); const n = document.querySelector('.node.ghost').getBoundingClientRect(); return n.right > s.left && n.left < s.right; })()`), 'it opens at the step that is recommended next');
    await shot('studio-parallel-1280');
    scenario = 'studio';
    await open('#designer', '?theme=light'); await studio();
    await layoutChecks();
    expect(await js(`(() => { const s = document.querySelector('.d-stage').getBoundingClientRect(); const n = document.querySelector('[data-node="Initialize_status"]').getBoundingClientRect(); return n.left >= s.left && n.right <= s.right; })()`), 'nothing pending: the first activity is in view');
    expect(await js(`!!document.querySelector('.adf-pane') && document.querySelectorAll('.adf-group').length >= 5`), 'Activities pane with its groups');
    expect(await js(`document.querySelector('.adf-group-head')?.getAttribute('aria-expanded') === 'false'`), 'groups start collapsed');
    expect(await click('.adf-group-head', 'General'), 'a group opens');
    expect(await js(`[...document.querySelectorAll('.adf-group-head')].find(b => b.textContent.includes('General')).getAttribute('aria-expanded') === 'true'`), 'the opened group is expanded');
    expect(await js(`document.querySelectorAll('.adf-group .adf-item').length`) >= 1, 'activity items are listed');
    expect(await js(`!!document.querySelector('.adf-search input')`), 'the pane has a search box');
    for (const c of ['SUCCEEDED', 'FAILED', 'COMPLETED']) { expect(await js(`!!document.querySelector('.adf-link[class*="${c}" i]')`), `a link for ${c}`); }
    await shot('studio-1280');
    expect(await js(`!!document.querySelector('.adf-crumb.here')`), 'breadcrumb shows where you are');
    expect(await js(`document.querySelectorAll('.adf-scope').length`) >= 1, 'container activities list what is inside');
    await js(`document.querySelector('.adf-scope').click()`); await sleep(200);
    expect(await js(`document.querySelectorAll('.adf-crumb').length`) >= 2, 'opening a container adds a breadcrumb step');
    expect(await click('.adf-crumb:not(.here)'), 'the breadcrumb leads back');
    expect(await js(`document.querySelectorAll('.adf-crumb').length`) === 1, 'back at the pipeline root');
    expect(await click('[data-node="Lookup_Order"]'), 'a card opens its panel');
    expect(await js(`document.querySelector('.np-title')?.value`) === 'Lookup_Order', 'the panel is titled with the activity name');
    expect(await js(`document.querySelector('[data-node="Lookup_Order"]').classList.contains('selected')`), 'the card is selected');
    await key('Escape', 'Escape', 27);
    expect(await js(`!document.querySelector('.np')`), 'Escape closes the panel');
    expect(await click('.adf-crumb-add[aria-label="Add from JSON here"]'), 'add from JSON on the ADF Studio canvas');
    expect(await js(`!!document.querySelector('.dialog textarea')`), 'its dialog opens');
    await key('Escape', 'Escape', 27);
    expect(await click('.view-btn', 'Code') && await js(`document.querySelector('.build > .col').textContent.includes('Lookup_Order')`), 'the Code view shows the pipeline');
    expect(await click('.view-btn', 'Pipeline') && await js(`!!document.querySelector('.par.cond')`), 'back to the designer');
    scenario = 'studio-rtl'; await open('#designer', '?theme=dark&lang=ar'); await studio(); await layoutChecks(); await shot('studio-rtl-1280');
});

section('node-panel', async () => {
    // The activity panel: header, Parameters / Settings / Code view / About, every kind of activity
    scenario = 'node-panel'; await open('#designer', '?theme=light');
    const codeView = async () => { await panelTab('Code view'); return js(`document.querySelector('.peek-code')?.textContent ?? ''`); };
    const flip = name => click(`.np button[role="switch"][aria-label="${name}"]`);
    expect(await click('[data-node="Post_To_ERP"]'), 'a Web card opens its panel');
    expect(await js(`[...document.querySelectorAll('.np-tab')].map(t => t.textContent).join('|')`) === 'Parameters|Settings|Code view|About', 'Parameters, Settings, Code view and About tabs');
    expect(await js(`getComputedStyle(document.querySelector('.np-icon')).backgroundColor`) === 'rgb(112, 151, 39)', 'the header icon in the brand colour of the Web activity');
    expect(JSON.stringify(await labels()) === JSON.stringify(['URL', 'Method', 'Headers', 'Body', 'Advanced parameters']), `Web parameters in ADF Studio's order (${await labels()})`);
    expect(await js(`document.querySelectorAll('.np-body .p-req').length`) === 2, 'URL and Method are required');
    expect(await js(`document.querySelector('.np-body .p-tokens .ptok')?.textContent`) === 'ErpBaseUrl', 'an expression in a field shows as a token');
    expect(await js(`!!document.querySelector('.np-head .np-icon img.op-img')`), 'the header shows the activity icon');
    expect((await panelText()).includes('Showing 0 of 1'), 'advanced parameters: showing 0 of 1');
    expect(await click('.p-advanced button', 'Show all'), 'show all advanced parameters');
    expect(await js(`!!document.querySelector('.p-remove[aria-label*="Authentication"]')`), 'Authentication shown');
    expect(await click('.p-remove[aria-label*="Authentication"]'), 'an advanced parameter can be removed');
    expect((await panelText()).includes('Showing 0 of 1'), 'Authentication hidden again');
    expect(await choose('.np select[aria-label="Method"]', 'PUT'), 'change the method');
    expect((await codeView()).includes('"method": "PUT"'), 'the change is saved (code view)');
    expect(await js(`document.querySelector('.peek-gutter').textContent.split('\\n').length === document.querySelector('.peek-code').textContent.split('\\n').length`), 'a line number per line');
    await shot('panel-code-1280');

    await panelTab('Settings');
    expect(await js(`[...document.querySelectorAll('.set-head')].map(h => h.textContent).join('|')`) === 'General|Run after|Security|Tracking', 'settings sections of an activity with a policy');
    const st = await panelText();
    for (const x of ['Active', 'Timeout', 'Retry', 'Retry interval (seconds)', 'User properties']) { expect(st.includes(x), `setting "${x}" is offered`); }
    expect(await flip('Secure inputs'), 'turn on secure inputs');
    expect(await js(`document.querySelector('.np button[role="switch"][aria-label="Secure inputs"]').getAttribute('aria-checked')`) === 'true', 'secure inputs on');
    await sleep(150);
    expect(await js(`!!document.querySelector('[data-node="Post_To_ERP"] .card-badge[data-badge="secure"] svg')`), 'secure inputs on: the card shows the lock badge');
    expect(await js(`[...document.querySelectorAll('.ra-item-name')].map(n => n.textContent).join('|')`) === 'Copy_B2B_Order', 'run after lists the activity it waits for');
    const dashed = await js(`document.querySelectorAll('.edge.dashed').length`);
    expect(await click('.ra-st-failed input'), 'run after: has failed');
    await sleep(150);
    expect(await js(`document.querySelectorAll('.edge.dashed').length`) === dashed + 1, 'the canvas connector turns dashed (runs on a failure too)');
    expect(await js(`document.querySelector('.ra-st-succeeded input').disabled === false`), 'with two outcomes either can be cleared');
    expect(await flip('Active'), 'deactivate the activity');
    await sleep(200);
    expect(await js(`!!document.querySelector('[data-node="Post_To_ERP"] [data-badge="inactive"]')`), 'the card shows the inactive badge');
    expect((await panelText()).includes('Mark the activity as'), 'a deactivated activity asks for the outcome it reports');
    await layoutChecks();
    await shot('panel-settings-1280');
    const code = await codeView();
    expect(/"secureInput": true/.test(code) && /"FAILED"/i.test(code) && /"state": "Inactive"/.test(code) && /"onInactiveMarkAs": "Succeeded"/.test(code), 'secure input, run after and the inactive state are saved the way Data Factory writes them');
    await panelTab('Settings');
    expect(await flip('Active'), 'activate it again');
    await sleep(200);
    expect(!/"state"|onInactiveMarkAs/.test(await codeView()), 'an active activity keeps no trace of it');
    await panelTab('About');
    expect((await panelText()).includes('Call a REST endpoint') && (await panelText()).includes('Built-in'), 'about: operation note and tags');
    expect(/^https:\/\/learn\.microsoft\.com\/azure\/data-factory\//.test(await js(`document.querySelector('.about-link')?.href ?? ''`)), 'about: Learn more links to the Data Factory documentation');
    await shot('panel-about-1280');

    await panelTab('Parameters');
    const fields = { Lookup_Order: ['Dataset', 'Source', 'First row only'], Copy_B2B_Order: ['Source', 'Sink', 'Advanced parameters'], Check_Order_Type: ['Condition expression'], For_each_line: ['Items', 'Sequential', 'Advanced parameters', 'Batch count'],
        Until_confirmed: ['Loop until', 'Timeout'], Initialize_status: ['Variable name', 'Value'], Log_Failure: ['Stored procedure name', 'Stored procedure parameters'], Delay: ['Wait time in seconds'], Fail_Run: ['Message', 'Error code'] };
    for (const [n, want] of Object.entries(fields)) {
        expect(await click(`[data-node="${n}"]`), `${n} opens its panel`);
        expect(await js(`document.querySelector('.np-title')?.value`) === n && JSON.stringify(await labels()) === JSON.stringify(want), `${n}: ${want.join(', ')} (${await labels()})`);
        await panelTab('Settings');
        // Data Factory has timeout, retry and secure input only on activities with a policy.
        const policy = !['Check_Order_Type', 'For_each_line', 'Until_confirmed', 'Delay', 'Fail_Run'].includes(n);
        expect(await js(`[...document.querySelectorAll('.set-head')].some(h => h.textContent === 'Security')`) === policy, `${n}: ${policy ? 'has' : 'has no'} security settings`);
        await panelTab('Parameters');
    }
    expect(await click('.branch-card[data-case="Route_By_Warehouse#case:North"]'), 'a Switch case opens its panel');
    expect(await js(`document.querySelector('.np-title').value`) === 'North' && await js(`document.querySelectorAll('.np-tab').length`) === 1, 'a case: its name and only Parameters');
    expect(await js(`document.querySelector('.branch-card[data-case="Route_By_Warehouse#case:North"]').classList.contains('selected')`), 'the case card is selected');
    await typeAndLeave('.np-title', 'Nord');
    expect(await js(`[...document.querySelectorAll('.branch-card')].some(b => b.textContent === 'Nord')`), 'renaming a case renames its card');
    expect(await js(`document.querySelector('.np-title')?.value`) === 'Nord', 'the panel follows the renamed case');

    expect(await click('[data-node="Set_Retail_Order"]'), 'a Set variable opens its panel');
    await typeAndLeave('.np-desc', 'Retail orders keep their channel');
    await typeAndLeave('.np-title', 'Set Retail');
    await sleep(200);
    expect(await js(`!!document.querySelector('[data-node="Set_Retail"]') && !document.querySelector('[data-node="Set_Retail_Order"]')`), 'renaming from the title renames the activity (spaces become underscores)');
    expect(await js(`document.querySelector('.np-title')?.value`) === 'Set_Retail', 'the panel stays open on the renamed activity');
    expect(await js(`document.querySelector('.np-desc')?.value`) === 'Retail orders keep their channel', 'its description kept');
    await typeAndLeave('.np-title', 'Bad/Name');
    expect(await js(`!!document.querySelector('.np-title-err')`), 'a name with / is refused');
    await shot('panel-rename-1280');
    await js(`document.querySelector('.d-stage').focus()`);
    await key('Escape', 'Escape', 27);
    expect(await js(`!document.querySelector('.np')`), 'Escape closes the panel');
    expect(await js(`!!document.querySelector('.judges, .rec, .tabs')`), 'and the recommendation column is back');
    scenario = 'node-panel-dark'; await open('#designer', '?theme=dark');
    await click('[data-node="Post_To_ERP"]');
    await layoutChecks(); await shot('panel-dark-1280');
});

section('tracker', async () => {
    await open('#designer', '?theme=dark');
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
    expect(ts.includes('All sessions') && ts.includes('PL_Sales_Load_Customer') && ts.includes('current'), 'sessions history: all-session totals, earlier sessions, the current one');
    expect(await js(`document.querySelectorAll('.drawer .act').length`) >= 2, 'one row per session');
    await layoutChecks();
    await shot('tokens-sessions-1280');
    await click('.drawer-head button[title="Close"]');
    await sleep(450); // the drawer slides out before it unmounts
    expect(await js(`!document.querySelector('.drawer')`), 'token drawer closes');
});

section('tokens-themes', async () => {
    scenario = 'tokens-light'; await open('#tokens', '?theme=light'); await layoutChecks(); await shot('tokens-light-1280');
    expect(await js(`getComputedStyle(document.querySelector('.tok-viz')).getPropertyValue('--tok-1').trim()`) === '#257de0', 'light theme uses the light palette steps');
    scenario = 'tokens-dark'; await open('#tokens', '?theme=dark');
    expect(await js(`getComputedStyle(document.querySelector('.tok-viz')).getPropertyValue('--tok-1').trim()`) === '#338ced', 'dark theme uses the dark palette steps');
});

section('replay', async () => {
    // 4b+ An earlier session opens view only: what it built, read from its local snapshot.
    scenario = 'replay'; await open('#tokens');
    expect(await click('.drawer .tab', 'Sessions'), 'sessions tab (replay)');
    expect(await js(`document.querySelectorAll('.drawer .session-open').length`) === 1, 'only a session with a snapshot can be opened');
    expect(await js(`[...document.querySelectorAll('.drawer .pill')].some(p => p.textContent.trim() === 'finished' && /started another/.test(p.title))`), 'a session ended by New says finished, not new session');
    expect(await click('.drawer .session-open'), 'an earlier session opens');
    await sleep(500);
    expect(await js(`!document.querySelector('.drawer') && !!document.querySelector('.page.replay') && !document.querySelector('.stepper')`), 'the session view replaces the build; drawer and stepper go');
    expect(await js(`document.querySelector('.replay-title')?.textContent`) === 'PL_Sales_Load_Customer', 'the session view names the session');
    expect(await js(`document.querySelectorAll('.replay-canvas [data-node]').length`) > 2, 'the flow is drawn');
    expect(await js(`document.querySelectorAll('.replay-canvas .edge-plus, .replay-canvas .node-del, .replay-canvas .slot-row, .replay-canvas .notes-layer').length`) === 0, 'the flow is view only: no insert, delete, slot or note');
    expect(await click('.replay-canvas [data-node]', 'Get_Watermark'), 'a step can be picked');
    expect(await js(`(document.querySelector('.replay-panel')?.textContent ?? '').includes('AzureSqlSource')`), 'a picked step shows its JSON');
    await layoutChecks();
    await shot('replay-1280');
    expect(await click('.replay-tabs [role=tab]', 'Code'), 'code tab');
    await sleep(300);
    expect(await js(`(document.querySelector('.replay pre')?.textContent ?? '').includes('"definition"')`), 'the code tab shows pipeline.json');
    expect(await click('.replay-tabs [role=tab]', 'Decisions'), 'decisions tab');
    await sleep(300);
    expect(await js(`[...document.querySelectorAll('.replay .log')].every(r => { const g = document.createRange(); g.selectNodeContents(r.querySelector('.log-act')); const a = g.getBoundingClientRect(), b = r.children[1].getBoundingClientRect(); return a.right <= b.left + 1; })`), 'decision labels never run into their text');
    expect(await click('.replay-wfs [role=tab]', 'PL_Sales_Retry_Customer'), 'the second pipeline of the session');
    await sleep(300);
    expect((await text()).includes('Not saved to the project'), 'the second pipeline says it was not saved');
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
});

// Named themes own their colours: simulate VS Code's own (opposite) colours and measure the contrast of
// input text, the model picker and JSON keys.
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
    section(`contrast-${theme}`, async () => {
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
    });
}

section('done', async () => {
    // 5 Thinking / done / saved + judges
    scenario = 'thinking'; await open('#thinking', '?theme=dark'); await layoutChecks();
    expect(await js(`!!document.querySelector('.tok-chip .live-dot')`), 'token chip is live while a call runs');
    scenario = 'done'; await open('#done', '?theme=dark'); await layoutChecks();
    expect((await text()).includes('Save pipeline'), 'done card offers save');
    scenario = 'saved'; await open('#saved', '?theme=dark'); await layoutChecks();
    const t5 = await text();
    expect(t5.includes('Judges') && t5.includes('Product judge') && t5.includes('LLM judge'), 'judges card after save');
    expect(t5.includes('Safe to retry'), 'failed criterion listed');
    await shot('saved-1280');
});

section('hand-edits', async () => {
    // 5b Hand edits: a finding opens its step on the canvas with an inline editor; pipeline.json editor; add from JSON
    scenario = 'hand-edits'; await open('#saved', '?theme=dark');
    await js(`document.querySelectorAll('.judge-passed').forEach(b => b.click())`); await sleep(100);
    expect(await click('.finding button.judge-c', 'Lookup_New_Invoices'), 'a finding is clickable');
    await sleep(300);
    expect(await js(`!!document.querySelector('.finding.open .finding-body')`), 'the finding expands');
    expect(await js(`document.querySelector('[data-node="Lookup_New_Invoices"]')?.classList.contains('selected')`), 'its step is selected on the canvas');
    expect(await js(`document.querySelector('[data-node="Lookup_New_Invoices"]')?.classList.contains('flash')`), 'and highlighted');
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
    expect(await click('.judges button', 'Paste corrected pipeline'), 'paste corrected pipeline');
    await sleep(300);
    expect(await js(`document.querySelector('.tabs[role=tablist] .tab.on')?.textContent.includes('pipeline.json')`), 'opens the pipeline.json tab');
    expect(await js(`!!document.querySelector('textarea.tall')`), 'whole-pipeline editor open');
    await sleep(500);
    expect(await js(`(() => { const r = document.querySelector('textarea.tall').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; })()`), `the pipeline editor is scrolled into view (top ${await js(`Math.round(document.querySelector('textarea.tall').getBoundingClientRect().top)`)})`);
    expect(await js(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Apply & judge'))`), 'apply & judge offered');
    expect(await js(`(() => { const l = [...document.querySelectorAll('label.wf-learn')].find(x => x.textContent.includes('Learn from it')); return !!l && l.querySelector('input[type=checkbox]').disabled === false; })()`), 'learn from the pasted pipeline offered (hub connected)');
    await shot('hand-edit-workflow-1280');
    await layoutChecks();
    expect(await click('.slot-json'), 'a slot offers add from JSON');
    expect(await js(`!!document.querySelector('.dialog textarea')`), 'add-from-JSON dialog');
    await type('.dialog textarea', '{ "type": "Compose", "inputs": 1 }');
    expect(await js(`document.querySelector('.dialog button.primary').disabled === true`), 'a bare definition needs a name');
    await type('.dialog input', 'Compose_Note');
    expect(await js(`document.querySelector('.dialog button.primary').disabled === false`), 'named → can add');
    await shot('hand-edit-add-json-1280');
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(150);
    expect(await js(`!document.querySelector('.dialog')`), 'Escape closes the dialog');
});

section('switcher', async () => {
    // 5c Workflow switcher: every pipeline of the project can be opened on the canvas
    scenario = 'switcher'; await open('#build', '?theme=dark');
    expect(await js(`document.querySelectorAll('select.wf-switch option').length`) === 3, 'switcher lists the project pipelines');
    expect(await js(`document.querySelector('select.wf-switch').value`) === 'PL_Finance_Send_Invoice', 'the canvas pipeline is selected');
    expect(await js(`[...document.querySelectorAll('select.wf-switch option')].some(o => o.textContent.includes('v2') && o.textContent.includes('not saved'))`), 'version and unsaved state in the label');
    await layoutChecks();
    await js(`(() => { const e = document.querySelector('select.wf-switch'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, 'PL_Finance_Check_Status'); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(300);
    expect(await js(`document.querySelector('select.wf-switch').value`) === 'PL_Finance_Check_Status', 'switching opens the other pipeline');
    expect((await text()).includes('Opened DataFactory/pipeline/PL_Finance_Check_Status'), 'says which pipeline was opened');
    await layoutChecks();
    await shot('switcher-opened-1280');
    scenario = 'auto-open'; await open('#auto', '?theme=dark');
    expect(!(await js(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Open on canvas'))`)), 'no open-on-canvas while the auto run is running');
    // Live progress: steps decided, what is asked for now, a clock that ticks.
    expect((await text()).includes('4 of 7 steps') && (await text()).includes('Now: 4 Save the watermark · E1 Write the failure to the audit table'), 'full auto: steps decided and the ones being worked on');
    expect(await js(`document.querySelector('.bar.live').getAttribute('aria-valuenow')`) === '75', 'full auto: the bar counts steps, not only finished pipelines');
    expect(await js(`(() => { const w = [...document.querySelectorAll('.bar.live > *')].map(e => parseFloat(e.style.width)); return w[0] === 75 && w[1] === 12.5; })()`), 'full auto: solid part and working part');
    const clocks = () => js(`[...document.querySelectorAll('.banner .elapsed')].map(e => e.textContent).join()`);
    const c0 = await clocks(); await sleep(1200);
    expect(/^1:3\d,0:2\d$/.test(c0) && (await clocks()) !== c0, `full auto: the clocks tick (${c0})`);
    await layoutChecks();
    await shot('auto-live');
});

section('learn-from-workflow', async () => {
    // 5d Learn from the actual workflow → review branch
    scenario = 'learn-from-workflow'; await open('#learnwf', '?theme=dark');
    const t5d = await text();
    expect(t5d.includes('Learning from PL_Finance_Send_Invoice'), 'learn card names the pipeline');
    expect(t5d.includes('learning/4.2.2-from-workflow-a1b2'), 'learn card names the review branch');
    expect(await js(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Open pull request'))`), 'open pull request offered');
    await layoutChecks();
    await shot('learn-from-workflow-1280');
    expect(await click('.learn-wf button[aria-label="Close"]'), 'learn card can be dismissed');
    expect(!(await text()).includes('Learning from PL_Finance_Send_Invoice'), 'learn card dismissed');
});

section('settings', async () => {
    // 6 Settings: every tab, theme + language switch, learning details
    scenario = 'settings';
    await open('#build', '?theme=dark');
    expect(await click('button[title="Settings"]'), 'gear opens settings');
    for (const tab of ['Appearance', 'AI engine', 'Build controls', 'Project guidelines', 'Learning', 'Language', 'About']) {
        expect(await click('.settings-nav .nav-item', tab), `settings tab ${tab} clickable`);
        expect(await js(`document.querySelector('.settings-nav .nav-item.on')?.textContent.includes(${JSON.stringify(tab)})`), `settings tab ${tab} active`);
        await layoutChecks();
    }
    // AI engine: Claude Code is found by itself, says what it is billed to, and asks for no key
    await click('.settings-nav .nav-item', 'AI engine');
    expect(await click('.provider', 'signed in on this computer'), 'Claude Code tile clickable');
    await new Promise(r => setTimeout(r, 200));
    expect((await text()).includes('signed in with your claude.ai plan (Pro)'), 'Claude Code: the kind of sign-in is shown');
    expect(await js(`!document.querySelector('#apikey')`), 'Claude Code: no key field');
    await layoutChecks();
    await shot('settings-claude-code');
    expect(await click('.provider', 'Anthropic Claude') && await js(`!!document.querySelector('#apikey')`), 'Anthropic Claude still takes an API key');
    // Build controls: ten switches; a click flips strict values on
    await click('.settings-nav .nav-item', 'Build controls');
    expect(await js(`document.querySelectorAll('.settings-body [role=switch]').length`) === 10, 'build controls: ten switches');
    expect((await text()).includes('Build steps from templates') && (await text()).includes('Prepare several steps in one request'), 'build controls: template switches shown');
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
    expect(await click('.proposal-head', 'Web activity: 9 retries'), 'proposal expands');
    expect((await text()).includes('Stopped by the evals'), 'gate result visible in the proposal');
    expect((await text()).includes('Signal resolved'), 'failed check named');
    const learnt = await text();
    expect(['Golden cases rebuilt', 'Prompt size and mandatory rules', 'Reaches the prompts', 'An eval of a newer hub'].every(x => learnt.includes(x)), 'every eval has a name, also one this version does not know');
    expect(!/learn\.[a-z]+/.test(learnt), 'no string key on the learning page');
    expect(learnt.includes('Calls: 3 · 19K tokens'), 'what the last run cost');
    await shot('settings-learning-1280');
    await click('.settings-nav .nav-item', 'Appearance');
    await click('.theme-card', 'Light');
    expect(await js(`document.documentElement.getAttribute('data-theme')`) === 'light', 'theme switch applies');
    await click('.settings-nav .nav-item', 'Language');
    await click('.lang', 'العربية');
    expect(await js(`document.documentElement.dir`) === 'rtl', 'Arabic switches to right-to-left');
    await layoutChecks();
    await click('.settings-nav .nav-item', 'التعلّم');
    await layoutChecks();
    await shot('settings-learning-ar');
    expect(await click('.settings-nav .nav-item:last-of-type'), 'back from settings');
});

section('learning-new-hub', async () => {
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
});


// Every screen in long words (German), CJK (Japanese) and right to left (Arabic), each with another theme
// (the studio themes have bolder, wider buttons), at every width: no text over text, nothing pushed sideways.
for (const [lang, theme] of [['de', 'light-studio'], ['ja', 'dark'], ['ar', 'dark-studio']]) {
    for (const hash of ['#setup', '#outline', '#build', '#parallel', '#thinking', '#done', '#saved', '#tokens', '#skills', '#replay:s0',
        '#settings-appearance', '#settings-ai', '#settings-build', '#settings-guidelines', '#settings-learning', '#settings-language', '#settings-about']) {
        section(`sweep-${lang}-${hash.slice(1)}`, async () => {
            await open(hash, `?lang=${lang}&theme=${theme}`);
            await layoutChecks();
        });
    }
}

section('narrow', async () => {
    await open('#build', '?theme=dark');
    await size(480); await settle();
    expect(await js(`[...document.querySelectorAll('.col-head button')].every(b => { const r = b.getBoundingClientRect(); return !r.width || (r.left >= -1 && r.right <= innerWidth + 1); })`), 'every button of the column heads is inside a narrow window');
    await size(800, 900); await shot('build-800'); await size(1280);
});

// ── run ──
if (!worker) {
    const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : undefined;
    const todo = sections.filter(s => !only || only.some(o => s.name === o || s.name.startsWith(`${o}-`))).map(s => s.name);
    if (!todo.length) { console.error(`No section named ${only}. Sections: ${sections.map(s => s.name).join(', ')}`); process.exit(2); }
    const jobs = Math.min(todo.length, Number(process.env.UI_JOBS) || Math.max(1, Math.min(6, os.cpus().length - 2)));
    const total = todo.length;
    const problems = [];
    let checks = 0, finished = 0;
    await Promise.all(Array.from({ length: jobs }, () => new Promise(done => {
        const w = fork(fileURLToPath(import.meta.url), ['--worker', ...(shotsDir ? ['--shots', shotsDir] : [])]);
        let at;
        // A section that hangs must not hang the run: it is reported, and its worker is stopped.
        let clock = setTimeout(() => { problems.push('a worker did not start'); w.disconnect(); }, 120_000);
        const next = () => {
            clearTimeout(clock);
            at = todo.shift();
            if (!at) { w.send({ stop: true }); return; }
            clock = setTimeout(() => { problems.push(`[${at}] no answer for 3 minutes`); at = undefined; w.disconnect(); }, 180_000);
            w.send({ run: at });
        };
        w.on('message', m => {
            if (m.done) { finished++; checks += m.checks; problems.push(...m.problems); if (process.env.UI_DEBUG) { console.log(`${m.done}: ${m.checks} checks, ${m.problems.length} problem(s), ${(m.ms / 1000).toFixed(1)} s`); } }
            next();
        });
        w.on('exit', code => { clearTimeout(clock); if (at) { problems.push(`[${at}] its worker ended early (exit ${code})`); } done(); });
    })));
    if (finished !== total) { problems.push(`only ${finished} of ${total} sections ran`); }
    console.log(`UI smoke: ${finished} of ${total} sections, ${checks} checks, ${problems.length} problem(s)`);
    for (const p of problems) { console.log(`  ${p}`); }
    process.exit(problems.length ? 1 : 0);
}
process.on('message', async m => {
    if (m.stop) {
        ws.close(); chrome.kill(); server.close();
        await sleep(200);
        removeProfile();
        process.exit(0);
    }
    const s = sections.find(x => x.name === m.run);
    const t0 = Date.now();
    scenario = s.name; checks = 0; problems.length = 0;
    try { await size(1280); await s.run(); } catch (e) { problems.push(`[${scenario}] crashed: ${e.message}`); }
    process.send({ done: s.name, checks, problems: [...problems], ms: Date.now() - t0 });
});
// The run was stopped: do not leave a browser behind.
process.on('disconnect', () => { chrome.kill(); removeProfile(); process.exit(1); });
process.send({ ready: true });
