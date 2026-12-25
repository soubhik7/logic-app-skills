#!/usr/bin/env python3
"""Render an Agent Skills SKILL.md + references/*.md from a skill's assets/rules.json.

assets/rules.json is the source of truth (the original skill.json, machine-readable). SKILL.md and
references/*.md are generated from it so the two never disagree; tools/governance/Test-SkillsLint.ps1
fails when the committed files differ from a fresh render (run with --check).

Usage:
  python3 convert_skill_md.py <skills-root> [--skill <name>] [--check]
Exit 0 = ok, 1 = --check found stale files, 2 = bad input.
"""
import json
import os
import sys

PHASE_MAP = {
    'start': 'design', 'governance': 'design', 'requirements': 'design', 'hld': 'design', 'lld': 'design',
    'build': 'build', 'generate': 'build', 'reference': 'build', 'special': 'build',
    'review': 'verify', 'verify': 'verify',
    'document': 'operate', 'release': 'operate', 'operate': 'operate', 'learn': 'operate',
}
GENERATED = '<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->'


def q(s):
    """YAML double-quoted scalar (JSON strings are valid YAML)."""
    return json.dumps(str(s), ensure_ascii=False)


def cell(v):
    if v is None:
        return ''
    if isinstance(v, (list, dict)):
        v = json.dumps(v, ensure_ascii=False)
    return str(v).replace('|', '\\|').replace('\r', '').replace('\n', '<br>')


def table(rows):
    keys = []
    for r in rows:
        for k in r:
            if k not in keys:
                keys.append(k)
    out = ['| ' + ' | '.join(keys) + ' |', '|' + '---|' * len(keys)]
    for r in rows:
        out.append('| ' + ' | '.join(cell(r.get(k)) for k in keys) + ' |')
    return out


def fence(lang, lines):
    lang = lang or ''
    body = '\n'.join(lines)
    ticks = '```'
    while ticks in body:
        ticks += '`'
    return [ticks + lang, body, ticks]


def code_lines(item):
    if isinstance(item.get('code'), (dict, list)):
        return 'json', json.dumps(item['code'], indent=2, ensure_ascii=False).split('\n')
    return item.get('language', ''), list(item.get('lines') or [])


def render_refs(s):
    """Return {filename: markdown} for the reference files of skill s."""
    refs = {}
    name = s['name']
    if s.get('decisionTables'):
        o = [GENERATED, f'# {s["title"]} - decision tables', '']
        for dt in s['decisionTables']:
            o += [f'## {dt["id"]} - {dt.get("title", "")}', '']
            if dt.get('description'):
                o += [dt['description'], '']
            o += table(dt.get('rows') or []) + ['']
        refs['decision-tables.md'] = o
    if s.get('templates'):
        o = [GENERATED, f'# {s["title"]} - templates', '']
        for t in s['templates']:
            o += [f'## {t["id"]} - {t.get("title", "")}', '']
            if t.get('path'):
                o += [f'Target path: `{t["path"]}`', '']
            lang, lines = code_lines(t)
            o += fence(lang, lines) + ['']
        refs['templates.md'] = o
    if s.get('examples'):
        o = [GENERATED, f'# {s["title"]} - examples', '']
        for e in s['examples']:
            o += [f'## {e["id"]} - {e.get("title", "")}', '']
            if e.get('source'):
                o += [f'Source: {e["source"]}', '']
            lang, lines = code_lines(e)
            o += fence(lang, lines) + ['']
            if e.get('notes'):
                o += [e['notes'], '']
        refs['examples.md'] = o
    if s.get('notes'):
        o = [GENERATED, f'# {s["title"]} - notes', '']
        last = None
        for n in s['notes']:
            at = n.get('at') or 'General'
            if at != last:
                o += [f'## {at}', '']
                last = at
            o += [n.get('text', ''), '']
        refs['notes.md'] = o
    tests = s.get('tests') or []
    anti = s.get('antiPatterns') or []
    if tests or anti:
        o = [GENERATED, f'# {s["title"]} - tests and anti-patterns', '']
        if tests:
            o += ['## Test scenarios', ''] + table(tests) + ['']
        if anti:
            o += ['## Anti-patterns', ''] + table(anti) + ['']
        refs['tests.md'] = o
    return {k: '\n'.join(v).rstrip() + '\n' for k, v in refs.items()}


