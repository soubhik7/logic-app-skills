#!/usr/bin/env python3
"""Per-skill evals (decision D6): activation, product, NFR. Uplift and stability use the same cases (see evals/README.md).

Commands
  check                       validate every skills/*/evals/*.json (shape, rule ids, NFR ids, grader types, fixtures)
  activation [--skill S]      OFFLINE proxy: rank each prompt against every skill description (TF-IDF cosine, what an
                              agent matches on) -> should pick rate (target in top 3), should_not false-pick rate (top 1),
                              description clashes. Real activation needs model runs (Copilot CLI) - see evals/README.md.
  grade --skill S --case C --candidate DIR
                              run the deterministic graders of one product/nfr case on an agent's output folder
  tools [--skill S]           run 'tool' cases (deterministic scripts, no model) - needs pwsh
  selftest                    graders must PASS on fixtures/<case>/good and FAIL on fixtures/<case>/bad
Options: --root <repo root> (default: two levels above this file), --json (machine output), --strict (exit 1 under threshold),
         --compare evals/baseline-activation.json (exit 1 on regression), --update-baseline
Exit: 0 ok, 1 failures / below threshold with --strict, 2 bad input.
"""
import argparse
import fnmatch
import glob
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter

GRADERS = {'file_exists', 'file_absent', 'json_path', 'regex', 'regex_count', 'regex_order', 'settings_parity',
           'setting_value', 'xml_wellformed', 'json_parses', 'validator', 'bicep_build', 'trigger_concurrency_within_host',
           'same_as_fixture', 'exit_code', 'judge'}
NFR_IDS = {'REL-01', 'REL-02', 'REL-03', 'SEC-01', 'SEC-02', 'PERF-01', 'PERF-02', 'OBS-01', 'COST-01'}
STOP = set('a an the and or of to in on for with from by is are be this that it as at use when using into via per not no do does '
           'how what which i we you my our me need want please help make create add build write set up new can should must'.split())


def load(p):
    with open(p, encoding='utf-8-sig') as f:
        return json.load(f)


def skills(root):
    d = os.path.join(root, 'skills')
    return sorted(n for n in os.listdir(d) if os.path.isfile(os.path.join(d, n, 'assets', 'rules.json')))


# ------------------------------------------------------------------ activation (offline proxy)
def tokens(text):
    t = re.sub(r'([a-z])([A-Z])', r'\1 \2', text)
    words = re.findall(r'[a-z0-9]+', t.lower())
    out = []
    for w in words:
        if w in STOP or len(w) < 2:
            continue
        if len(w) > 4 and w.endswith('s') and not w.endswith('ss'):
            w = w[:-1]
        out.append(w)
    return out


class Index:
    def __init__(self, docs):
        self.names = list(docs)
        tf = {n: Counter(tokens(docs[n])) for n in self.names}
        df = Counter()
        for c in tf.values():
            df.update(set(c))
        N = len(self.names)
        self.idf = {w: math.log((N + 1) / (d + 0.5)) for w, d in df.items()}
        self.vec = {n: self._norm({w: (1 + math.log(c)) * self.idf[w] for w, c in tf[n].items()}) for n in self.names}

    @staticmethod
    def _norm(v):
        s = math.sqrt(sum(x * x for x in v.values())) or 1.0
        return {k: x / s for k, x in v.items()}

    def query(self, text):
        q = Counter(tokens(text))
        qv = self._norm({w: (1 + math.log(c)) * self.idf.get(w, math.log(len(self.names) + 1)) for w, c in q.items()})
        scores = [(sum(qv.get(w, 0) * x for w, x in self.vec[n].items()), n) for n in self.names]
        return sorted(scores, reverse=True)

    def sim(self, a, b):
        va, vb = self.vec[a], self.vec[b]
        return sum(x * vb.get(w, 0) for w, x in va.items())


