<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# XSLT Recipes - examples

## XSL-EX-action - Action shape

Source: skill:logicapps-transform-xslt

```json
{
  "Transform_XML_To_XML": {
    "type": "Xslt",
    "inputs": {
      "content": "@body('Get_Source_File')",
      "map": {
        "source": "LogicApp",
        "name": "Src-Tgt-Entity.xslt"
      },
      "parameters": {
        "CorrelationId": "@{variables('LoggingData').correlationId}"
      }
    },
    "runAfter": {
      "Get_Source_File": [
        "SUCCEEDED"
      ]
    }
  }
}
```

## XSL-EX-ns - XML -> XML with namespaces

Source: skill:logicapps-transform-xslt

```xml
<xsl:stylesheet version="2.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns:s="urn:source:ns" xmlns="urn:target:ns" exclude-result-prefixes="s">
  <xsl:output method="xml" indent="yes" encoding="UTF-8"/>
  <xsl:template match="/s:Order">
    <PurchaseOrder>
      <Id><xsl:value-of select="s:Header/s:No"/></Id>
      <xsl:for-each select="s:Lines/s:Line">
        <Line n="{position()}"><Qty><xsl:value-of select="s:Qty"/></Qty></Line>
      </xsl:for-each>
    </PurchaseOrder>
  </xsl:template>
</xsl:stylesheet>
```

## XSL-EX-xml2json - XML -> JSON (XSLT 3.0 maps/arrays)

Source: skill:logicapps-transform-xslt

```xml
<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:map="http://www.w3.org/2005/xpath-functions/map"
  xmlns:array="http://www.w3.org/2005/xpath-functions/array" exclude-result-prefixes="xs map array">
  <xsl:output method="json" indent="yes"/>
  <xsl:template match="/Order">
    <xsl:sequence select="map{
      'id': string(Header/No),
      'total': number(Total),
      'lines': array{ for $l in Lines/Line return map{'sku': string($l/Sku), 'qty': number($l/Qty)} }
    }"/>
  </xsl:template>
</xsl:stylesheet>
```

Output is a JSON string -> json(body(...)). array{ for ... } guarantees an array for 1 item. If method='json' is not honoured, emit xml-to-json() over fn: array markup with method='text'. Test on a deployed run.

## XSL-EX-json2json - JSON -> JSON (XSLT 3.0)

Source: skill:logicapps-transform-xslt

```xml
<xsl:template match="/Wrapper">
  <xsl:variable name="j" select="parse-json(.)"/>
  <xsl:sequence select="map{'id': $j?header?id, 'items': array{ for $i in $j?items?* return map{'sku': $i?sku} }}"/>
</xsl:template>
```

Feed content as @xml(json(concat('{"Wrapper":', string(body('Compose_Json')), '}'))); if conversion alters the JSON text prefer Liquid or expressions.

## XSL-EX-group - Grouping

Source: skill:logicapps-transform-xslt

```xml
<xsl:for-each-group select="Lines/Line" group-by="Plant">
  <Plant id="{current-grouping-key()}" total="{sum(current-group()/Qty)}"/>
</xsl:for-each-group>
```

XSLT 1.0: Muenchian grouping with xsl:key.

## XSL-EX-csv - CSV text -> XML (2.0+)

Source: skill:logicapps-transform-xslt

```xml
<xsl:for-each select="tokenize(Csv, '\r?\n')[normalize-space()]">
  <xsl:variable name="c" select="tokenize(., ',')"/>
  <Row><A><xsl:value-of select="$c[1]"/></A></Row>
</xsl:for-each>
```

Naive split breaks on quoted commas - use logicapps-transform-csv-flatfile for real CSV.