def render_skill(s, has_scripts, scripts):
    name = s['name']
    fm = ['---', f'name: {name}', f'description: {q(s["description"])}']
    if has_scripts:
        fm.append('compatibility: "Requires PowerShell 7+ (pwsh)"')
    fm.append('metadata:')
    meta = [
        ('title', s.get('title', '')),
        ('status', s.get('status', '')),
        ('since', s.get('since', '')),
        ('phase', PHASE_MAP.get(s.get('phase', ''), s.get('phase', ''))),
        ('source-phase', s.get('phase', '')),
        ('profiles', ','.join(s.get('profiles') or [])),
        ('group', s.get('group', '')),
    ]
    if s.get('legacyName'):
        meta.append(('legacy-name', s['legacyName']))
    for k, v in meta:
        fm.append(f'  {k}: {q(v)}')
    fm.append('---')

    b = ['', GENERATED, '', f'# {s["title"]}', '', s.get('summary', ''), '']
    if s.get('whenToUse'):
        b += ['## When to use', ''] + [f'- {x}' for x in s['whenToUse']] + ['']
    if s.get('notFor'):
        b += ['## Not for', ''] + [f'- {x}' for x in s['notFor']] + ['']
    lf = [x for x in (s.get('loadFirst') or []) if x]
    if lf:
        b += ['## Load first', '', 'Read these skills before this one: ' + ', '.join(f'`{x}`' for x in lf) + '.', '']
    if s.get('inputs'):
        b += ['## Inputs', ''] + [f'- {x}' for x in s['inputs']] + ['']

    b += ['## Rules', '', 'Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.', '']
    for r in s.get('rules') or []:
        extra = []
        if r.get('profiles'):
            extra.append('profile ' + ','.join(r['profiles']))
        if r.get('appliesTo'):
            extra.append('applies to ' + ', '.join(r['appliesTo']))
        tail = f' _({"; ".join(extra)})_' if extra else ''
        b.append(f'- **{r["id"]}** `{r.get("level", "")}` - {r.get("text", "")}{tail}')
        if r.get('why'):
            b.append(f'  - Why: {r["why"]}')
    b.append('')

    if s.get('procedure'):
        b += ['## Procedure', '']
        for p in s['procedure']:
            step = p.get('step', '')
            line = f'{step}. **{p.get("title", "")}**' if step != '' else f'- **{p.get("title", "")}**'
            if p.get('skill'):
                line += f' - skill `{p["skill"]}`'
            if p.get('output'):
                line += f' - output `{p["output"]}`'
            b.append(line)
            for d in p.get('do') or []:
                b.append(f'   - {d}')
        b.append('')

    if s.get('outputs'):
        b += ['## Outputs', '']
        for o in s['outputs']:
            where = o.get('path') or o.get('location') or o.get('artifact') or ''
            art = o.get('artifact')
            label = f'`{where}`' + (f' ({art})' if art and art != where else '')
            b.append(f'- {label} - {o.get("description", "")}' + (f' (template {o["template"]})' if o.get('template') else ''))
        b.append('')

    c = s.get('contract')
    if c:
        b += ['## Contract (capability routing)', '']
        b.append('- Provides: ' + ', '.join(f'`{x}`' for x in c.get('provides') or []))
        b.append('- Modes: ' + ', '.join(c.get('modes') or []))
        for k in ('produces',):
            if c.get(k):
                b.append(f'- Produces: ' + ', '.join(f'`{x}`' for x in c[k]))
        for k in ('entrypoint', 'validator'):
            if c.get(k):
                b.append(f'- {k.capitalize()}: `{c[k]}`')
        b.append('')

    if s.get('checklist'):
        b += ['## Checklist', ''] + [f'- [ ] **{x["id"]}** {x.get("text", "")}' for x in s['checklist']] + ['']

    refs = render_refs(s)
    if refs:
        b += ['## References', '', 'Open only the file you need:', '']
        if 'decision-tables.md' in refs:
            b.append('- [references/decision-tables.md](references/decision-tables.md) - ' + '; '.join(f'{d["id"]} {d.get("title", "")}' for d in s['decisionTables']))
        if 'templates.md' in refs:
            b.append('- [references/templates.md](references/templates.md) - ' + '; '.join(f'{t["id"]} {t.get("title", "")}' for t in s['templates']))
        if 'examples.md' in refs:
            b.append('- [references/examples.md](references/examples.md) - ' + '; '.join(f'{e["id"]} {e.get("title", "")}' for e in s['examples']))
        if 'notes.md' in refs:
            b.append('- [references/notes.md](references/notes.md) - background and verified shapes by topic')
        if 'tests.md' in refs:
            b.append('- [references/tests.md](references/tests.md) - test scenarios and anti-patterns')
        b.append('')
    cr = [x for x in (s.get('catalogRefs') or []) + (s.get('findingRefs') or []) if x]
    if cr:
        b += ['## Catalogue entries', '', 'Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): ' + ', '.join(f'`{x}`' for x in cr) + '.', '']
    if scripts:
        b += ['## Scripts', ''] + [f'- `scripts/{x}` (run with `pwsh -NoProfile -File`)' for x in scripts] + ['']
    rel = [x for x in (s.get('related') or []) if x]
    if rel:
        b += ['## Related skills', '', ', '.join(f'`{x}`' for x in rel), '']
    nx = [x for x in (s.get('next') or []) if x]
    if nx:
        b += ['## Next', '', ', '.join(f'`{x}`' for x in nx), '']
    b += ['Machine-readable rules: `assets/rules.json`.', '']
    return '\n'.join(fm + b).rstrip() + '\n', refs


