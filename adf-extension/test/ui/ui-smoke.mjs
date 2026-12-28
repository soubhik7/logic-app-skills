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
/** Types into a field of a pane and leaves it (a field is saved when it is left). */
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
/** The configuration pane under the canvas: its text, field labels and tabs. */
const cfgText = () => js(`document.querySelector('.cfg')?.innerText ?? ''`);
const labels = () => js(`[...document.querySelectorAll('.cfg-body .p-label')].map(l => l.textContent.replace('*', '').trim())`);
const cfgTabs = () => js(`[...document.querySelectorAll('.cfg .cfg-tab')].map(t => t.textContent.replace(/[0-9]+$/, '')).join('|')`);
async function cfgTab(name) { const ok = await click('.cfg .cfg-tab', name); await sleep(100); return ok; }
/** The name field on the General tab. */
const nameField = () => js(`document.querySelector('.cfg .cfg-name')?.value`);
const mouse = (type, x, y, more = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more });
/** A right click, as the context menu needs it. */
const rightClick = async sel => { const c = await centreOf(sel); await js(`document.elementFromPoint(${c.x}, ${c.y}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${c.x}, clientY: ${c.y} }))`); await sleep(150); };
/** A right click on the empty canvas, at its bottom left. */
const rightClickCanvas = async () => { await js(`(() => { const e = document.querySelector('.d-stage'), r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.bottom - 40 })); })()`); await sleep(150); };
const menuTexts = () => js(`[...document.querySelectorAll('.adf-menu .adf-menu-text')].map(e => e.textContent).join('|')`);
const centreOf = sel => js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);

section('setup', async () => {
    // 1 Home → back to the pipeline through the hub bar on the left
    scenario = 'setup';
    await open('#setup', '?theme=dark');
    expect((await text()).includes('Back to the pipeline'), 'resume banner on Documents');
    await layoutChecks();
    expect(await click('[data-step=build]'), 'the hub "Author" is clickable');
    expect(await js(`!!document.querySelector('.canvas')`), 'Author shows the canvas');
    expect(await click('[data-step=setup]'), 'the hub "Home" is clickable');
    expect(await js(`!document.querySelector('.canvas')`), 'Home shown');
    expect(await js(`document.querySelector('[data-step=outline]').disabled === true`), 'the outline is disabled when there is none');
    expect(await js(`[...document.querySelectorAll('.stepper .step')].every(b => b.getAttribute('aria-label') && !b.textContent.trim())`), 'the bar shows icons only, each with a name');
    expect(await click('.rail-toggle'), 'the bar expands');
    expect(await js(`[...document.querySelectorAll('.step-label')].map(e => e.textContent).join('|')`) === 'Home|LLD outline|Author|Monitor|Manage|Learning center', `expanded: the hubs by name (${await js(`[...document.querySelectorAll('.step-label')].map(e => e.textContent).join('|')`)})`);
    await click('.rail-toggle');
    await open('#build', '?theme=dark');
    expect(await click('[data-step=outline]'), 'the outline is clickable');
    expect((await text()).includes('Open questions'), 'outline view shown');
    expect(await click('[data-step=build]'), 'back to Author');
    expect(await js(`!!document.querySelector('.canvas')`), 'build view shown again');
    expect(await click('[data-step=monitor]') && await js(`!!document.querySelector('.drawer .tok-viz')`), 'Monitor opens the token tracker');
    await click('.drawer-head button[title="Close"]'); await sleep(450);
    expect(await click('[data-step=manage]') && await js(`!!document.querySelector('.settings-nav')`), 'Manage opens the settings');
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
    // 3 Author: the page is laid out as in ADF Studio, with the recommendation in a pane of its own
    scenario = 'build';
    await open('#build', '?theme=dark');
    await layoutChecks();
    for (const tab of ['Outline', 'pipeline.json', 'Checks', 'Decisions', 'Skills', 'Tokens']) {
        expect(await click('.tabs .tab', tab), `side tab ${tab} clickable`);
        expect(await js(`document.querySelector('.tabs .tab.on')?.textContent.includes(${JSON.stringify(tab)})`), `side tab ${tab} becomes active`);
    }
    await click('.tabs .tab', 'Checks');
    expect(await cfgTabs() === 'Parameters|Variables|Settings|Output', `nothing selected: the configuration pane shows the pipeline (${await cfgTabs()})`);
    expect(await click('.node', 'Lookup_New_Invoices'), 'canvas node clickable');
    expect(await cfgTabs() === 'General|Settings|User properties', `an activity selected: its own tabs (${await cfgTabs()})`);
    await cfgTab('General');
    expect(await nameField() === 'Lookup_New_Invoices', 'the General tab has the name of the activity');
    expect(await js(`!!document.querySelector('.tabs .tab.on') && document.querySelector('.tabs .tab.on').textContent.includes('Checks')`), 'the recommendation stays open beside it, on the same tab');
    await js(`document.querySelector('.d-stage').click()`); await sleep(150);
    expect(await cfgTabs() === 'Parameters|Variables|Settings|Output' && await js(`!document.querySelector('.adf-node.selected')`), 'a click on the background deselects');
    // The right pane: its edge moves with the arrow keys; double-click resets; it closes and opens from the toolbar.
    const paneW = () => js(`Math.round(document.querySelector('.adf-row > .col')?.getBoundingClientRect().width ?? 0)`);
    const w0 = await paneW();
    expect(await js(`!!document.querySelector('.adf-row > .col-split[role=separator]')`), 'a divider sits before the right pane');
    await js(`(() => { const d = document.querySelector('.col-split'); d.focus(); d.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); })()`); await sleep(100);
    expect((await paneW()) < w0, `ArrowRight makes the pane narrower (${w0} → ${await paneW()})`);
    await js(`document.querySelector('.col-split').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`); await sleep(100);
    expect(Math.abs((await paneW()) - w0) <= 2, 'double-click puts it back');
    expect(await click('.adf-toolbar button[aria-label="Recommendation"]') && (await paneW()) === 0, 'the toolbar puts the recommendation away');
    expect(await click('.adf-toolbar button[aria-label="Recommendation"]') && (await paneW()) === w0, 'and brings it back');
    // Every section folds: one by its heading, all by the buttons above the column.
    expect(await click('.col-head .sections-toggle', 'Collapse all'), 'collapse all sections');
    expect(await js(`[...document.querySelectorAll('.col-body .coll-toggle')].every(b => b.getAttribute('aria-expanded') === 'false')`), 'every section is folded');
    expect(await click('.col-head .sections-toggle', 'Expand all'), 'expand all sections');
    expect(await js(`[...document.querySelectorAll('.col-body .coll-toggle')].every(b => b.getAttribute('aria-expanded') === 'true')`), 'every section is open again');
    expect(await click('.issue.clickable'), 'a check about a step is clickable');
    expect(await js(`!!document.querySelector('.adf-node.selected')`), 'a check selects its activity');
    const alts = await js(`document.querySelectorAll('.alt-tabs [role=tab]').length`);
    expect(alts >= 2, 'recommendation alternatives shown');
    if (alts >= 2) { await js(`document.querySelectorAll('.alt-tabs [role=tab]')[1].click()`); await sleep(150); expect(await js(`document.querySelectorAll('.alt-tabs [role=tab]')[1].getAttribute('aria-selected') === 'true'`), 'alternative can be selected'); }
    await shot('build-1280');
});

