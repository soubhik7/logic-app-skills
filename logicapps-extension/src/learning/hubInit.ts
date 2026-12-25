/**
 * Creates a folder skills hub (the layout of the central skills repo + learning/) from
 * the skills and eval seed bundled with the extension, or from a full skills repo checkout.
 */
import * as fs from 'fs';
import * as path from 'path';
import { copyTree, listFiles, writeFileAtomic } from './fsutil';
import { writeCatalogIndex, writeManifest } from './derived';
import { BUILDER, CATALOG_SKILL } from './domain';
import { DEFAULT_POLICY } from './types';

export const HUB_README = `# Skills hub — learning area

This folder is a shared skills hub for the ${BUILDER} extension. Every client reads
its skills from here (a read-only, hash-verified copy) and sends sanitised observations of how the
recommendations were used. The learning agent turns repeated signals from several users into skill
changes, and publishes a new version only when every eval passes.

- policy.json — learning policy (owned by the skill owners: approval mode, thresholds, protected skills)
- observations/ — sanitised observation batches (no document text, secrets, URLs or personal data)
- proposals/ — every proposal the agent made, with its evidence and eval-gate results
- releases/ — learned releases, with the previous content of every changed file (rollback)
- runs/, state.json, lease.json — learning runs and bookkeeping

Do not edit skills/ by hand: clients only accept content published with a matching skills-manifest.json.
`;

export function isHub(dir: string): boolean {
    return fs.existsSync(path.join(dir, 'skills', CATALOG_SKILL, 'assets', 'index.json'));
}

/**
 * @param skillsDir  a skills folder (contains the catalog skill)
 * @param seedDir    the bundled hub-seed (skill-evals/, evals/, VERSION, CHANGELOG.md, docs/) — optional
 */
export function initFolderHub(target: string, skillsDir: string, seedDir?: string): { created: boolean; files: number } {
    if (isHub(target)) {
        if (!fs.existsSync(path.join(target, 'learning', 'policy.json'))) {
            writeFileAtomic(path.join(target, 'learning', 'policy.json'), JSON.stringify(DEFAULT_POLICY, null, 2) + '\n');
            writeFileAtomic(path.join(target, 'learning', 'README.md'), HUB_README);
        }
        return { created: false, files: 0 };
    }
    if (fs.existsSync(target) && fs.readdirSync(target).filter(n => !n.startsWith('.')).length) {
        throw new Error(`${target} is not empty — pick an empty folder (or an existing skills hub)`);
    }
    fs.mkdirSync(target, { recursive: true });
    let files = copyTree(skillsDir, path.join(target, 'skills'), rel => /(^|\/)evals\//.test(rel));
    if (seedDir && fs.existsSync(seedDir)) {
        const se = path.join(seedDir, 'skill-evals');
        if (fs.existsSync(se)) {
            for (const skill of fs.readdirSync(se)) {
                if (fs.existsSync(path.join(target, 'skills', skill))) { files += copyTree(path.join(se, skill), path.join(target, 'skills', skill, 'evals')); }
            }
        }
        files += copyTree(path.join(seedDir, 'evals'), path.join(target, 'evals'));
        files += copyTree(path.join(seedDir, 'tests'), path.join(target, 'tests'));
        for (const f of ['VERSION', 'CHANGELOG.md', 'docs/governance/AUDIT-LOG.md']) {
            const from = path.join(seedDir, ...f.split('/'));
            if (fs.existsSync(from)) { writeFileAtomic(path.join(target, ...f.split('/')), fs.readFileSync(from)); files++; }
        }
    } else {
        // Skills-only source (no evals): still a valid hub; the gate then runs lint, security and golden checks only.
        const repo = path.dirname(skillsDir);
        if (fs.existsSync(path.join(repo, 'VERSION'))) { writeFileAtomic(path.join(target, 'VERSION'), fs.readFileSync(path.join(repo, 'VERSION'))); }
    }
    if (!fs.existsSync(path.join(target, 'VERSION'))) {
        const idx = JSON.parse(fs.readFileSync(path.join(target, 'skills', CATALOG_SKILL, 'assets', 'index.json'), 'utf8').replace(/^﻿/, ''));
        writeFileAtomic(path.join(target, 'VERSION'), `${idx.skillsVersion ?? '1.0.0'}\n`);
    }
    if (!fs.existsSync(path.join(target, 'CHANGELOG.md'))) { writeFileAtomic(path.join(target, 'CHANGELOG.md'), '# Changelog\n'); }
    writeFileAtomic(path.join(target, 'learning', 'policy.json'), JSON.stringify(DEFAULT_POLICY, null, 2) + '\n');
    writeFileAtomic(path.join(target, 'learning', 'README.md'), HUB_README);
    writeCatalogIndex(target);
    writeManifest(target);
    return { created: true, files: files + listFiles(path.join(target, 'learning')).length };
}
