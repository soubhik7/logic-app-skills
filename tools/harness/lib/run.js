'use strict';
const fs = require('fs');
const { spawn } = require('child_process');

/** Stops a program and everything it started. */
function stop(p) {
    try {
        if (process.platform === 'win32') { spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } else { process.kill(-p.pid, 'SIGKILL'); }
    } catch { /* it has just ended */ }
}

/**
 * Runs a program to its end: { code, out, ms, timedOut }.
 *   capture    return the output instead of showing it
 *   log        show the output and write it to this file too
 *   input      text for its stdin
 *   timeoutMs  stop it after this time, with everything it started
 */
function run(cmd, args, opts = {}) {
    return new Promise((resolve, reject) => {
        const t0 = Date.now();
        const piped = opts.capture || opts.log;
        const own = !!opts.timeoutMs && process.platform !== 'win32';
        const p = spawn(cmd, args, {
            cwd: opts.cwd, env: { ...process.env, ...opts.env }, shell: opts.shell === true, detached: own,
            stdio: [opts.input === undefined ? 'ignore' : 'pipe', piped ? 'pipe' : 'inherit', piped ? 'pipe' : 'inherit'],
        });
        const chunks = [];
        const file = opts.log ? fs.createWriteStream(opts.log) : undefined;
        const take = to => d => { chunks.push(d); if (file) { file.write(d); to.write(d); } };
        if (piped) { p.stdout.on('data', take(process.stdout)); p.stderr.on('data', take(process.stderr)); }
        // A program that ends without reading its input is not an error of ours.
        if (opts.input !== undefined) { p.stdin.on('error', () => undefined); p.stdin.end(opts.input); }
        let timedOut = false;
        const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; stop(p); }, opts.timeoutMs) : undefined;
        // In its own process group it does not see Ctrl+C: pass it on.
        const quit = () => { stop(p); process.exit(130); };
        if (own) { process.once('SIGINT', quit); process.once('SIGTERM', quit); }
        const end = () => { clearTimeout(timer); if (own) { process.off('SIGINT', quit); process.off('SIGTERM', quit); } if (file) { file.end(); } };
        p.on('error', e => { end(); reject(e); });
        p.on('close', code => { end(); resolve({ code: code ?? 1, out: Buffer.concat(chunks).toString('utf8'), ms: Date.now() - t0, timedOut }); });
    });
}

module.exports = { run };