def skill_doc(root, n):
    s = load(os.path.join(root, 'skills', n, 'assets', 'rules.json'))
    return n.replace('-', ' ') + ' ' + s.get('title', '') + ' ' + s['description']


def cmd_activation(root, args):
    names = skills(root)
    idx = Index({n: skill_doc(root, n) for n in names})
    report = {'mode': 'offline-tfidf-proxy', 'skills': {}, 'clashes': []}
    failing = 0
    for n in names:
        if args.skill and n != args.skill:
            continue
        p = os.path.join(root, 'skills', n, 'evals', 'activation.json')
        if not os.path.exists(p):
            report['skills'][n] = {'error': 'no evals/activation.json'}
            failing += 1
            continue
        a = load(p)
        th = a.get('thresholds', {})
        hit, miss = 0, []
        for c in a['should']:
            rank = [x[1] for x in idx.query(c['prompt'])]
            if n in rank[:3]:
                hit += 1
            else:
                miss.append({'id': c['id'], 'top': rank[:3]})
        fp, fps = 0, []
        for c in a['should_not']:
            top = idx.query(c['prompt'])[0][1]
            if top == n:
                fp += 1
                fps.append(c['id'])
        sr = hit / max(1, len(a['should']))
        fr = fp / max(1, len(a['should_not']))
        ok = sr >= th.get('shouldPickRate', 0.8) and fr <= th.get('shouldNotPickRate', 0.2)
        failing += 0 if ok else 1
        report['skills'][n] = {'shouldPickRate': round(sr, 3), 'shouldNotPickRate': round(fr, 3), 'pass': ok,
                               'missed': miss, 'falsePicks': fps}
    if not args.skill:
        for i, a in enumerate(names):
            for b in names[i + 1:]:
                s = idx.sim(a, b)
                if s >= args.clash:
                    report['clashes'].append({'a': a, 'b': b, 'similarity': round(s, 3)})
        report['clashes'].sort(key=lambda x: -x['similarity'])
    regressions = []
    if args.compare:
        base = load(os.path.join(root, args.compare))
        for n, r in report['skills'].items():
            b = base.get('skills', {}).get(n)
            if not b or 'error' in r or 'error' in b:
                continue
            if r['shouldPickRate'] < b['shouldPickRate'] - 0.1 or r['shouldNotPickRate'] > b['shouldNotPickRate'] + 0.1:
                regressions.append(f"{n}: pick {b['shouldPickRate']}->{r['shouldPickRate']}, false pick {b['shouldNotPickRate']}->{r['shouldNotPickRate']}")
        report['regressions'] = regressions
    if args.update_baseline:
        with open(os.path.join(root, 'evals', 'baseline-activation.json'), 'w', newline='\n') as f:
            f.write(json.dumps({'mode': report['mode'], 'skills': {n: {k: v for k, v in r.items() if k in ('shouldPickRate', 'shouldNotPickRate', 'pass', 'error')} for n, r in report['skills'].items()}}, indent=2) + '\n')
    out = os.path.join(root, 'evals', 'results', 'activation-offline.json')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', newline='\n') as f:
        f.write(json.dumps(report, indent=2) + '\n')
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        rows = report['skills']
        print(f"# Activation (offline proxy, TF-IDF on descriptions) - {len(rows)} skills")
        print('| skill | should pick (top 3) | should_not false pick (top 1) | pass |')
        print('|---|---|---|---|')
        for n, r in rows.items():
            if 'error' in r:
                print(f'| {n} | - | - | {r["error"]} |')
            else:
                print(f"| {n} | {r['shouldPickRate']:.0%} | {r['shouldNotPickRate']:.0%} | {'yes' if r['pass'] else 'NO'} |")
        if report['clashes']:
            print(f"\nDescription clashes (cosine >= {args.clash}):")
            for c in report['clashes'][:25]:
                print(f"- {c['a']} <-> {c['b']}: {c['similarity']}")
        if args.compare:
            print(f"\nRegressions vs {args.compare} (pick rate down or false picks up by > 0.1): {len(regressions)}")
            for x in regressions:
                print(f'- {x}')
        print(f'\nReport: {out}')
    return 1 if ((args.strict and failing) or regressions) else 0


