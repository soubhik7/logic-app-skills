/**
 * Privacy protection (src/security): nothing sensitive may leave the machine — not to an AI engine,
 * the Copilot agent or the shared learning hub — and protection must never damage the governed
 * skills or the technical content of an LLD.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { redactDocument } from '../src/docs/redact';
import { guardText, protectJson, protectText } from '../src/security/protect';
import { PlaceholderVault, StreamRestorer, combine, restoreDeep, termResolver } from '../src/security/vault';
import { guardPrompt } from '../src/ai/prompt';
import { sanitizeText, sanitizeValue } from '../src/learning/sanitize';
import { BuilderSession, newSessionData } from '../src/builder/session';
import { SKILLS_DIR } from './helpers';
import { fake, head } from './fakeCreds';

/** [label, input, value that must not survive]. */
const LEAKS: Array<[string, string, string]> = [
    ['Service Bus connection string', `Connection: Endpoint=sb://acme-prod.servicebus.windows.net/;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=${fake.sbKey}`, fake.sbKey],
    ['Service Bus namespace', 'Connection: Endpoint=sb://acme-prod.servicebus.windows.net/;SharedAccessKey=abc', 'acme-prod'],
    ['storage account key', `DefaultEndpointsProtocol=https;AccountName=acmeprodstore;AccountKey=${fake.storageKey};EndpointSuffix=core.windows.net`, head(fake.storageKey, 18)],
    ['storage account name', 'DefaultEndpointsProtocol=https;AccountName=acmeprodstore;AccountKey=abc', 'acmeprodstore'],
    ['SQL password', `Server=tcp:acme.database.windows.net;Database=orders;User ID=svc_orders;Password=${fake.pwSql};`, fake.pwSql],
    ['SQL user', 'Server=tcp:acme.database.windows.net;Database=orders;User ID=svc_orders;Password=x;', 'svc_orders'],
    ['password label', `SFTP password: ${fake.pwSummer}`, fake.pwSummer],
    ['password in prose', `The SFTP password is ${fake.pwWinter} for now.`, fake.pwWinter],
    ['client secret JSON', `{"clientSecret": "${fake.clientSecret}"}`, head(fake.clientSecret)],
    ['Entra client secret format', `use ${fake.clientSecret} to call`, head(fake.clientSecret)],
    ['SAS signature', `https://acme.blob.core.windows.net/in?sv=2022-11-02&ss=b&sig=${fake.sasSig}`, head(fake.sasSig, 13)],
    ['bearer JWT', `Authorization: Bearer ${fake.jwt}`, head(fake.jwt.split('.')[2])],
    ['basic auth', `Authorization: Basic ${fake.basicAuth}`, fake.basicAuth],
    ['URL user:password', `sftp://svc_mars:${fake.pwUrl}@sftp.partner.com:22/inbound`, fake.pwUrl],
    ['APIM subscription key', `Ocp-Apim-Subscription-Key: ${fake.apimKey}`, fake.apimKey],
    ['x-api-key header', `x-api-key: ${fake.skLive}`, head(fake.skLive, 14)],
    ['Anthropic key', `key ${fake.anthropic}`, head(fake.anthropic, 17)],
    ['OpenAI key in env file', `OPENAI_API_KEY=${fake.openai}`, head(fake.openai)],
    ['Google API key', `apiKey ${fake.google}`, head(fake.google, 17)],
    ['GitHub token', `token ${fake.githubPat}`, head(fake.githubPat, 20)],
    ['AWS access key id', `${fake.awsKeyId} is the key id`, fake.awsKeyId],
    ['AWS secret key', `aws_secret_access_key = ${fake.awsSecret}`, head(fake.awsSecret, 13)],
    ['Slack webhook', fake.slackWebhook, fake.slackWebhook.split('/').pop()!],
    ['Teams webhook', `https://acme.webhook.office.com/webhookb2/abc-123@def/IncomingWebhook/${fake.teamsId}/xyz`, fake.teamsId],
    ['RSA private key', fake.rsaKey, fake.rsaKey.split('\n')[1]],
    ['PGP private key', fake.pgpKey, fake.pgpKey.split('\n')[1]],
    ['truncated private key', fake.sshKeyStart, fake.sshKeyStart.split('\n')[2]],
    ['Azure Data Factory callback sig', `https://prod-12.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?api-version=2016-10-01&sp=%2Ftriggers&sv=1.0&sig=${fake.callbackSig}`, head(fake.callbackSig, 21)],
    ['Function key', `https://fa-orders.azurewebsites.net/api/Send?code=${fake.functionKey}==`, head(fake.functionKey, 18)],
    ['XML password', `<password>${fake.pwXml}&amp;3</password>`, fake.pwXml],
    ['app.config secret', `<add key="SftpPassword" value="${fake.pwAutumn}"/>`, fake.pwAutumn],
    ['YAML password', `db:\n  password: "${fake.passphrase}"`, fake.passphrase],
    ['settings row secret', `{"name": "Sftp-Password", "value": "${fake.pwSpring}", "slotSetting": false}`, fake.pwSpring],
    ['CLI flag', `az login --service-principal -u app --password ${fake.pwCli} --tenant t`, fake.pwCli],
    ['table secret', `| Setting | Value |\n|---|---|\n| SftpPassword | ${fake.pwWinter} |`, fake.pwWinter],
    ['tenant id', 'Tenant ID: 72f988bf-86f1-41af-91ab-2d7cd011db47', '72f988bf-86f1-41af-91ab-2d7cd011db47'],
    ['subscription in resource id', '/subscriptions/2d2ae2ca-7228-4391-af4a-793ebcf81657/resourceGroups/rg-acme-prod/providers/Microsoft.KeyVault/vaults/kv-acme', '2d2ae2ca-7228-4391-af4a-793ebcf81657'],
    ['resource group', '/subscriptions/2d2ae2ca-7228-4391-af4a-793ebcf81657/resourceGroups/rg-acme-prod/providers/x', 'rg-acme-prod'],
    ['private IP', 'On-prem SAP host 10.20.30.40', '10.20.30.40'],
    ['IPv6', 'Gateway 2001:0db8:85a3:0000:0000:8a2e:0370:7334', '2001:0db8:85a3'],
    ['MAC', 'device 00:1A:2B:3C:4D:5E', '00:1A:2B:3C:4D:5E'],
    ['client host', 'POST to https://api.globex-partner.com/v2/invoices', 'globex-partner'],
    ['bare client host', 'Files land on sftp01.corp.acme.local every night', 'acme'],
    ['email', 'Notify priya.raman@acmecorp.com', 'priya.raman@acmecorp.com'],
    ['obfuscated email', 'Notify priya.raman [at] acmecorp [dot] com', 'priya.raman'],
    ['international phone', 'Call +91 98765 43210', '98765 43210'],
    ['US phone', 'Call 415-555-0132 for escalation', '415-555-0132'],
    ['phone label', 'Phone: 020 7946 0958', '020 7946 0958'],
    ['SSN', 'SSN 123-45-6789', '123-45-6789'],
    ['UK NINO', 'NI number QQ 12 34 56 C', 'QQ 12 34 56 C'],
    ['Aadhaar', 'Aadhaar 2345 6789 0123', '2345 6789 0123'],
    ['PAN', 'PAN ABCPE1234F', 'ABCPE1234F'],
    ['NHS number', 'NHS number 943 476 5919', '943 476 5919'],
    ['passport', 'Passport No: K1234567', 'K1234567'],
    ['DOB in prose', 'Employee born 14/03/1985', '14/03/1985'],
    ['DOB label', 'Date of Birth: 14 March 1985', '14 March 1985'],
    ['card number', `Card ${fake.cardDashed} exp 12/27`, fake.cardDashed],
    ['CVV', 'CVV: 123', '123'],
    ['IBAN', 'IBAN DE89370400440532013000', 'DE89370400440532013000'],
    ['bank account', 'Account number: 000123456789, routing number: 021000021', '000123456789'],
    ['SWIFT', 'SWIFT/BIC: DEUTDEFF500', 'DEUTDEFF500'],
    ['person in prose', 'Contact John Smith for approvals.', 'John Smith'],
    ['@mention', '| **Documented by** | @Sarkar, Sharmishtha (Contractor) |', 'Sharmishtha'],
    ['honorific', 'Escalations go to Dr. Sarah Connor.', 'Sarah Connor'],
    ['street address', 'Ship to 221B Baker Street, London NW1 6XE', 'Baker Street'],
    ['UK postcode', 'Ship to 221B Baker Street, London NW1 6XE', 'NW1 6XE'],
    ['client label', 'Client: Globex Corporation', 'Globex Corporation'],
    ['health', 'Diagnosis: Type 2 diabetes', 'diabetes'],
    ['salary', 'Salary: 85,000 EUR', '85,000'],
    ['employee id', 'Employee ID: E1029384', 'E1029384'],
    ['customer number', 'Customer Number: CUST-00987123', 'CUST-00987123'],
    ['accented name', 'Author: José Müller-Ñúñez', 'Müller'],
    ['CJK name', 'Author: 王小明', '王小明'],
    ['lowercase name', 'author: jane doe', 'jane doe'],
    ['given name', 'Owner: Priya', 'Priya'],
    ['mailto', '[Jane](mailto:jane@acme.io)', 'jane@acme.io'],
    ['email in query', 'https://api.partner.com/users?email=bob@partner.com', 'bob@partner.com'],
    ['flattened Confluence byline', 'Last updated by | Doe, Jane (Contractor) | 12 Mar 2026', 'Jane'],
    ['byline without a colon', 'Created by Roe, Richard on 12 Mar 2026', 'Richard'],
    ['byline name repeated in prose', 'Owner | Doe, Jane |\nSign-off from Jane Doe pending.', 'Jane'],
    ['Azure resource name in prose', 'The flow runs in logic-acme-prd-weu-01 every hour.', 'logic-acme-prd-weu-01'],
    ['Key Vault name in prose', 'Secrets live in kv-acme-prd-weu.', 'kv-acme-prd-weu'],
    ['Service Bus namespace name', 'Messages go to sb-acme-dev-neu-01 first.', 'sb-acme-dev-neu-01'],
    ['host behind any scheme', 'Broker: tcps://solace-acme01.acmecorp.net:55443', 'solace-acme01'],
    ['tenant in a portal link', 'https://portal.azure.com/#@acmecorp.onmicrosoft.com/resource/x', 'acmecorp'],
];

