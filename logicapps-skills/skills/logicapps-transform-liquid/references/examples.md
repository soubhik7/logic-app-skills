<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Liquid Transforms - examples

## LIQ-EX-action - Action (Profile B, verified)

Source: B:wf-ado-spec-transform#Transform_to_status_spec

```json
{
  "Transform_to_status_spec": {
    "type": "Liquid",
    "kind": "JsonToJson",
    "inputs": {
      "content": "@triggerBody()",
      "map": {
        "source": "LogicApp",
        "name": "ado-status-spec.liquid"
      }
    },
    "runAfter": {}
  }
}
```

## LIQ-EX-json - JSON template basics

Source: skill:logicapps-transform-liquid

```liquid
{%- assign order = content.order -%}
{
  "id": "{{ order.id }}",
  "customer": "{{ order.customer.name | escape }}",
  "total": {{ order.total | Default: 0 }},
  "lines": [
  {%- for line in order.lines -%}
    { "sku": "{{ line.sku }}", "qty": {{ line.qty }} }{% unless forloop.last %},{% endunless %}
  {%- endfor -%}
  ]
}
```

## LIQ-EX-text - Text output (JsonToText)

Source: skill:logicapps-transform-liquid

```liquid
{%- for l in content.lines -%}{{ l.sku }};{{ l.qty }}{{ "\n" }}{%- endfor -%}
```

## LIQ-EX-escape - JSON-escape free text (no JSON filter exists)

Source: B:Artifacts/Maps/ado-status-spec.liquid

```liquid
{{ value | Replace: '"', '\"' | StripNewlines }}
{{ html | StripHtml | Replace: '&nbsp;', ' ' | Replace: '&amp;', '&' | Strip }}
```

Escape backslashes first; the repo's backslash Replace is a no-op (finding.F-017).

## LIQ-EX-warnings - Warnings accumulator + set membership

Source: B:Artifacts/Maps/ado-status-spec.liquid

```liquid
{% assign warns = warns | Append: 'text|~|' %}
{% assign warnList = warns | Split: '|~|' %}
{% assign key = '|' | Append: value | Append: '|' %}{% if seen contains key %}...{% endif %}
```

## LIQ-EX-filters2 - Additional verified filters (validated Magento outbound map)

Source: validated:src/Magento/EOSMagento-S4-Recalculation-OutboundMapping.liquid

```liquid
{{ salesOrderInfo.creationDate | Slice: 0,10 | Date: "yyyy-MM-dd" }}
{% assign netWeightKG = salesOrderInfo.netWeight | DividedBy: 1000.0 %}
{% assign materialEntered = checkMaterialEntered | Times: 1.00 %}
{{ salesOrderInfo.customerPurchaseOrderNumber | Remove: lookUpData.orderPrefix }}
```

DividedBy/Times/Slice/Remove are verified in this map; there is no Divide filter (B-414).

## LIQ-EX-renumber - Running-counter position renumbering for promo/virtual line items

Source: validated:src/Magento/EOSMagento-S4-Recalculation-OutboundMapping.liquid

```liquid
{% if SalesLineItem.itemCategory == "TAN" or SalesLineItem.itemCategory == "CBLN" or SalesLineItem.itemCategory == "CBXN" %}
  {% if SalesLineItem.higherItem == tempPosition %}
    {% assign counterVirtual = counterVirtual | Plus: 10 %}
    {% assign virtualPromoItem = tempItemNumber %}
    {% assign promotionLineNo = tempPosition | Times: 1000.00 | Plus: counterVirtual %}
  {% endif %}
{% endif %}
```

Reuse this pattern in full for every item category it covers (TAP/TAPF/TAN/CBLN/CBXN/TANN/TAPA) instead of skipping categories with a warnings[] stub (rule LIQ-14).