# ------------------------------------------------------------------ graders
def files(cand, pattern):
    return sorted(p for p in glob.glob(os.path.join(cand, pattern), recursive=True) if os.path.isfile(p))


def read(p):
    with open(p, encoding='utf-8-sig', errors='replace') as f:
        return f.read()


def walk(obj, segs):
    """Dotted path with fnmatch segments, '*' = any key / item, '**' = any depth."""
    if not segs:
        return [obj]
    s, rest = segs[0], segs[1:]
    out = []
    if s == '**':
        out += walk(obj, rest)
        kids = obj.values() if isinstance(obj, dict) else (obj if isinstance(obj, list) else [])
        for k in kids:
            out += walk(k, segs)
        return out
    if isinstance(obj, dict):
        for k, v in obj.items():
            if fnmatch.fnmatchcase(k, s):
                out += walk(v, rest)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            if s == '*' or s == str(i):
                out += walk(v, rest)
    return out


def flat(vals):
    out = []
    for v in vals:
        if isinstance(v, list):
            out += v
        else:
            out.append(v)
    return out


def op_check(g, vals):
    op, want = g.get('op', 'exists'), g.get('value')
    ci = g.get('ignoreCase', True)
    norm = (lambda x: str(x).lower()) if ci else str
    if op == 'exists':
        return bool(vals), f'{len(vals)} match(es)'
    if op == 'absent':
        return not vals, f'{len(vals)} match(es)'
    if op == 'count_eq':
        n = len(flat(vals)) if g.get('flatten') else (len(vals[0]) if len(vals) == 1 and isinstance(vals[0], (dict, list)) else len(vals))
        return n == want, f'count {n}'
    if op == 'count_gte':
        n = len(flat(vals)) if g.get('flatten') else (len(vals[0]) if len(vals) == 1 and isinstance(vals[0], (dict, list)) else len(vals))
        return n >= want, f'count {n}'
    if op == 'equals':
        return bool(vals) and all(norm(v) == norm(want) for v in vals), f'values {vals[:3]}'
    if op == 'any_equals':
        return any(norm(v) == norm(want) for v in flat(vals)), f'values {flat(vals)[:5]}'
    if op == 'contains_all':
        have = {norm(v) for v in flat(vals)}
        miss = [w for w in want if norm(w) not in have]
        return not miss and bool(vals), f'missing {miss}' if miss else 'all present'
    if op == 'regex':
        rx = re.compile(want, re.I if ci else 0)
        return bool(vals) and all(rx.search(str(v)) for v in vals), f'values {vals[:3]}'
    if op == 'all_strings_regex':
        rx = re.compile(want)
        strs = [v for v in flat(vals) if isinstance(v, str)]
        bad = [v for v in strs if not rx.search(v)]
        return bool(strs) and not bad, f'not matching: {bad[:3]}' if bad else f'{len(strs)} ok'
    if op == 'keys_regex':
        rx = re.compile(want, re.I if ci else 0)
        keys = [k for v in vals if isinstance(v, dict) for k in v]
        return any(rx.search(k) for k in keys), f'keys {keys[:8]}'
    if op == 'lte':
        return bool(vals) and all(float(v) <= float(want) for v in vals), f'values {vals}'
    if op == 'gte':
        return bool(vals) and all(float(v) >= float(want) for v in vals), f'values {vals}'
    return False, f'unknown op {op}'


def have_pwsh():
    return shutil.which('pwsh')