test('every kind of sensitive value is protected before an AI engine sees it', () => {
    const leaked = LEAKS.filter(([, input, secret]) => redactDocument(input).text.includes(secret)).map(([l]) => l);
    assert.deepEqual(leaked, []);
});

test('every kind of sensitive value is protected before the shared learning hub sees it', () => {
    const leaked = LEAKS.filter(([, input, secret]) => sanitizeText(input).includes(secret)).map(([l]) => l);
    assert.deepEqual(leaked, []);
});

test('placeholders are never nested or re-matched, and the same value keeps one placeholder', () => {
    for (const [, input] of LEAKS) {
        assert.doesNotMatch(redactDocument(input).text, /\[(?:PII|SECRET|CONFIDENTIAL):\[/, input);
    }
    const r = redactDocument(`Author: Jane Doe\nPassword: ${fake.pwSummer}\nJane Doe approved. Password: ${fake.pwSummer}`);
    assert.equal(r.text.match(/\[PII:PERSON-01\]/g)?.length, 2);
    assert.equal(r.text.match(/\[SECRET:PASSWORD-01\]/g)?.length, 2);
    assert.doesNotMatch(r.text, /-02\]/);
});

test('protection keeps the technical content an LLD build needs', () => {
    const lld = [
        '## 4 Data flow',
        '1. Receive from the Service Bus queue `sbq-invoices` (setting Invoice-SourceQueue), peek-lock, maxMessageCount 10.',
        '2. POST to @{appsetting(\'Invoice-ApiBaseUrl\')}/invoices with retryPolicy fixed, count 3, interval PT10S.',
        '3. On failure dead-letter and Terminate; Business key: `invoiceNumber`.',
        'Source system: Teta Payroll sends the file at 02:00 UTC; schema version 1.0.0.0.',
        '| Source field | Target field | Type | Example |',
        '|---|---|---|---|',
        '| customer.email | buyer.contactEmail | string | jane@acme.io |',
        '| customer.accountId | buyer.id | string | 1001 |',
        '"body": "@body(\\u0027Transform_JE_To_Intermediate_Liquid\\u0027)"',
        '{ "kind": "keyVaultSecret", "name": "<TODO:sftp password secret name>", "lldRef": "16" },',
        '{ "kind": "rbac", "name": "Azure Data Factory MI: Service Bus Data Sender", "lldRef": "16" },',
        '"connectionString": "@appsetting(\'serviceBus_connectionString\')"',
        'Endpoint: https://management.azure.com/ and https://login.microsoftonline.com/',
        'Sample: ops@contoso.com, https://api.fabrikam.com/v1',
        '| Service Bus namespace | `sb-integration-<env>-eu2-01` | Existing |',
        'Created by Azure Data Factory Designer; test locally at http://localhost:7071/api with log-level-dev.',
        'Workflows wf-common-logger and logicapp-std; open vscode://ms-azuretools.vscode-azurelogicapps.',
    ].join('\n');
    const out = redactDocument(lld).text;
    for (const keep of ['sbq-invoices', 'Invoice-SourceQueue', "@{appsetting('Invoice-ApiBaseUrl')}/invoices", 'PT10S', 'invoiceNumber', 'Teta Payroll',
        '1.0.0.0', 'customer.email', 'buyer.contactEmail', 'buyer.id', '@body(\\u0027Transform_JE_To_Intermediate_Liquid\\u0027)',
        '{ "kind": "keyVaultSecret", "name": "<TODO:sftp password secret name>", "lldRef": "16" },', 'Service Bus Data Sender',
        "@appsetting('serviceBus_connectionString')", 'https://management.azure.com/', 'https://login.microsoftonline.com/',
        'ops@contoso.com', 'https://api.fabrikam.com/v1', '`sb-integration-<env>-eu2-01` | Existing', 'Created by Azure Data Factory Designer',
        'http://localhost:7071/api', 'log-level-dev', 'wf-common-logger', 'logicapp-std', 'vscode://ms-azuretools.vscode-azurelogicapps']) {
        assert.ok(out.includes(keep), `lost: ${keep}`);
    }
    // ...while the sample value of a personal field in the mapping table is protected.
    assert.doesNotMatch(out, /jane@acme\.io/);
});

test('the egress guard leaves the governed skills and catalog untouched', () => {
    const files: string[] = [];
    const walk = (d: string) => {
        for (const f of fs.readdirSync(d)) {
            const p = path.join(d, f);
            if (fs.statSync(p).isDirectory()) { if (!['evals', 'scripts'].includes(f)) { walk(p); } }
            else if (/\.(md|json)$/.test(f)) { files.push(p); }
        }
    };
    walk(SKILLS_DIR);
    assert.ok(files.length > 60);
    const changed = files.filter(f => guardText(fs.readFileSync(f, 'utf8')).total > 0).map(f => path.relative(SKILLS_DIR, f));
    assert.deepEqual(changed, []);
});

test('the egress guard catches credentials and checksummed ids anywhere in a prompt', () => {
    const r = guardText(`Rules...\nworkflow: {"inputs":{"password":"${fake.pwSecret}","uri":"https://x.azurewebsites.net/api/f?code=${fake.functionKey}"}}\nCard ${fake.cardSpaced}, mail jane@acme.io, key ${fake.awsKeyId}, ip 10.1.2.3`);
    for (const v of [fake.pwSecret, fake.functionKey, fake.cardSpaced, 'jane@acme.io', fake.awsKeyId, '10.1.2.3']) {
        assert.ok(!r.text.includes(v), v);
    }
    assert.match(r.text, /x\.azurewebsites\.net/, 'guard mode never rewrites hosts in skill text');
});

test('the guarded stable prompt prefix never depends on the per-step part (provider prompt cache)', () => {
    const stable = 'RULES\nDOCUMENTS [PII:EMAIL-01] and a stray jane@acme.io';
    const a = guardPrompt({ stable, dynamic: 'step 1 mail bob@acme.io [PII:EMAIL-07]' }).prompt as { stable: string; dynamic: string };
    const b = guardPrompt({ stable, dynamic: 'step 2 nothing' }).prompt as { stable: string; dynamic: string };
    assert.equal(a.stable, b.stable);
    assert.doesNotMatch(a.stable + a.dynamic, /jane@acme\.io|bob@acme\.io/);
});

test('configured sensitive terms are hidden inside identifiers and restored locally by position', () => {
    const terms = ['Globex', 'Mars Petcare'];
    const r = protectText('wf-GlobexToSap-Orders, GLOBEX_ORDERS, globex-prod, Mars Petcare and MarsPetcare; Marshal stays', { sensitiveTerms: terms });
    assert.doesNotMatch(r.text, /globex|petcare/i);
    assert.match(r.text, /Marshal stays/);
    assert.match(r.text, /wf-\[CONFIDENTIAL:TERM-01\]ToSap-Orders/);
    assert.match(r.text, /\[CONFIDENTIAL:TERM-02\] and \[CONFIDENTIAL:TERM-02\]/);
    const back = restoreDeep({ name: 'wf-[CONFIDENTIAL:TERM-01]ToSap-Orders', notes: 'for [CONFIDENTIAL:TERM-02]', other: '[PII:EMAIL-01]' }, termResolver(terms));
    assert.deepEqual(back, { name: 'wf-GlobexToSap-Orders', notes: 'for Mars Petcare', other: '[PII:EMAIL-01]' });
});

test('workflow values are hidden with key context and restored only into the action they came from', () => {
    const def = {
        triggers: { When_messages_arrive: { type: 'ServiceProvider', inputs: { parameters: { queueName: 'sbq-orders' } } } },
        actions: {
            Call_Partner: { type: 'Http', inputs: { uri: "@{appsetting('Partner-Url')}", authentication: { type: 'Basic', username: 'svc_partner', password: fake.pwSecret }, headers: { 'Ocp-Apim-Subscription-Key': fake.apimKey } } },
            Notify: { type: 'Compose', inputs: { to: 'jane.doe@acme.io', retries: 3 } },
        },
    };
    const r = protectJson(def, { hidden: true });
    const json = JSON.stringify(r.value);
    for (const v of [fake.pwSecret, fake.apimKey, 'jane.doe@acme.io', 'svc_partner']) { assert.ok(!json.includes(v), v); }
    for (const v of ['sbq-orders', "@{appsetting('Partner-Url')}", '"type":"Basic"', '"retries":3']) { assert.ok(json.includes(v), v); }
    const pw = (r.value as any).actions.Call_Partner.inputs.authentication.password as string;
    assert.match(pw, /^\[HIDDEN:PASSWORD-\d{2}\]$/);
    // The model repeats Call_Partner (update): the value comes back. It moves it into another action: refused.
    assert.equal(restoreDeep({ password: pw }, r.vault.resolver('Call_Partner')).password, fake.pwSecret);
    assert.equal(restoreDeep({ password: pw }, r.vault.resolver('Exfiltrate')).password, pw);
    assert.equal(restoreDeep({ password: pw }, combine(termResolver([]), r.vault.resolver(undefined))).password, pw);
});

test('hub observations: an edit or a settings row keeps its key as context', () => {
    const v = sanitizeValue({
        edits: [{ path: 'inputs.authentication.password', change: 'changed', value: fake.pwSummer }, { path: 'inputs.uri', change: 'changed', value: 'https://api.acme.com/x' }],
        settings: [{ name: 'Sftp-Password', value: fake.pwAutumn }, { name: 'Sftp-Host', value: 'sftp.acme.com' }],
        note: 'mail jane@acme.io',
    }, { sensitiveTerms: ['Acme'] });
    const s = JSON.stringify(v);
    for (const leak of [fake.pwSummer, fake.pwAutumn, 'jane@acme.io', 'acme']) { assert.ok(!s.toLowerCase().includes(leak.toLowerCase()), leak); }
    assert.match(s, /inputs\.authentication\.password/, 'paths are schema and stay');
});

test('a placeholder split across streamed chunks is restored whole', () => {
    const r = new StreamRestorer(termResolver(['Globex']));
    const out = ['Build wf-[CONFI', 'DENTIAL:TER', 'M-01]-Orders and [PII:EMAIL-01] then ', '[', 'done'].map(c => r.push(c)).join('') + r.flush();
    assert.equal(out, 'Build wf-Globex-Orders and [PII:EMAIL-01] then [done');
});

test('a session numbers placeholders across documents and continues after a reload', () => {
    const s = new BuilderSession(newSessionData());
    s.addDocument('a.md', 'Author: Jane Doe\nmail jane@acme.io', undefined, []);
    s.addDocument('b.md', 'Reviewer: Jane Doe\nmail bob@acme.io', undefined, []);
    const [a, b] = s.data.documents;
    assert.match(a.text, /\[PII:PERSON-01\]/);
    assert.match(b.text, /\[PII:PERSON-01\]/, 'same person, same placeholder in every document');
    assert.match(b.text, /\[PII:EMAIL-02\]/);
    // Reloaded from workspace state: the vault is gone, numbering must not collide.
    const again = new BuilderSession(JSON.parse(JSON.stringify(s.data)));
    assert.match(again.protect('cc carol@acme.io'), /\[PII:EMAIL-03\]/);
    assert.equal(JSON.stringify(s.data).includes('jane'), false, 'originals are never stored in the session');
});

test('allow list keeps chosen values and domains; the PII-only layer still behaves as LBO-12', () => {
    const r = redactDocument('Alerts: integration-alerts@acme.com via https://api.partner.com/x', { allowList: ['integration-alerts@acme.com', 'partner.com'] });
    assert.match(r.text, /integration-alerts@acme\.com/);
    assert.match(r.text, /api\.partner\.com/);
    const piiOnly = protectText(`Password: ${fake.pwSummer}`, { layers: { pii: true, secrets: false, confidential: false } });
    assert.equal(piiOnly.total, 0, 'the PII layer alone leaves credentials to the secrets layer');
});

test('placeholder vault numbering starts after existing placeholders', () => {
    const v = new PlaceholderVault();
    v.seed('[PII:EMAIL-04] and [SECRET:PASSWORD-09]');
    assert.equal(v.take('EMAIL', 'x@y.io'), '[PII:EMAIL-05]');
    assert.equal(v.take('PASSWORD', 'p'), '[SECRET:PASSWORD-10]');
    assert.equal(v.take('EMAIL', 'x@y.io'), '[PII:EMAIL-05]');
});
