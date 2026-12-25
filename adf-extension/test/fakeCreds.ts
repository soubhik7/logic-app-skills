/**
 * Fake credentials for the privacy tests.
 *
 * The privacy tests must feed credential-shaped values to the protection engine and check that none
 * survives. A secret scanner cannot tell such a fixture from a leak, so no credential-shaped literal
 * is committed: every value is generated here, at run time, from a fixed seed (the same values on
 * every run, none of them real). Only the *format* of each credential is written down.
 */

function mulberry32(seed: number): () => number {
    let a = seed;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const next = mulberry32(0x5eed1);
const UP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOW = 'abcdefghijklmnopqrstuvwxyz';
const DIG = '0123456789';
const ALNUM = UP + LOW + DIG;

function chars(n: number, set: string): string {
    let s = '';
    for (let i = 0; i < n; i++) { s += set[Math.floor(next() * set.length)]; }
    return s;
}

/** A password with every character class, e.g. "Qkzwpe#4821". */
function password(symbol = '#'): string {
    return UP[Math.floor(next() * UP.length)] + chars(5, LOW) + symbol + chars(4, DIG);
}

function b64url(s: string): string {
    return Buffer.from(s).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/** A Luhn-valid 16-digit card number. */
function cardDigits(): string {
    const d = '4' + chars(14, DIG);
    let sum = 0;
    for (let i = 0; i < 15; i++) {
        let n = Number(d[14 - i]);
        if (i % 2 === 0) { n *= 2; if (n > 9) { n -= 9; } }
        sum += n;
    }
    return d + String((10 - (sum % 10)) % 10);
}

/** A PEM block of the given kind ("RSA PRIVATE KEY") around a random body; `closed: false` cuts it off after the body. */
function pem(kind: string, body: string, closed = true): string {
    return `-----BEGIN ${kind}-----\n${body}` + (closed ? `\n-----END ${kind}-----` : '');
}

const card = cardDigits();
const pwSummer = password('!');
const pwWinter = password('#');
const pwAutumn = password('!');
const pwSpring = password('@');
const pwCli = password('@');
const pwSecret = password('!');
const pwSql = password('@');
const pwUrl = chars(1, UP) + chars(7, LOW) + chars(2, DIG);
const pwXml = chars(1, UP) + chars(6, LOW) + chars(2, DIG);
/** A spoken-style password with a digit inside the word and digits at the end, e.g. "Abcdef1ghij23". */
const apiPw = chars(1, UP) + chars(5, LOW) + chars(1, DIG) + chars(4, LOW) + chars(2, DIG);

export const fake = {
    /** Service Bus / storage / signing keys */
    sbKey: chars(43, ALNUM + '+/') + '=',
    storageKey: chars(86, ALNUM + '+/') + '==',
    sasSig: chars(43, ALNUM) + '%3D',
    callbackSig: chars(40, ALNUM + '-_'),
    functionKey: chars(21, ALNUM),
    apimKey: chars(32, '0123456789abcdef'),
    /** Passwords */
    pwSummer, pwWinter, pwAutumn, pwSpring, pwCli, pwSecret, pwSql, pwUrl, pwXml, apiPw,
    passphrase: chars(7, LOW) + '-' + chars(5, LOW) + '-' + chars(6, LOW),
    basicAuth: Buffer.from(`svc_orders:${pwSecret}`).toString('base64'),
    /** Provider tokens */
    clientSecret: '8Q~' + chars(34, ALNUM + '._-~'),
    jwt: `${b64url('{"alg":"RS256","typ":"JWT"}')}.${b64url('{"sub":"1234567890"}')}.${chars(43, ALNUM + '-_')}`,
    skLive: 'sk_live_' + chars(24, ALNUM),
    anthropic: 'sk-ant-api03-' + chars(48, ALNUM + '-_'),
    openai: 'sk-proj-' + chars(48, ALNUM),
    google: 'AIzaSy' + chars(33, ALNUM + '-_'),
    githubPat: 'github_pat_' + chars(22, ALNUM) + '_' + chars(40, LOW + DIG),
    awsKeyId: 'AKIA' + chars(16, UP + DIG),
    awsSecret: chars(40, ALNUM + '+/'),
    slackWebhook: `https://hooks.slack.com/services/T${chars(8, UP + DIG)}/B${chars(8, UP + DIG)}/${chars(24, ALNUM)}`,
    teamsId: chars(8, '0123456789abcdef'),
    /** Private keys: only the format is written down */
    rsaKey: pem('RSA PRIVATE KEY', chars(20, ALNUM)),
    pgpKey: pem('PGP PRIVATE KEY BLOCK', chars(14, ALNUM)),
    sshKeyStart: 'key:\n' + pem('OPENSSH PRIVATE KEY', chars(32, ALNUM), false),
    /** Card number, plain, dashed and spaced */
    card,
    cardDashed: card.replace(/(\d{4})(?=\d)/g, '$1-'),
    cardSpaced: card.replace(/(\d{4})(?=\d)/g, '$1 '),
    /** GitHub SAML SSO authorisation request id (keep new values last: earlier ones must not change). */
    ssoRequest: chars(40, UP + DIG),
};

/** The part of a value that must not survive protection (a long prefix is enough to prove it). */
export const head = (v: string, n = 12): string => v.slice(0, n);