def grade_one(g, cand, root, skill_dir):
    t = g['type']
    if t == 'judge':
        return None, 'judge criterion - graded by product-judge / llm-judge'
    if t == 'file_exists':
        fs = files(cand, g['path'])
        return bool(fs), f'{len(fs)} file(s)'
    if t == 'file_absent':
        fs = files(cand, g['path'])
        return not fs, f'{len(fs)} file(s)'
    if t in ('regex', 'regex_count', 'regex_order'):
        fs = files(cand, g['path'])
        if not fs:
            return (True, 'no files (nothing to forbid)') if g.get('expect') == 'nomatch' else (False, f'no file {g["path"]}')
        text = '\n'.join(read(p) for p in fs)
        flags = re.I if g.get('ignoreCase') else 0
        if t == 'regex':
            hit = re.search(g['pattern'], text, flags | re.M)
            if g.get('expect', 'match') == 'nomatch':
                return not hit, f'found: {hit.group(0)[:60]}' if hit else 'not found'
            return bool(hit), 'found' if hit else 'not found'
        if t == 'regex_count':
            n = len(re.findall(g['pattern'], text, flags | re.M))
            return n >= g.get('min', 1) and n <= g.get('max', 10 ** 9), f'{n} match(es)'
        pos, last = [], -1
        for p in g['patterns']:
            m = re.search(p, text, flags | re.M)
            if not m:
                return False, f'missing /{p}/'
            pos.append(m.start())
        return pos == sorted(pos), f'order {pos}'
    if t == 'json_path':
        fs = files(cand, g['path'])
        if not fs:
            return False, f'no file {g["path"]}'
        vals = []
        for p in fs:
            try:
                vals += walk(load(p), g['jsonPath'].split('.'))
            except json.JSONDecodeError as ex:
                return False, f'{os.path.relpath(p, cand)} invalid JSON: {ex}'
        return op_check(g, vals)
    if t == 'json_parses':
        bad = []
        for p in files(cand, g['path']):
            try:
                load(p)
            except json.JSONDecodeError:
                bad.append(os.path.relpath(p, cand))
        return not bad, f'invalid: {bad}' if bad else 'ok'
    if t == 'xml_wellformed':
        import xml.dom.minidom
        fs = files(cand, g['path'])
        bad = []
        for p in fs:
            try:
                xml.dom.minidom.parseString(read(p).encode('utf-8'))
            except Exception as ex:
                bad.append(f'{os.path.relpath(p, cand)}: {ex}')
        return bool(fs) and not bad, (f'{len(fs)} file(s)' if not bad else '; '.join(bad))
    if t == 'settings_parity':
        sets = {}
        for p in files(cand, g.get('path', '*settings.json')):
            d = load(p)
            sets[os.path.basename(p)] = {x['name'] for x in d} if isinstance(d, list) else set((d.get('Values') or {}).keys())
        if len(sets) < g.get('minFiles', 5):
            return False, f'{len(sets)} settings file(s), need {g.get("minFiles", 5)}'
        allk = set().union(*sets.values())
        diff = {f: sorted(allk - s) for f, s in sets.items() if allk - s}
        return not diff, f'missing keys {diff}' if diff else f'{len(sets)} files, {len(allk)} keys each'
    if t == 'setting_value':
        fs = files(cand, g.get('path', '*settings.json'))
        bad, seen = [], 0
        for p in fs:
            d = load(p)
            items = d if isinstance(d, list) else [{'name': k, 'value': v} for k, v in (d.get('Values') or {}).items()]
            hit = [x for x in items if x.get('name') == g['name']]
            if not hit:
                bad.append(f'{os.path.basename(p)}: missing')
                continue
            seen += 1
            if not re.search(g['regex'], str(hit[0].get('value', ''))):
                bad.append(f'{os.path.basename(p)}: {str(hit[0].get("value"))[:50]}')
        return bool(fs) and not bad, ('; '.join(bad) if bad else f'{seen} file(s) ok')
    if t == 'trigger_concurrency_within_host':
        hosts = files(cand, '**/host.json')
        if not hosts:
            return False, 'no host.json'
        h = load(hosts[0])
        mx = None
        for v in walk(h, ['**', '*MaximumRunConcurrency']):
            mx = v
        runs = []
        for p in files(cand, '**/workflow.json'):
            runs += walk(load(p), 'definition.triggers.*.runtimeConfiguration.concurrency.runs'.split('.'))
        if mx is None:
            return False, 'host.json has no Runtime.Trigger.MaximumRunConcurrency'
        bad = [r for r in runs if int(r) > int(mx)]
        return not bad, f'max {mx}, trigger runs {runs}'
    if t == 'same_as_fixture':
        a = os.path.join(cand, g['path'])
        b = os.path.join(skill_dir, 'evals', g['fixture'])
        if not os.path.exists(a):
            return False, 'file missing'
        return read(a).replace('\r\n', '\n') == read(b).replace('\r\n', '\n'), 'unchanged' if read(a) == read(b) else 'CHANGED'
    if t == 'validator':
        if not have_pwsh():
            return None, 'skipped: pwsh not found'
        v = os.path.join(root, 'skills', 'logicapps-validate', 'scripts', 'validate-logicapp.ps1')
        roots = [os.path.dirname(p) for p in files(cand, g.get('path', '**/host.json'))] or [cand]
        out, ok = [], True
        for r in roots:
            p = subprocess.run(['pwsh', '-NoProfile', '-File', v, '-Root', r], capture_output=True, text=True)
            ok &= (p.returncode == 0) == (g.get('expect', 'pass') == 'pass')
            out += [l for l in p.stdout.splitlines() if l.startswith('ERROR')][:5]
        return ok, '; '.join(out) or 'validator ' + g.get('expect', 'pass')
    if t == 'bicep_build':
        exe = shutil.which('bicep') or shutil.which('az')
        if not exe:
            return None, 'skipped: bicep / az not found'
        bad = []
        for p in files(cand, g.get('path', 'infra/**/*.bicep')):
            cmd = [exe, 'build', p, '--stdout'] if exe.endswith('bicep') else [exe, 'bicep', 'build', '--file', p, '--stdout']
            r = subprocess.run(cmd, capture_output=True, text=True)
            if r.returncode != 0:
                bad.append(os.path.relpath(p, cand))
        return not bad, f'failed: {bad}' if bad else 'compiled'
    if t == 'exit_code':
        return None, 'exit_code is evaluated by the tools command'
    return False, f'unknown grader {t}'


