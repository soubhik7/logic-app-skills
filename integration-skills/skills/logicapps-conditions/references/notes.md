<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Conditions & Branching - notes

## If (project form)

- `expression` is an object tree of `and` / `or` / `not` with a comparison leaf: `equals`, `greater`, `greaterOrEquals`, `less`, `lessOrEquals`, `contains`, `startsWith`, `endsWith`. Each leaf takes exactly two operands `[left, right]`.

- Leaf operands are expressions (`"@..."`) or literals. Literals keep their JSON type: `0` (number) != `"0"` (string). `equals` of mismatched types is false — cast with `string()`/`int()`.

- Nest `and`/`or` as needed: `{ "and": [ {...}, { "or": [ {...}, {...} ] } ] }`.

## Common leaf patterns

| array has items | `{"greater": ["@length(coalesce(<arr>, json('[]')))", 0]}` |

## Patterns used in the StarterKit workflows (Profile B, all seen in the repo)

| child workflow / call succeeded | `{"equals": ["@outputs('Call_fetch')?['statusCode']", 200]}` on an `If` whose `runAfter` lists `Succeeded, Failed, TimedOut` (the `If` decides; `else` appends the error) |

| value is one of a fixed set | `{"contains": ["\|LIST\|GET\|", "@concat('\|', toUpper(coalesce(<x>, '')), '\|')"]}` - haystack first, delimiter-wrapped so `GE` cannot match `GET`; wrap in `not` for exclusion lists (`\|done\|closed\|cancelled\|...\|`) |

| nothing was filtered out | `{"equals": ["@length(body('Parse')?['value'])", "@length(body('Filter'))"]}` (both operands are expressions) |

| row does not exist yet | `{"equals": ["@length(coalesce(first(body('Query_SQL')), json('[]')))", 0]}` |

- Optional property on an object: `@if(empty(x), obj, setProperty(obj, 'key', x))` instead of an `If` action.