def expected_files(skill_dir):
    rules_path = os.path.join(skill_dir, 'assets', 'rules.json')
    with open(rules_path, encoding='utf-8-sig') as f:
        s = json.load(f)
    sdir = os.path.join(skill_dir, 'scripts')
    scripts = sorted(os.listdir(sdir)) if os.path.isdir(sdir) else []
    md, refs = render_skill(s, bool(scripts), scripts)
    files = {'SKILL.md': md}
    for k, v in refs.items():
        files['references/' + k] = v
    return files


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    root = argv[1]
    check = '--check' in argv
    only = argv[argv.index('--skill') + 1] if '--skill' in argv else None
    stale = 0
    for name in sorted(os.listdir(root)):
        d = os.path.join(root, name)
        if not os.path.isfile(os.path.join(d, 'assets', 'rules.json')) or (only and name != only):
            continue
        for rel, content in expected_files(d).items():
            p = os.path.join(d, rel)
            cur = open(p, encoding='utf-8').read().replace('\r\n', '\n') if os.path.exists(p) else None
            if cur == content:
                continue
            if check:
                print(f'STALE {name}/{rel} (run tools/governance/ConvertTo-SkillMd.ps1)')
                stale += 1
            else:
                os.makedirs(os.path.dirname(p), exist_ok=True)
                with open(p, 'w', encoding='utf-8', newline='\n') as f:
                    f.write(content)
        # generated reference files that should no longer exist
        rdir = os.path.join(d, 'references')
        if os.path.isdir(rdir):
            gen = set(expected_files(d))
            for f in os.listdir(rdir):
                p = os.path.join(rdir, f)
                txt = open(p, encoding='utf-8').read()
                if txt.startswith(GENERATED) and 'references/' + f not in gen:
                    if check:
                        print(f'STALE {name}/references/{f} (no longer generated)')
                        stale += 1
                    else:
                        os.remove(p)
    if check and stale:
        return 1
    print('SKILL.md render ' + ('check OK' if check else 'done'))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