section('author', async () => {
    // 3a The bars and panes around the canvas
    scenario = 'author'; await open('#designer', '?theme=light');
    expect(await js(`getComputedStyle(document.querySelector('.header')).backgroundColor`) === 'rgb(0, 120, 212)', 'the top bar is the blue of ADF Studio');
    expect(await measure('.brand-title') >= 4.5, 'its text is readable');
    expect(await js(`!document.querySelector('.view-switch')`), 'one layout: no switch to another canvas');
    // Factory bar: validate all needs saved files; the publish button counts what is not saved
    expect(await js(`document.querySelector('.fbar .adf-btn').disabled && document.querySelector('.fbar .adf-btn').title.includes('Save first')`), 'Validate all waits for the saved files, and says so');
    expect(await js(`document.querySelector('.fbar-save.on .fbar-badge')?.textContent`) === '1', 'the save button has a badge while something is not saved');
    // Factory Resources: narrow windows start with it folded
    expect(await click('.adf-pane-open', 'Factory Resources'), 'Factory Resources opens');
    expect(await js(`[...document.querySelectorAll('.fr-head')].map(h => h.textContent).join('|')`) === 'Pipelines4|Datasets2|Data flows0', `its groups with their counts (${await js(`[...document.querySelectorAll('.fr-head')].map(h => h.textContent).join('|')`)})`);
    expect(await js(`document.querySelector('.fr-item.on .fr-name').textContent`) === 'PL_Sales_Sync_Order' && await js(`!!document.querySelector('.fr-item.on .fr-dot')`), 'the open pipeline is marked, with a dot: not saved');
    await type('.adf-pane.fr .adf-search input', 'lake');
    expect(await js(`[...document.querySelectorAll('.fr-name')].map(e => e.textContent).join('|')`) === 'DS_Lake_Order', 'the filter narrows every group');
    expect(await click('.fr-item', 'DS_Lake_Order') && await js(`!!document.querySelector('.adf-node.selected')`), 'a dataset leads to the activity that uses it');
    await type('.adf-pane.fr .adf-search input', '');
    await click('button[aria-label="Hide Factory Resources"]');
    // Activities pane
    expect(await js(`document.querySelectorAll('.adf-group-head').length >= 5 && [...document.querySelectorAll('.adf-group-head')].every(h => h.getAttribute('aria-expanded') === 'false')`), 'the Activities groups start collapsed');
    expect(await click('.adf-group-head', 'General') && await js(`document.querySelectorAll('.adf-item.card[draggable=true]').length`) > 8, 'a group opens: cards to drag');
    await type('.adf-pane .adf-search input', 'look');
    expect(await js(`[...document.querySelectorAll('.adf-item')].map(e => e.textContent).join('|')`) === 'Lookup', 'the search finds an activity');
    expect(await click('.adf-item', 'Lookup'), 'a click asks for the activity');
    expect((await js(`(window.__asked || []).at(-1)?.feedback ?? ''`)).includes('Lookup'), 'the AI is asked for it as the next step');
    await type('.adf-pane .adf-search input', '');
    // Toolbar
    expect(await click('.adf-toolbar .adf-btn', 'Debug') && (await text()).includes('debugged in Data Factory'), 'Debug says where a pipeline is debugged');
    expect(await click('.adf-toolbar .adf-btn', 'Validate') && await js(`document.querySelector('.np-title')?.textContent`) === 'Pipeline validation output', 'Validate opens the validation output');
    await click('.np .adf-icon-btn[aria-label="Close"]');
    expect(await click('.adf-toolbar .adf-btn', 'Trigger (1)') && await click('.p-menu-item', 'New/Edit'), 'Trigger has New/Edit');
    expect(await js(`document.querySelector('.np-title')?.textContent`) === 'Edit trigger' && await js(`document.querySelector('.np .cfg-name').value`) === 'TR_Order_Hourly', 'it opens the trigger');
    await click('.np .adf-icon-btn[aria-label="Close"]');
    // Properties
    expect(await click('.adf-toolbar button[aria-label="Properties"]'), 'Properties opens');
    expect(await js(`[...document.querySelectorAll('.np .cfg-tab')].map(t => t.textContent.replace(/[0-9]+$/, '')).join('|')`) === 'General|Related', 'its tabs: General and Related');
    await typeAndLeave('.np .cfg-desc', 'Sends the orders');
    expect(await click('.np .cfg-tab', 'Related') && await js(`document.querySelector('.np-body').textContent.includes('DS_Sql_Order')`), 'Related lists what the pipeline uses');
    await layoutChecks(); await shot('author-properties-1280');
    // The code of the pipeline in a blade
    expect(await click('.adf-toolbar button[aria-label="Show the pipeline code"]'), 'the code button');
    expect(await js(`document.querySelector('.adf-blade').textContent.includes('Sends the orders')`), 'a blade shows the JSON, with the description just typed');
    await layoutChecks(); await shot('author-code-1280');
    await key('Escape', 'Escape', 27);
    expect(await js(`!document.querySelector('.adf-blade')`), 'Escape closes the blade');
    // Only the canvas
    expect(await click('button[aria-label="Enlarge the canvas"]') && await js(`!document.querySelector('.adf-pane, .adf-row > .col') && !!document.querySelector('.adf-canvas')`), 'enlarged: only the editor is left');
    expect(await click('button[aria-label="Show the panes again"]') && await js(`!!document.querySelector('.adf-pane')`), 'and the panes come back');
});

