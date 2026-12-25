/**
 * Why the signals of a learning run were not acted on, in the order the agent checks them (learner.ts):
 * the judge is not calibrated (JDG-06), seen too few times, seen by too few users. Settings ▸ Learning says
 * what really holds them back — changing the number of users does not help a signal that waits for something else.
 * Pure logic, shared by the host tests and the webview.
 */
import type { LearningRunView, LearningView } from './types';

export interface SignalBlocks {
    /** Judge findings that wait for a judge calibration. */
    calibration: number;
    /** Seen fewer times than the policy asks for. */
    support: number;
    /** Seen often enough, by too few users: the only ones a lower minDistinctUsers lets through. */
    users: number;
    /** Any other reason (already handled, a protected skill, too low a rate …) — written at the signal itself. */
    other: number;
}

/** Undefined when there is nothing to explain: no run, a failed run, no signals, or some were acted on. */
export function signalBlocks(run: LearningRunView | undefined, policy: LearningView['policy']): SignalBlocks | undefined {
    if (!run || run.error || !policy || !run.clusters.length || run.clusters.some(c => c.eligible)) { return undefined; }
    const calibrated = !/^not calibrated/.test(run.harness?.judgeCalibration ?? 'not calibrated');
    const out: SignalBlocks = { calibration: 0, support: 0, users: 0, other: 0 };
    for (const c of run.clusters) {
        if (c.kind === 'judge-finding' && !calibrated) { out.calibration++; }
        else if (c.support < policy.minSupport) { out.support++; }
        else if (c.distinctUsers < policy.minDistinctUsers) { out.users++; }
        else { out.other++; }
    }
    return out;
}
