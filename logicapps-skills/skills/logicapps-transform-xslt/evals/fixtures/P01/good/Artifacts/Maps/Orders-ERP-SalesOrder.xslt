<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:o="urn:example:orders:v1">
  <xsl:param name="companyCode"/>
  <xsl:template match="/o:Order">
    <SalesOrder><Id><xsl:value-of select="o:Id"/></Id><Company><xsl:value-of select="$companyCode"/></Company></SalesOrder>
  </xsl:template>
</xsl:stylesheet>