section('parallel', async () => {
    // 3b Parallel branches: side by side in one column, the join previewed after them, placement badge
    scenario = 'parallel';
    await open('#parallel', '?theme=dark');
    await layoutChecks();
    const box = n => js(`(() => { const r = document.querySelector('${n}').getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top) }; })()`);
    const a = await box('[data-node="Archive_Invoice_To_Blob"]'), c = await box('[data-node="Copy_Invoices_To_Lake"]'), p = await box('[data-node="Post_Invoice_To_Partner_Api"]'), g = await box('.node.ghost');
    expect(a.l === c.l && a.t !== c.t, 'the branches start in the same column, one below the other');
    expect(g.l > p.r && g.l > a.r, 'the join is previewed after both branches');
    expect(await js(`document.querySelectorAll('.adf-linkg.ghosted').length`) === 2, 'with a dashed link from each');
    expect((await text()).includes('Joins Post_Invoice_To_Partner_Api + Archive_Invoice_To_Blob'), 'placement badge on the recommendation');
    expect(await click('[data-node="Archive_Invoice_To_Blob"]'), 'select a step of a branch');
    expect(await js(`document.querySelectorAll('.adf-linkg.hl:not(.ghosted)').length`) === 1, 'the link to it is highlighted');
    expect(await js(`(() => { const s = document.querySelector('.d-stage').getBoundingClientRect(); const n = document.querySelector('.node.ghost').getBoundingClientRect(); const t = document.querySelector('.d-tools').getBoundingClientRect(); return n.left >= s.left && n.right <= t.left; })()`), 'the recommended activity is in view, not under the controls');
    await shot('parallel-1280');
});

