<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Expressions - notes

## Syntax rules

| `"@expr"` | Evaluates; result keeps its type (object/array/number/bool) | whole value is one expression, e.g. `"uri": "@appsetting('X')"` |

- Multi-line expressions are allowed (project uses `\n`/tabs for readability in `concat`, `if`).

## Strings

`concat`, `toUpper`, `toLower`, `trim`, `replace(s, old, new)`, `substring(s, start, len)`, `slice(s, start, end)`, `split(s, ',')`, `indexOf`, `startsWith`, `endsWith`, `contains`, `length`, `base64(s)`, `base64ToString`, `uriComponent`, `guid()`, `formatNumber(n, '0.00')`, `string(x)`.

## Date/time

`utcNow()`, `formatDateTime(ts, 'yyyy-MM-ddTHH:mm:ssZ')`, `addDays/addHours/addMinutes(ts, n)`, `convertTimeZone(ts, 'UTC', 'W. Europe Standard Time', 'yyyy-MM-dd')`, `ticks()`, `dayOfWeek()`. Always generate timestamps in UTC. Use `HH` (24h) not `hh`.

## Math/logic

`add sub mul div mod min max`, `int float bool string`, `and or not equals less greater lessOrEquals greaterOrEquals`, `if(cond, a, b)`, `coalesce(a, b, ...)`, `empty(x)`. `div(int, int)` is integer division - use `1024.0` for float.

## JSON / XML

`json(str|xml)`, `string(obj)`, `xml(json)`, `xpath(xml, '/a/b/text()')`, `addProperty(obj,'k',v)`, `setProperty`, `removeProperty`.

## Patterns seen in the StarterKit workflows

- `items('Loop')['field']` (no `?`) appears in the sync workflows and throws when a column is absent; use `?['field']`.

## Common failure modes

6. Variables referenced before `Set_*` ran (runAfter ordering wrong).