def run_graders(graders, cand, root, skill_dir):
    res = []
    for g in graders:
        try:
            ok, detail = grade_one(g, cand, root, skill_dir)
        except Exception as ex:  # a grader bug must not look like a pass
            ok, detail = False, f'grader error: {ex}'
        res.append({'id': g.get('id', g['type']), 'type': g['type'], 'rule': g.get('rule'), 'nfr': g.get('nfr'), 'pass': ok, 'detail': detail})
    return res


def case_map(root, skill):
    d = os.path.join(root, 'skills', skill, 'evals')
    cases = {}
    for f in ('product.json', 'nfr.json'):
        p = os.path.join(d, f)
        if os.path.exists(p):
            for c in load(p)['cases']:
                cases[c['id']] = c
    return cases


def nfr_graders_for(root, skill, case_id):
    p = os.path.join(root, 'skills', skill, 'evals', 'nfr.json')
    if not os.path.exists(p):
        return []
    out = []
    for c in load(p)['cases']:
        if case_id in c.get('appliesTo', []):
            for g in c['graders']:
                out.append(dict(g, nfr=c['nfr']))
    return out


def summarize(res):
    p = sum(1 for r in res if r['pass'] is True)
    f = sum(1 for r in res if r['pass'] is False)
    s = sum(1 for r in res if r['pass'] is None)
    return p, f, s