section('canvas', async () => {
    // 3c The canvas: cards with a header strip, coloured links, containers that show what they hold
    scenario = 'canvas';
    await open('#designer', '?theme=light');
    await layoutChecks();
    expect(await js(`document.querySelectorAll('.adf-node').length`) >= 7 && await js(`[...document.querySelectorAll('.adf-node')].every(n => !!n.querySelector('.adf-head .adf-type') && !!n.querySelector('.adf-body svg') && !!n.querySelector('.adf-name'))`), 'every card: the type in a strip, an icon and the name');
    expect(await js(`getComputedStyle(document.querySelector('.d-stage')).backgroundImage`) === 'none', 'a plain canvas without dots');
    expect(await js(`getComputedStyle(document.querySelector('[data-node="Lookup_Order"] .adf-head')).backgroundColor`) === 'rgb(229, 229, 229)', 'a grey strip');
    expect(await js(`(() => { const x = n => document.querySelector('[data-node="' + n + '"]').getBoundingClientRect().left; return x('Initialize_status') < x('Lookup_Order') && x('Lookup_Order') < x('Check_Order_Type') && x('Check_Order_Type') < x('For_each_line') && x('For_each_line') < x('Until_confirmed'); })()`), 'from left to right in the order they run');
    expect(await js(`(() => { const s = document.querySelector('.d-stage').getBoundingClientRect(); const n = document.querySelector('[data-node="Initialize_status"]').getBoundingClientRect(); return n.left >= s.left && n.right <= s.right; })()`), 'it opens at the first activity');
    for (const [c, colour] of [['SUCCEEDED', 'rgb(66, 138, 70)'], ['FAILED', 'rgb(210, 96, 74)'], ['COMPLETED', 'rgb(26, 127, 168)'], ['SKIPPED', 'rgb(138, 136, 134)']]) {
        expect(await js(`(() => { const e = document.querySelector('.adf-linkg.c-${c} .adf-link'); return e ? getComputedStyle(e).stroke : ''; })()`) === colour, `a link for ${c} in its colour`);
    }
    // Containers
    expect(await js(`[...document.querySelectorAll('[data-node="Check_Order_Type"] .adf-panel-name')].map(e => e.textContent).join('|')`) === 'True|False', 'an If Condition shows its True and False activities');
    expect(await js(`document.querySelectorAll('[data-node="Check_Order_Type"] .adf-mini').length`) === 3, 'as small icons');
    expect(await click('[data-node="For_each_line"] .adf-fold') && await js(`!document.querySelector('[data-node="For_each_line"] .adf-panels')`), 'a container folds');
    expect(await click('[data-node="For_each_line"] .adf-fold') && await js(`!!document.querySelector('[data-node="For_each_line"] .adf-panels')`), 'and unfolds');
    expect(await click('.d-ctl[aria-label="Collapse all containers"]') && await js(`document.querySelectorAll('.adf-panels').length`) === 0, 'collapse all');
    expect(await click('.d-ctl[aria-label="Expand all containers"]') && await js(`document.querySelectorAll('.adf-panels').length`) === 3, 'expand all');
    expect(await click('[data-node="For_each_line"] .adf-mini-btn:not(.plus)'), 'the pencil opens a container');
    expect(await js(`[...document.querySelectorAll('.adf-crumb')].map(c => c.textContent).join('|')`) === 'PL_Sales_Sync_Order|For_each_line', 'a breadcrumb says where you are');
    expect(await js(`[...document.querySelectorAll('[data-node="Route_By_Warehouse"] .adf-case-name')].map(e => e.textContent).join('|')`) === 'Default|North|South', 'a Switch lists its cases, the default first');
    expect(await click('.adf-crumb:not(.here)') && await js(`!!document.querySelector('[data-node="For_each_line"]') && !document.querySelector('.adf-crumb')`), 'the breadcrumb leads back');
    // A selected card
    expect(await click('[data-node="Lookup_Order"]'), 'select a card');
    expect(await js(`getComputedStyle(document.querySelector('[data-node="Lookup_Order"] .adf-head')).backgroundColor`) === 'rgb(0, 120, 212)', 'its strip turns blue');
    expect(await js(`document.querySelectorAll('[data-node="Lookup_Order"] .adf-tools .adf-tool').length`) === 4, 'it grows delete, code, clone and add');
    expect(await js(`[...document.querySelectorAll('[data-node="Lookup_Order"] .adf-handle')].map(h => h.dataset.cond + getComputedStyle(h).opacity).join('|')`) === 'SKIPPED1|SUCCEEDED1|FAILED1|COMPLETED1', 'and the four condition handles');
    expect(await click('[data-node="Lookup_Order"] .adf-tool', '') && await js(`JSON.stringify((window.__removed || []).at(-1))`) === '{"names":["Lookup_Order"]}', 'delete removes it');
    await click('[data-node="Lookup_Order"]');
    expect(await click('[data-node="Lookup_Order"] .adf-tool.go'), 'the blue arrow');
    expect(await js(`!!document.querySelector('.adf-picker .adf-search') && document.querySelectorAll('.adf-picker .adf-radios input').length`) === 2, 'the arrow opens the activity picker: after it, or beside it');
    expect(await js(`[...document.querySelectorAll('.adf-picker-foot .adf-menu-item')].map(b => b.textContent).join('|').includes('JSON')`), 'the picker can also add from JSON');
    await shot('canvas-picker-1280');
    await click('.adf-picker-foot .adf-menu-item', 'JSON');
    expect(await js(`!!document.querySelector('.dialog textarea')`), 'its dialog opens');
    await key('Escape', 'Escape', 27);
    // Zoom
    const zoom = () => js(`document.querySelector('.d-zoom').textContent`);
    expect(await click('.d-zoom') && (await zoom()) === '100%', 'zoom to 100%');
    expect(await click('.d-ctl[aria-label="Zoom in"]') && (await zoom()) !== '100%', 'zoom in');
    expect(await js(`(() => { const e = document.querySelector('.d-slider'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '60'); e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`), 'the zoom slider'); await sleep(300);
    expect((await zoom()) === '60%', `the slider sets the zoom (${await zoom()})`);
    expect(await click('.d-ctl[aria-label="Zoom view to fit"]'), 'fit'); await sleep(400);
    const fb = await js(`(() => { const s = document.querySelector('.d-stage').getBoundingClientRect(), t = document.querySelector('.d-tools').getBoundingClientRect(); const r = [...document.querySelectorAll('.adf-node')].map(e => e.getBoundingClientRect()); return Math.min(...r.map(x => x.left)) >= s.left && Math.max(...r.map(x => x.right)) <= t.left && Math.max(...r.map(x => x.bottom)) <= s.bottom && Math.min(...r.map(x => x.top)) >= s.top; })()`);
    expect(fb, 'fit shows the whole pipeline beside the controls');
    expect(await click('.d-ctl[aria-label="Show or hide the minimap"]') && await js(`document.querySelectorAll('.d-minimap rect.mm-node').length`) === await js(`document.querySelectorAll('.adf-node').length`), 'the minimap draws every card');
    await layoutChecks();
    await shot('canvas-light-1280');
});

