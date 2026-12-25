<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# CSV & Flat Files - examples

## CSV-EX-split - CSV -> JSON (simple)

Source: skill:logicapps-transform-csv-flatfile

```json
{
  "Compose_Lines": {
    "type": "Compose",
    "inputs": "@skip(split(replace(body('Get_File_Content'), decodeUriComponent('%0D'), ''), decodeUriComponent('%0A')), 1)",
    "runAfter": {
      "Get_File_Content": [
        "SUCCEEDED"
      ]
    }
  },
  "Select_Rows": {
    "type": "Select",
    "inputs": {
      "from": "@outputs('Compose_Lines')",
      "select": {
        "sku": "@trim(split(item(), ',')[0])",
        "qty": "@int(split(item(), ',')[1])"
      }
    },
    "runAfter": {
      "Compose_Lines": [
        "SUCCEEDED"
      ]
    }
  }
}
```

## CSV-EX-table - JSON -> CSV

Source: skill:logicapps-transform-csv-flatfile

```json
{
  "Create_CSV_table": {
    "type": "Table",
    "inputs": {
      "from": "@body('Select_Rows')",
      "format": "CSV",
      "columns": [
        {
          "header": "SKU",
          "value": "@item()?['sku']"
        },
        {
          "header": "QTY",
          "value": "@item()?['qty']"
        }
      ]
    },
    "runAfter": {
      "Select_Rows": [
        "SUCCEEDED"
      ]
    }
  }
}
```

## CSV-EX-decode - Flat File Decoding (UNVERIFIED shape)

Source: skill:logicapps-transform-csv-flatfile

```json
{
  "Flat_File_Decoding_Inventory": {
    "type": "FlatFileDecoding",
    "inputs": {
      "content": "@body('Get_File_Content')",
      "schema": {
        "source": "LogicApp",
        "name": "Inventory.xsd"
      }
    },
    "runAfter": {
      "Get_File_Content": [
        "SUCCEEDED"
      ]
    }
  }
}
```