def print_res(title, res):
    p, f, s = summarize(res)
    print(f'## {title}: {p} pass, {f} fail, {s} skipped/judge')
    for r in res:
        mark = {True: 'PASS', False: 'FAIL', None: 'SKIP'}[r['pass']]
        tag = ' '.join(x for x in (r.get('rule') or '', r.get('nfr') or '') if x)
        print(f"  {mark} {r['id']} [{r['type']}{' ' + tag if tag else ''}] {r['detail']}")


def cmd_grade(root, args):
    cases = case_map(root, args.skill)
    if args.case not in cases:
        print(f'ERROR no case {args.case} in {args.skill}')
        return 2
    c = cases[args.case]
    res = run_graders(c.get('graders', []) + nfr_graders_for(root, args.skill, args.case), args.candidate, root,
                      os.path.join(root, 'skills', args.skill))
    if args.json:
        print(json.dumps({'skill': args.skill, 'case': args.case, 'results': res}, indent=2))
    else:
        print_res(f'{args.skill} {args.case}', res)
    return 1 if summarize(res)[1] else 0


def cmd_tools(root, args):
    if not have_pwsh():
        print('SKIP tool cases: pwsh not found')
        return 0
    fails = 0
    for n in skills(root):
        if args.skill and n != args.skill:
            continue
        sd = os.path.join(root, 'skills', n)
        for c in case_map(root, n).values():
            if c.get('mode') != 'tool':
                continue
            work = tempfile.mkdtemp(prefix=f'eval-{n}-{c["id"]}-')
            cmd = [x.replace('{root}', root).replace('{skill}', sd).replace('{out}', work) for x in c['command']]
            p = subprocess.run(['pwsh', '-NoProfile', '-File'] + cmd, capture_output=True, text=True, cwd=root)
            res = [{'id': 'exit', 'type': 'exit_code', 'rule': None, 'nfr': None,
                    'pass': p.returncode in c.get('expectExit', [0]), 'detail': f'exit {p.returncode}, expected {c.get("expectExit", [0])}'}]
            res += run_graders(c.get('graders', []), work, root, sd)
            print_res(f'{n} {c["id"]} (tool)', res)
            fails += summarize(res)[1]
            shutil.rmtree(work, ignore_errors=True)
    return 1 if fails else 0


def cmd_selftest(root, args):
    fails, ran = 0, 0
    for n in skills(root):
        sd = os.path.join(root, 'skills', n)
        for c in case_map(root, n).values():
            for kind in ('good', 'bad'):
                fx = os.path.join(sd, 'evals', 'fixtures', c['id'], kind)
                if not os.path.isdir(fx):
                    continue
                ran += 1
                res = run_graders(c.get('graders', []) + nfr_graders_for(root, n, c['id']), fx, root, sd)
                p, f, s = summarize(res)
                ok = (f == 0) if kind == 'good' else (f > 0)
                fails += 0 if ok else 1
                print(f"{'PASS' if ok else 'FAIL'} selftest {n} {c['id']} {kind}: {p} pass, {f} fail, {s} skipped")
                if not ok:
                    for r in res:
                        if (kind == 'good' and r['pass'] is False):
                            print(f"     {r['id']}: {r['detail']}")
    print(f'{ran} fixture run(s), {fails} failure(s)')
    return 1 if fails else 0