section('drag', async () => {
    scenario = 'drag'; await open('#designer', '?theme=light');
    await click('.d-ctl[aria-label="Zoom view to fit"]'); await sleep(400);
    const view = () => js(`document.querySelector('.d-content').style.transform`);
    const v0 = await view();
    const p = await js(`(() => { const r = document.querySelector('.d-stage').getBoundingClientRect(); return { x: Math.round(r.left + 60), y: Math.round(r.bottom - 30) }; })()`);
    await mouse('mousePressed', p.x, p.y);
    for (let i = 1; i <= 5; i++) { await mouse('mouseMoved', p.x + i * 12, p.y - i * 8); }
    await mouse('mouseReleased', p.x + 60, p.y - 40); await sleep(150);
    expect((await view()) !== v0, 'dragging the canvas pans it');
    // A card moves freely; Auto align puts it back
    await click('.d-ctl[aria-label="Zoom view to fit"]'); await sleep(400);
    const at = n => js(`(() => { const e = document.querySelector('[data-node="${n}"]'); return [e.offsetLeft, e.offsetTop].join(); })()`);
    const p0 = await at('Notify_Done'), c = await centreOf('[data-node="Notify_Done"] .adf-name');
    await mouse('mousePressed', c.x, c.y);
    for (let i = 1; i <= 4; i++) { await mouse('mouseMoved', c.x, c.y - i * 10); }
    await mouse('mouseReleased', c.x, c.y - 40); await sleep(150);
    expect((await at('Notify_Done')) !== p0 && await js(`!document.querySelector('.adf-node.selected')`), 'a card is dragged to another place, without selecting it');
    expect(await click('.d-ctl[aria-label="Auto align"]') && (await at('Notify_Done')) === p0, 'Auto align puts it back');
    // A dependency: from the failure handle of one card to another card
    const cond = (from, to, k) => js(`document.querySelector('.adf-link-tools') || true`).then(() => js(`[...document.querySelectorAll('.adf-linkg.c-${k} title')].some(t => t.textContent.includes('${from}') && t.textContent.includes('${to}'))`));
    expect(!(await cond('Lookup_Order', 'Log_Failure', 'FAILED')), 'no failure path from the Lookup yet');
    await js(`document.querySelector('[data-node="Lookup_Order"]').focus()`);
    const h = await centreOf('[data-node="Lookup_Order"] .adf-handle[data-cond=FAILED]'), to = await centreOf('[data-node="Log_Failure"] .adf-name');
    await mouse('mousePressed', h.x, h.y); await mouse('mouseMoved', h.x + 30, h.y + 20); await sleep(80);
    expect(await js(`!!document.querySelector('.adf-link.drawing.c-FAILED')`), 'pulling the failure handle draws a red link');
    await mouse('mouseMoved', to.x, to.y); await sleep(80);
    expect(await js(`document.querySelector('[data-node="Log_Failure"]').classList.contains('drop')`), 'the card under the pointer is marked');
    await mouse('mouseReleased', to.x, to.y); await sleep(300);
    expect(await cond('Lookup_Order', 'Log_Failure', 'FAILED'), 'dropping it makes the dependency "On failure"');
    // A loop is refused
    await js(`document.querySelector('[data-node="Lookup_Order"]').focus()`);
    const h2 = await centreOf('[data-node="Lookup_Order"] .adf-handle[data-cond=SUCCEEDED]'), first = await centreOf('[data-node="Initialize_status"] .adf-name');
    await mouse('mousePressed', h2.x, h2.y); await mouse('mouseMoved', first.x, first.y); await mouse('mouseReleased', first.x, first.y); await sleep(200);
    expect((await text()).includes('would make a loop'), 'a dependency that would make a loop is refused, with the reason');
    // Escape gives up
    await mouse('mousePressed', h2.x, h2.y); await mouse('mouseMoved', h2.x + 40, h2.y + 60); await sleep(80);
    await key('Escape', 'Escape', 27);
    expect(await js(`!document.querySelector('.adf-link.drawing')`), 'Escape gives up the link');
    await mouse('mouseReleased', h2.x + 40, h2.y + 60);
    // An activity from the Activities pane is dropped into a container
    await js(`(() => { const box = document.querySelector('[data-node="For_each_line"] [data-cid]').getBoundingClientRect(); const dt = new DataTransfer(); const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: box.left + box.width / 2, clientY: box.top + 8 };
        [...document.querySelectorAll('.adf-group-head')].find(b => b.textContent.includes('General')).click();
        return new Promise(r => setTimeout(() => { const card = [...document.querySelectorAll('.adf-item.card')].find(b => b.textContent === 'Web'); card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); const el = document.elementFromPoint(at.clientX, at.clientY); el.dispatchEvent(new DragEvent('dragover', at)); el.dispatchEvent(new DragEvent('drop', at)); setTimeout(r, 200); }, 100)); })()`);
    expect(await js(`(() => { const a = (window.__asked || []).at(-1); return !!a && a.feedback.includes('Web'); })()`), 'dropping a Web activity asks the AI for it');
    expect(await js(`JSON.stringify(document.querySelector('[data-node="For_each_line"] .adf-panel').classList.contains('next'))`) === 'true', 'in the container it was dropped on');
});

section('canvas-look', async () => {
    scenario = 'canvas-dark'; await open('#designer', '?theme=dark'); await layoutChecks(); await shot('canvas-dark-1280');
    scenario = 'canvas-rtl'; await open('#designer', '?theme=dark&lang=ar');
    expect(await js(`document.documentElement.dir`) === 'rtl', 'the page in right-to-left');
    expect(await js(`document.querySelector('.stepper').getBoundingClientRect().left > document.querySelector('.adf-editor').getBoundingClientRect().left`), 'right-to-left: the hub bar is on the right');
    expect(await js(`(() => { const x = n => document.querySelector('[data-node="' + n + '"]').getBoundingClientRect(); const s = document.querySelector('.d-stage').getBoundingClientRect(); return x('Initialize_status').left >= s.left && x('Initialize_status').right <= s.right && x('Initialize_status').left < x('Lookup_Order').left; })()`), 'right-to-left: the pipeline still runs left to right, from the first activity');
    await layoutChecks(); await shot('canvas-rtl-1280');
    expect(await click('[data-node="Lookup_Order"]'), 'right-to-left: a card opens its configuration');
    expect(await js(`(() => { const l = document.querySelector('.cfg-form .p-label').getBoundingClientRect(); const f = document.querySelector('.cfg-form .p-editor').getBoundingClientRect(); return l.left > f.left; })()`), 'right-to-left: labels are on the right of their fields');
    await layoutChecks(); await shot('config-rtl-1280');
});

