/** Token tracker number formatting: dollars down to fractions of a cent, compact token counts. */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { usd, usdSaved, usdSpent, compact, rate, spentTokens } from '../webview-ui-src/src/format';

test('dollars keep fractions of a cent: a single cheap call never shows as $0', () => {
    assert.equal(usd(0), '$0');
    assert.equal(usd(undefined), '—');
    assert.equal(usd(Number.NaN), '—');
    assert.equal(usd(0.0518), '$0.0518');
    assert.equal(usd(0.0001), '$0.0001');
    assert.equal(usd(0.00042), '$0.0004');
    assert.equal(usd(0.004236), '$0.0042');
    assert.equal(usd(0.5), '$0.5000');
    assert.equal(usd(0.000012), '$0.000012');
    assert.equal(usd(0.00009), '$0.000090');
    assert.equal(usd(0.0000015), '$0.0000015');
    assert.equal(usd(0.0000004), '<$0.000001');
    assert.equal(usd(1), '$1.00');
    assert.equal(usd(12.345), '$12.35');
    assert.equal(usd(1234.5), '$1,234.50');
    // One Claude Haiku 5.5 call: 3,000 prompt tokens at $0.10 per 1M + 400 output at $0.50 per 1M.
    assert.equal(usd((3000 * 0.1 + 400 * 0.5) / 1e6), '$0.0005');
    // A cached recommend prefix read on Claude Opus 5.5: 10,000 tokens at $0.20 per 1M.
    assert.equal(usd((10_000 * 0.2) / 1e6), '$0.0020');
});

test('what a learning run cost: the reported tokens, or an estimate marked as one', () => {
    assert.equal(spentTokens({ promptChars: 71_800, inputTokens: 17_950, outputTokens: 1_460 }), '19K');
    assert.equal(spentTokens({ promptChars: 24_000 }), '≈6K');
});

test('token counts and per-1M prices', () => {
    assert.deepEqual([compact(999), compact(1500), compact(16_000), compact(1_000_000), compact(1_250_000)], ['999', '1.5K', '16K', '1M', '1.25M']);
    assert.deepEqual([rate(4), rate(0.2), rate(0.025)], ['4', '0.20', '0.025']);
});

test('the spent dollars never claim more than is known', () => {
    assert.equal(usdSpent(0.0518, 0), '$0.0518', 'every call priced: the plain amount');
    assert.equal(usdSpent(0, 0), '$0', 'priced and really free');
    assert.equal(usdSpent(0, 20), '—', 'nothing priced: not "$0"');
    assert.equal(usdSpent(0.5, 2), '≥ $0.5000', 'some calls unpriced: a lower bound');
});

test('the saved dollars are shown only when a saving was priced', () => {
    assert.equal(usdSaved(0, 23), undefined, 'hits with no price: no "$0 saved"');
    assert.equal(usdSaved(0, 0), undefined, 'older records without the unpriced count');
    assert.equal(usdSaved(0.31, 0), '$0.3100');
    assert.equal(usdSaved(0.31, 2), '≥ $0.3100', 'some hits unpriced: a lower bound');
});
