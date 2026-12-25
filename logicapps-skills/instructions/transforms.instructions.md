---
applyTo: "**/*.liquid,**/*.xslt,**/Artifacts/Maps/**"
description: "Liquid and XSLT maps"
---

# Liquid and XSLT maps

Rules for maps (skills `logicapps-transforms`, `logicapps-transform-liquid`, `logicapps-transform-xslt`, `design-mapping-spec`).

- Implement exactly the mapping spec (`docs/integrations/<ID>/mapping-spec.md`); every target field traces to a mapping row.
- Each map has input -> expected test pairs from the mapping spec (skill `logicapps-unit-testing`).
- Element names that are not in a sample payload or schema are UNVERIFIED and listed.