section('canvas-extras', async () => {
    // 3c-2 Search, sticky notes, the context menu, selecting several activities
    scenario = 'canvas-extras'; await open('#designer', '?theme=light');
    expect(await click('.head-search'), 'the search box in the top bar opens the search');
    expect(await js(`!!document.querySelector('.np[role=dialog]') && document.querySelectorAll('.ns-item').length >= 10`), 'every step is listed');
    await type('.ns-box input', 'notify');
    expect(await js(`document.querySelector('.ns-item .ns-name')?.textContent`) === 'Notify_Done', 'typing narrows the list; the best match is first');
    await type('.ns-box input', 'zzzz');
    expect(await js(`document.querySelectorAll('.ns-item').length === 0 && document.body.innerText.includes('No activity matches')`), 'no match says so');
    await type('.ns-box input', 'post erp');
    expect(await click('.ns-item'), 'choosing a result'); await sleep(200);
    expect(await nameField() === 'Post_To_ERP' && await js(`document.querySelector('.adf-crumb.here')?.textContent.includes('True')`), `it opens the container the activity is in, and its configuration (${await js(`document.querySelector('.adf-crumb.here')?.textContent`)})`);
    await click('.np .adf-icon-btn[aria-label="Close"]');
    await click('.adf-crumb:not(.here)');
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
    expect(await click('.note-del'), 'delete the note');
    await sleep(300);
    expect(await js(`document.querySelectorAll('.note').length === 0`), 'the note is gone');
    // Context menu
    await click('.d-ctl[aria-label="Zoom view to fit"]'); await sleep(400);
    await rightClick('[data-node="Notify_Done"] .adf-name');
    expect(await menuTexts() === 'Cut|Copy|Paste|Activate|Inactivate|Delete', `the menu of an activity (${await menuTexts()})`);
    await shot('canvas-menu-1280');
    expect(await click('.adf-menu-item', 'Inactivate'), 'inactivate'); await sleep(200);
    expect(await js(`document.querySelector('[data-node="Notify_Done"]').classList.contains('inactive')`), 'the card is drawn as inactive');
    await rightClickCanvas();
    expect(await menuTexts() === 'Add activity|Paste|Select all|Auto align', `the menu of the canvas (${await menuTexts()})`);
    await key('Escape', 'Escape', 27);
    expect(await js(`!document.querySelector('.adf-menu')`), 'Escape closes the menu');
    // Several activities: Shift + click picks, a bar offers Copy / Delete
    const shiftClick = async sel => { const c = await centreOf(sel); await mouse('mousePressed', c.x, c.y, { modifiers: 8 }); await mouse('mouseReleased', c.x, c.y, { modifiers: 8 }); await sleep(150); };
    await js(`document.querySelector('.d-stage').click()`);
    await click('.d-ctl[aria-label="Zoom view to fit"]'); await sleep(400);
    await shiftClick('[data-node="Lookup_Order"] .adf-name');
    await shiftClick('[data-node="Notify_Done"] .adf-name');
    expect(await js(`document.querySelectorAll('.node.multi').length === 2 && !!document.querySelector('.multi-bar')`), 'Shift + click picks several activities');
    expect((await js(`document.querySelector('.multi-count').textContent`)).includes('2'), 'the bar counts them');
    expect(await click('.multi-bar button', 'Delete'), 'delete the selection');
    expect(await js(`JSON.stringify((window.__removed || []).at(-1))`) === JSON.stringify({ names: ['Lookup_Order', 'Notify_Done'] }), `one call removes both (${await js(`JSON.stringify(window.__removed || [])`)})`);
    expect(await js(`!document.querySelector('.multi-bar')`), 'the selection is cleared');
    await shiftClick('[data-node="Lookup_Order"] .adf-name');
    await key('Escape', 'Escape', 27);
    expect(await js(`!document.querySelector('.multi-bar') && document.querySelectorAll('.node.multi').length === 0`), 'Escape clears the selection');
    await layoutChecks(); await shot('canvas-extras-1280');
});

