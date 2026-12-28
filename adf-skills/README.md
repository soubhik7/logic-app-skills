# adf-skills

Governed skills pack for the **ADF Pipeline Builder** extension (`adf-extension/`).

- `skills/<name>/assets/rules.json` is the source of truth of each skill; `SKILL.md` and `references/*.md` are rendered from it.
- `skills/adf-catalog/assets/catalog/*.json` holds the exact JSON shapes (activities, triggers, linked services, datasets, patterns, expressions, standards). `index.json` is generated.
- `skills/governance-grounding/assets/verified-registry.json` lists the activity types, trigger types and expression functions the validator accepts, and the linked service and dataset types the project check knows.

Rebuild the derived files (SKILL.md, references, index.json) and run lint and the security scan:

```
cd adf-extension
npm run build-skills
```

Do not edit `SKILL.md` or `index.json` by hand.