# ------------------------------------------------------------------ check
def cmd_check(root, args):
    errs = []
    names = skills(root)
    for n in names:
        sd = os.path.join(root, 'skills', n)
        ed = os.path.join(sd, 'evals')
        if not os.path.isfile(os.path.join(ed, 'activation.json')):
            errs.append(f'{n}: evals/activation.json missing')
            continue
        rules = load(os.path.join(sd, 'assets', 'rules.json'))
        rule_ids = {r['id'] for r in rules['rules']} | {c['id'] for c in rules.get('checklist', [])}
        a = load(os.path.join(ed, 'activation.json'))
        if a.get('skill') != n:
            errs.append(f'{n}: activation.json skill is {a.get("skill")}')
        if len(a.get('should', [])) < 5 or len(a.get('should_not', [])) < 5:
            errs.append(f'{n}: activation needs >= 5 should and >= 5 should_not prompts')
        ids = [c['id'] for c in a.get('should', []) + a.get('should_not', [])]
        if len(ids) != len(set(ids)):
            errs.append(f'{n}: duplicate activation ids')
        for c in a.get('should_not', []):
            if c.get('belongsTo') and c['belongsTo'] not in names:
                errs.append(f'{n}: should_not {c["id"]} belongsTo unknown skill {c["belongsTo"]}')
        for f in ('product.json', 'nfr.json'):
            p = os.path.join(ed, f)
            if not os.path.exists(p):
                continue
            d = load(p)
            if d.get('skill') != n:
                errs.append(f'{n}/{f}: skill is {d.get("skill")}')
            for c in d['cases']:
                for r in c.get('rules', []):
                    if r not in rule_ids:
                        errs.append(f'{n}/{f} {c["id"]}: unknown rule {r}')
                if f == 'nfr.json' and c.get('nfr') not in NFR_IDS:
                    errs.append(f'{n}/{f} {c["id"]}: unknown NFR id {c.get("nfr")}')
                if c.get('mode') == 'tool' and not c.get('command'):
                    errs.append(f'{n}/{f} {c["id"]}: tool case without command')
                for g in c.get('graders', []):
                    if g['type'] not in GRADERS:
                        errs.append(f'{n}/{f} {c["id"]}: unknown grader {g["type"]}')
                    if g.get('rule') and g['rule'] not in rule_ids:
                        errs.append(f'{n}/{f} {c["id"]}: grader cites unknown rule {g["rule"]}')
                    if g['type'] == 'same_as_fixture' and not os.path.exists(os.path.join(ed, g['fixture'])):
                        errs.append(f'{n}/{f} {c["id"]}: fixture {g["fixture"]} missing')
                    for k in ('pattern',):
                        if k in g:
                            try:
                                re.compile(g[k])
                            except re.error as ex:
                                errs.append(f'{n}/{f} {c["id"]}: bad regex {g[k]}: {ex}')
                for x in c.get('inputs', []):
                    if not os.path.exists(os.path.join(sd, x)) and not os.path.exists(os.path.join(root, x)):
                        errs.append(f'{n}/{f} {c["id"]}: input {x} missing')
            if f == 'product.json' and not os.path.exists(os.path.join(ed, 'rubric.md')):
                errs.append(f'{n}: product.json without rubric.md')
    for e in errs:
        print('ERROR', e)
    print(f'Eval check: {len(names)} skills, {len(errs)} error(s)')
    return 1 if errs else 0


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('command', choices=['check', 'activation', 'grade', 'tools', 'selftest'])
    ap.add_argument('--root', default=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
    ap.add_argument('--skill')
    ap.add_argument('--case')
    ap.add_argument('--candidate')
    ap.add_argument('--json', action='store_true')
    ap.add_argument('--strict', action='store_true')
    ap.add_argument('--clash', type=float, default=0.45)
    ap.add_argument('--compare', help='activation: baseline file (repo-relative) - exit 1 when a skill regresses by > 0.1')
    ap.add_argument('--update-baseline', action='store_true', help='activation: write evals/baseline-activation.json')
    a = ap.parse_args(argv)
    root = os.path.abspath(a.root)
    if a.command == 'grade' and not (a.skill and a.case and a.candidate):
        print('grade needs --skill, --case and --candidate')
        return 2
    return {'check': cmd_check, 'activation': cmd_activation, 'grade': cmd_grade, 'tools': cmd_tools, 'selftest': cmd_selftest}[a.command](root, a)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