section('config', async () => {
    // The configuration pane of every kind of activity
    scenario = 'config'; await open('#designer', '?theme=light');
    const codeOf = async n => { await click(`[data-node="${n}"]`); await js(`document.querySelector('[data-node="${n}"] .adf-tool[aria-label^="Show the code"]').click()`); await sleep(150); const c = await js(`document.querySelector('.adf-blade .peek-code')?.textContent ?? ''`); await key('Escape', 'Escape', 27); return c; };
    expect(await click('[data-node="Notify_Done"]'), 'a Web card opens its configuration');
    expect(await cfgTabs() === 'General|Settings|User properties', `the tabs of a Web activity (${await cfgTabs()})`);
    await cfgTab('General');
    expect(['Name', 'Description', 'Activity state', 'Timeout', 'Retry', 'Retry interval (seconds)', 'Secure output', 'Secure input'].join('|') === (await labels()).join('|'), `General, in the order of ADF Studio (${await labels()})`);
    expect(await js(`(() => { const l = document.querySelector('.cfg-form .p-label').getBoundingClientRect(); const f = document.querySelector('.cfg-form .p-editor').getBoundingClientRect(); return l.right <= f.left && Math.abs(l.top - f.top) < 12; })()`), 'labels are on the left of their fields');
    expect(/^https:\/\/learn\.microsoft\.com\/azure\/data-factory\//.test(await js(`document.querySelector('.cfg-learn')?.href ?? ''`)), 'Learn more links to the Data Factory documentation');
    expect(await click('.cfg input[aria-label="Secure input"]'), 'turn on secure input'); await sleep(200);
    expect(await js(`!!document.querySelector('[data-node="Notify_Done"] .adf-lock')`), 'the card shows the lock');
    expect(await js(`[...document.querySelectorAll('.cfg-dep-name')].map(e => e.textContent).join('|')`) === 'Until_confirmed', 'Dependencies lists the activity it waits for');
    const failed = await js(`document.querySelectorAll('.adf-linkg.c-FAILED').length`);
    expect(await click('.cfg-dep .c-FAILED input'), 'also when it has failed'); await sleep(200);
    expect(await js(`document.querySelectorAll('.adf-linkg.c-FAILED').length`) === failed + 1, 'the canvas draws the new link');
    expect(await js(`(() => { document.querySelectorAll('.cfg-radios input')[1].click(); return true; })()`), 'deactivate the activity'); await sleep(200);
    expect(await js(`document.querySelector('[data-node="Notify_Done"]').classList.contains('inactive')`) && (await labels()).includes('Mark the activity as'), 'the card is inactive, and the outcome it reports is asked for');
    await layoutChecks(); await shot('config-general-1280');
    const code = await codeOf('Notify_Done');
    expect(/"secureInput": true/.test(code) && /"FAILED"/i.test(code) && /"state": "Inactive"/.test(code) && /"onInactiveMarkAs": "Succeeded"/.test(code), 'saved the way Data Factory writes it');
    await js(`document.querySelectorAll('.cfg-radios input')[0].click()`); await sleep(250);
    expect(!/"state"|onInactiveMarkAs/.test(await codeOf('Notify_Done')), 'an active activity keeps no trace of it');

    // The tabs and fields of each type, as in ADF Studio
    const policy = 'General|', want = {
        Initialize_status: ['General|Settings|User properties', 'Settings', ['Name', 'Value']],
        Lookup_Order: [`${policy}Settings|User properties`, 'Settings', undefined],
        Check_Order_Type: ['General|Activities (3)|User properties', 'Activities', ['Expression']],
        For_each_line: ['General|Settings|Activities (1)|User properties', 'Settings', ['Sequential', 'Batch count', 'Items']],
        Until_confirmed: ['General|Settings|Activities (2)|User properties', 'Settings', undefined],
        Log_Failure: ['General|Settings|User properties', 'Settings', ['Linked service', 'Stored procedure name', 'Stored procedure parameters']],
        Fail_Run: ['General|Settings|User properties', 'Settings', ['Fail message', 'Error code']],
    };
    for (const [n, [tabs, tab, fields]] of Object.entries(want)) {
        expect(await click(`[data-node="${n}"]`), `${n} opens its configuration`);
        expect(await cfgTabs() === tabs, `${n}: ${tabs} (${await cfgTabs()})`);
        await cfgTab('General');
        const secure = !['Check_Order_Type', 'For_each_line', 'Until_confirmed', 'Fail_Run'].includes(n);
        expect((await labels()).includes('Secure input') === secure, `${n}: ${secure ? 'has' : 'has no'} secure input`);
        await cfgTab(tab);
        if (fields) { expect((await labels()).join('|') === fields.join('|'), `${n}: ${fields.join(', ')} (${await labels()})`); }
        else { expect((await labels()).length > 0, `${n}: has settings (${await labels()})`); }
    }
    // Copy: source, sink and mapping have tabs of their own; it is inside the If Condition
    await click('[data-node="Check_Order_Type"] .adf-mini-btn:not(.plus)');
    expect(await click('[data-node="Copy_B2B_Order"]') && await cfgTabs() === 'General|Source|Sink|Mapping|Settings|User properties', `the tabs of Copy data (${await cfgTabs()})`);
    await cfgTab('Source');
    expect((await labels()).join('|').startsWith('Source dataset|Source type'), `Source (${await labels()})`);
    // An expression is tinted; the builder writes one
    await click('[data-node="Post_To_ERP"]'); await cfgTab('Settings');
    expect((await labels()).join('|').startsWith('URL|Method|Body|Headers'), `Web settings, in the order of ADF Studio (${await labels()})`);
    expect(await js(`document.querySelectorAll('.cfg-body .p-dyn').length`) >= 1, 'a field with an expression is tinted');
    await js(`document.querySelector('.cfg-body .p-dynwrap textarea').focus()`); await sleep(120);
    expect(await click('.p-dynlink'), 'Add dynamic content');
    expect(await js(`document.querySelector('.adf-blade-title')?.textContent`) === 'Pipeline expression builder', 'opens the expression builder');
    await layoutChecks(); await shot('config-expression-1280');
    await click('.adf-blade .p-link', 'Clear contents');
    await click('.adf-blade .cfg-tab', 'System variables');
    expect(await click('.expr-item', 'pipeline().RunId'), 'a system variable can be inserted');
    const typed = await js(`document.querySelector('.expr-text').value`);
    expect(typed.startsWith('@'), `it starts the expression with @ (${typed})`);
    expect(await click('.adf-blade-foot button', 'OK'), 'OK'); await sleep(250);
    expect(await js(`[...document.querySelectorAll('.cfg-body .p-dynwrap textarea')].some(e => e.value === ${JSON.stringify(typed)})`), 'the expression is in the field');
    // Names
    await cfgTab('General');
    await typeAndLeave('.cfg .cfg-name', 'Send To ERP'); await sleep(200);
    expect(await js(`!!document.querySelector('[data-node="Send_To_ERP"].selected')`) && await nameField() === 'Send_To_ERP', 'renaming keeps the activity open (spaces become underscores)');
    await typeAndLeave('.cfg .cfg-name', 'Bad/Name');
    expect(await js(`!!document.querySelector('.cfg .p-error')`), 'a name with / is refused');
    // The pane itself
    const h0 = await js(`document.querySelector('.cfg').offsetHeight`);
    await js(`(() => { const d = document.querySelector('.cfg-grip'); d.focus(); d.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); })()`); await sleep(100);
    expect(await js(`document.querySelector('.cfg').offsetHeight`) > h0, 'ArrowUp on its edge makes it taller');
    expect(await click('.cfg-top button[aria-label="Collapse the pane"]') && await js(`!document.querySelector('.cfg-body')`), 'it collapses to its tabs');
    expect(await cfgTab('General') && await js(`!!document.querySelector('.cfg-body')`), 'a tab opens it again');
    // The pipeline's own parameters and variables
    await js(`document.querySelector('.d-stage').click()`); await sleep(150);
    await cfgTab('Variables');
    const rows = () => js(`document.querySelectorAll('.cfg-cell-name').length`);
    const n0 = await rows();
    expect(await click('.cfg-bar .p-link', 'New') && await rows() === n0 + 1, 'a new variable');
    await js(`[...document.querySelectorAll('.cfg-cell-name')].at(-1).id = 'newvar'`);
    await typeAndLeave('#newvar', '1bad');
    expect(await js(`document.querySelector('#newvar').classList.contains('invalid')`), 'a wrong name is marked');
    await typeAndLeave('#newvar', 'watermark');
    await click('.adf-toolbar button[aria-label="Show the pipeline code"]');
    expect(await js(`document.querySelector('.adf-blade').textContent.includes('watermark')`), 'the variable is in the pipeline');
    await key('Escape', 'Escape', 27);
    await cfgTab('Settings');
    expect((await labels()).includes('Concurrency'), 'Settings has the concurrency');
    await layoutChecks(); await shot('config-pipeline-1280');
    scenario = 'config-dark'; await open('#designer', '?theme=dark');
    await click('[data-node="Lookup_Order"]'); await cfgTab('Settings');
    await layoutChecks(); await shot('config-dark-1280');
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
    expect(await js(`!document.querySelector('.drawer') && !!document.querySelector('.page.replay') && !document.querySelector('.step[aria-current]')`), 'the session view replaces the build; the drawer goes, and no hub is current');
    expect(await js(`document.querySelector('.replay-title')?.textContent`) === 'PL_Sales_Load_Customer', 'the session view names the session');
    expect(await js(`document.querySelectorAll('.replay-canvas [data-node]').length`) > 2, 'the flow is drawn');
    expect(await js(`document.querySelectorAll('.replay-canvas .adf-tools, .replay-canvas .adf-mini-btn.plus, .replay-canvas .adf-link-hit, .replay-canvas .notes-layer').length`) === 0, 'the flow is view only: no add, delete, link or note');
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
    expect(await js(`!document.querySelector('.page.replay') && !!document.querySelector('.step[data-step=build][aria-current]')`), 'Esc goes back to the current build');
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
    await rightClickCanvas();
    expect(await click('.adf-menu-item', 'Add activity') && await click('.adf-picker-foot .adf-menu-item', 'JSON'), 'the canvas menu offers add from JSON');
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
    // 5c Factory Resources: every pipeline of the project opens on the canvas, as a tab
    scenario = 'switcher'; await open('#build', '?theme=dark');
    await click('.adf-pane-open', 'Factory Resources');
    expect(await js(`document.querySelectorAll('.fr-group:first-child .fr-item').length`) === 3, 'Factory Resources lists the project pipelines');
    expect(await js(`document.querySelector('.fr-item.on .fr-name').textContent`) === 'PL_Finance_Send_Invoice', 'the canvas pipeline is selected');
    expect(await js(`document.querySelector('.fr-item.on .fr-version').textContent === 'v2' && !!document.querySelector('.fr-item.on .fr-dot[aria-label="not saved"]')`), 'with its version and unsaved state');
    await layoutChecks();
    expect(await click('.fr-item', 'PL_Finance_Check_Status'), 'another pipeline'); await sleep(300);
    expect(await js(`document.querySelector('.fr-item.on .fr-name').textContent`) === 'PL_Finance_Check_Status', 'it opens on the canvas');
    expect(await js(`[...document.querySelectorAll('.pl-tab')].map(t => t.textContent + (t.classList.contains('on') ? '*' : '')).join('|')`) === 'PL_Finance_Send_Invoice|PL_Finance_Check_Status*', 'as a tab beside the first one');
    expect((await text()).includes('Opened DataFactory/pipeline/PL_Finance_Check_Status'), 'says which pipeline was opened');
    await layoutChecks();
    await shot('switcher-opened-1280');
    expect(await click('.pl-tab-name', 'PL_Finance_Send_Invoice') && await js(`document.querySelector('.pl-tab.on').textContent`) === 'PL_Finance_Send_Invoice', 'a tab switches back');
    expect(await click('.pl-tab-x[aria-label="Close PL_Finance_Check_Status"]') && await js(`document.querySelectorAll('.pl-tab').length`) === 1, 'a tab closes');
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
    expect(await js(`[...document.querySelectorAll('.col-head button, .adf-toolbar button, .fbar button')].every(b => { const r = b.getBoundingClientRect(); return !r.width || (r.left >= -1 && r.right <= innerWidth + 1); })`), 'every button of the bars is inside a narrow window');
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
