/**
 * Which build this is. `npm run package:personal` sets the flag in esbuild.js; every other build, and so every
 * published one, leaves it false.
 *
 * It decides one thing: whether the Claude Code engine may run on a claude.ai plan (Pro, Max, …). Anthropic does
 * not let other developers' products send requests through their users' plans
 * (https://code.claude.com/docs/en/legal-and-compliance), so a package that goes to other people must not. One
 * person running their own Claude Code with their own plan on their own machine is ordinary use of it.
 */
declare const __PERSONAL_BUILD__: boolean | undefined;

export const PERSONAL_BUILD: boolean = typeof __PERSONAL_BUILD__ !== 'undefined' && __PERSONAL_BUILD__ === true;
