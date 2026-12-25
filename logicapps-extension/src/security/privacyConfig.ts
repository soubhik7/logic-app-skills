/**
 * The privacy settings every protection reads:
 *   logicAppBuilder.piiAllowList                values (or domains) that are kept as they are
 *   logicAppBuilder.privacy.sensitiveTerms      client / project / system names that never leave this machine
 *   logicAppBuilder.privacy.protectMyIdentity   the engineer's own name, user name, e-mail and machine name
 *                                               (read locally from the OS and git) are protected too
 */
import * as vscode from 'vscode';
import * as os from 'os';
import { execFileSync } from 'child_process';
import type { PrivacyOptions } from './protect';

/** Account names that are not a person. */
const GENERIC_USER = /^(?:root|admin|administrator|user|users|ubuntu|debian|ec2-user|azureuser|vscode|codespace|codespaces|runner|node|dev|developer|test|tester|guest|default|owner|pc|laptop|desktop|macbook|macbook-pro|macbook-air|imac|localhost|build|builder|ci|agent|vsts|azdo|jenkins|docker|app|service|system|local|home|work)$/i;
/** Given names that are also everyday words — never matched alone (the full name still is). */
const WORD_NAME = new Set('will mark bill grace hope rose max chase art sky june may april summer joy faith amber ruby pearl jade iris lily ivy dawn eve ray guy jack frank rich sunny page crystal holly robin drew gene pat sue don rob mike sam ben dean earl lane case pierce hunter cash king prince angel star river storm rain autumn winter'.split(' '));

let cached: string[] | undefined;

function gitConfig(key: string): string {
    try {
        return execFileSync('git', ['config', '--get', key], { timeout: 1500, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
    } catch {
        return '';
    }
}

/** The local user's identity values (computed once; never sent anywhere, used only to find them in text). */
export function localIdentity(): string[] {
    if (cached) { return cached; }
    const out = new Set<string>();
    const add = (v: string | undefined) => {
        const t = (v ?? '').trim();
        if (t.length >= 3 && t.length <= 80 && !GENERIC_USER.test(t) && !WORD_NAME.has(t.toLowerCase())) { out.add(t); }
    };
    let username = '';
    try { username = os.userInfo().username; } catch { /* no user info (sandbox) */ }
    add(username);
    add(os.hostname().replace(/\.(?:local|lan|home|localdomain)$/i, ''));
    const name = gitConfig('user.name');
    const email = gitConfig('user.email');
    add(name);
    if (/\s/.test(name)) { add(name.split(/\s+/)[0]); }
    if (/@/.test(email) && !/noreply/i.test(email)) { add(email); add(email.split('@')[0]); }
    cached = [...out];
    return cached;
}

export function privacyOptions(): PrivacyOptions {
    const c = vscode.workspace.getConfiguration('logicAppBuilder');
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    return {
        allowList: list(c.get('piiAllowList')),
        sensitiveTerms: list(c.get('privacy.sensitiveTerms')),
        identity: c.get<boolean>('privacy.protectMyIdentity', true) === false ? [] : localIdentity(),
    };
}
