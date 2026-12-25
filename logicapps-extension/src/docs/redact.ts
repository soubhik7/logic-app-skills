/**
 * Redaction of LLD / supporting documents before any text is sent to an AI engine.
 *
 * redactDocument() is what the builder uses: personal data (skill rule LBO-12, the same [PII:CAT-NN]
 * placeholders as skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1, of which it
 * redacts a superset), credentials ([SECRET:…]) and client-confidential values ([CONFIDENTIAL:…]).
 * The re-identification map never leaves the caller's PlaceholderVault and is never persisted.
 */
import { protectText, type PrivacyOptions } from '../security/protect';
import type { PlaceholderVault } from '../security/vault';

export interface RedactionResult {
    text: string;
    /** Count of replaced values per category (values themselves are never reported). */
    counts: Record<string, number>;
    total: number;
}

/** Personal data, credentials and client-confidential values — everything that must not leave the machine. */
export function redactDocument(input: string, privacy: PrivacyOptions = {}, vault?: PlaceholderVault): RedactionResult {
    return protectText(input, { ...privacy, vault });
}
