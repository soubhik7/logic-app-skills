import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { protectText } from '../src/security/protect';

/** The personal-data layer alone (LBO-12). */
const redactPii = (input: string, allowList: string[] = []) => protectText(input, { allowList, layers: { pii: true, secrets: false, confidential: false } });

test('redacts e-mail and phone in free text, keeps fictional domains', () => {
    const r = redactPii('Contact ops at jane.real@acme-corp.com or +44 20 7946 0958. Sample: test@example.com');
    assert.match(r.text, /\[PII:EMAIL-01\]/);
    assert.match(r.text, /\[PII:PHONE-01\]/);
    assert.match(r.text, /test@example\.com/);
    assert.equal(r.counts.EMAIL, 1);
});

test('redacts person names on label lines and propagates them', () => {
    const r = redactPii('**Author:** Jane Doe\n\nJane Doe approved the flow.');
    assert.doesNotMatch(r.text, /Jane Doe/);
    assert.equal(r.text.match(/\[PII:PERSON-01\]/g)?.length, 2);
});

test('does not treat teams or placeholders as people', () => {
    const r = redactPii('Owner: Integration Team\nReviewer: TBD\nContact: <TODO:name>');
    assert.equal(r.total, 0);
    assert.match(r.text, /Integration Team/);
});

test('redacts personal columns in markdown tables', () => {
    const md = '| Role | Name | Email |\n|---|---|---|\n| Architect | John Smith | john.smith@corp.io |';
    const r = redactPii(md);
    assert.doesNotMatch(r.text, /John Smith|john\.smith@corp\.io/);
    assert.match(r.text, /Architect/);
});

test('validates IBAN and card numbers before redacting', () => {
    const r = redactPii('IBAN GB82 WEST 1234 5698 7654 32, card 4111 1111 1111 1111, order 1234567890123');
    assert.equal(r.counts.BANK, 1);
    assert.equal(r.counts.CARD, 1);
    assert.match(r.text, /order 1234567890123/);
});

test('allow list keeps functional values', () => {
    const r = redactPii('Alerts go to integration-alerts@acme-corp.com', ['integration-alerts@acme-corp.com']);
    assert.equal(r.total, 0);
});

test('JSON keys with personal data are redacted, technical keys are not', () => {
    const r = redactPii('{"email": "a.b@corp.io", "queueName": "sbq-orders"}');
    assert.match(r.text, /"email": "\[PII:EMAIL-01\]"/);
    assert.match(r.text, /sbq-orders/);
});

test('bare "name:" label with a lowercase person name and a keyed card number are redacted', () => {
    const r = redactPii('Message gets sent to DLQ for reprocessing later.\n\nname: amit kumar\ncard number : 1234555\n\nAmit Kumar raised the request.');
    assert.doesNotMatch(r.text, /amit kumar|Amit Kumar|1234555/);
    assert.match(r.text, /name: \[PII:PERSON-01\]/);
    assert.match(r.text, /card number : \[PII:CARD-01\]/);
    assert.match(r.text, /\[PII:PERSON-01\] raised the request\./);
    assert.equal(r.counts.PERSON, 2);
    assert.equal(r.counts.CARD, 1);
});

test('bare "name:" labels that name workflows, queues or interfaces are kept', () => {
    const md = 'Name: Inspection Lot Request\nname: sbq-orders\nName: LA-S4-LIMS-InspectionLotReq\nname: order sync';
    const r = redactPii(md);
    assert.equal(r.total, 0);
    // "name" in JSON stays technical when the value is not a person ("Order Sync", an action name)…
    assert.equal(redactPii('{"name": "Order Sync"}').total, 0);
    assert.equal(redactPii('{"name": "Initialize_Variables"}').total, 0);
    // …but a known given name with a surname is a person wherever it is (privacy review 2026-12-21).
    assert.equal(redactPii('{"name": "Jane Doe"}').counts.PERSON, 1);
});

test('keyed card fields that describe the format, not a number, are kept', () => {
    const r = redactPii('Card number: string(16)\nCredit card: 16 digits, masked\nCard number: 4111-1111-1111-1111');
    assert.match(r.text, /string\(16\)/);
    assert.match(r.text, /16 digits, masked/);
    assert.equal(r.counts.CARD, 1);
});

test('capitalised names do not propagate into lowercase prose', () => {
    const r = redactPii('Approver: Will Grant\n\nThe gateway will grant access to Will Grant.');
    assert.match(r.text, /The gateway will grant access to \[PII:PERSON-01\]\./);
});

test('key/value table rows (document control) are redacted, with or without a |---| line', () => {
    const md = '| Item | Value |\n|---|---|\n| Author | Priya Raman |\n| Reviewer | Daniel Okafor |\n| Status | Approved |\n\nPriya Raman signed off.';
    const r = redactPii(md);
    assert.doesNotMatch(r.text, /Priya Raman|Daniel Okafor/);
    assert.match(r.text, /\| Status \| Approved \|/);
    assert.equal(r.counts.PERSON, 3);
    // Rows extracted from .docx have no separator line and a trailing "| ".
    const docx = '| Author | Marcus Lindqvist | \n| Version | 0.4 | ';
    assert.doesNotMatch(redactPii(docx).text, /Marcus Lindqvist/);
});
