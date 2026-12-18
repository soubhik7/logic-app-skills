<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# APIM Policy Library (inbound guards, JWT/scope, rate limit, rewrite to Logic App trigger) - templates

## APIM-T-common - API-level policy (commonPolicyFile.xml): size limit and rate limit

```xml
<policies>
  <inbound>
    <base />
    <choose>
      <when condition="@(int.Parse(context.Request.Headers.GetValueOrDefault(&quot;Content-Length&quot;,&quot;0&quot;)) &gt; {{<ShortAssetName>-max-request-size-bytes}})">
        <return-response>
          <set-status code="413" reason="Payload Too Large" />
          <set-header name="Content-Type" exists-action="override"><value>application/json</value></set-header>
          <set-body>{"error":"Payload too large. Maximum allowed size is {{<ShortAssetName>-max-request-size-bytes}} bytes."}</set-body>
        </return-response>
      </when>
    </choose>
    <rate-limit calls="{{<ShortAssetName>-rate-limit-calls}}" renewal-period="{{<ShortAssetName>-rate-limit-period}}" />
  </inbound>
  <backend><base /></backend>
  <outbound><base /></outbound>
  <on-error><base /></on-error>
</policies>
```

## APIM-T-jwt-scope - validate-jwt and scope check

```xml
<validate-jwt header-name="Authorization" failed-validation-httpcode="401" failed-validation-error-message="The token is invalid" require-expiration-time="true" require-scheme="Bearer" require-signed-tokens="true" output-token-variable-name="jwt">
  <openid-config url="{{<Consumer>-<idp>-issuer}}/.well-known/openid-configuration" />
  <audiences><audience>{{<Consumer>-<idp>-audience}}</audience></audiences>
  <issuers><issuer>{{<Consumer>-<idp>-issuer}}</issuer></issuers>
</validate-jwt>
<choose>
  <when condition="@(!((Jwt)context.Variables[&quot;jwt&quot;]).Claims[&quot;scp&quot;].Any(s => &quot;{{<consumer>-<action>-scope}}&quot;.Split(' ').Contains(s)))">
    <return-response>
      <set-status code="401" reason="Unauthorized" />
      <set-header name="Content-Type" exists-action="override"><value>application/json</value></set-header>
      <set-body>{"statusCode":401,"message":"The Scope is invalid"}</set-body>
    </return-response>
  </when>
</choose>
```

## APIM-T-body-guard - Body guard for POST/PUT/PATCH with JSON

```xml
<choose>
  <when condition="@(!(context.Request.Headers.GetValueOrDefault(&quot;Content-Type&quot;,&quot;&quot;).StartsWith(&quot;application/json&quot;, System.StringComparison.OrdinalIgnoreCase)))">
    <return-response>
      <set-status code="415" reason="Unsupported Media Type" />
      <set-header name="Content-Type" exists-action="override"><value>application/json</value></set-header>
      <set-body>{"errors":["Content-Type must be application/json"]}</set-body>
    </return-response>
  </when>
</choose>
<choose>
  <when condition="@(string.IsNullOrWhiteSpace(context.Request.Body.As&lt;string&gt;(preserveContent: true)))">
    <return-response>
      <set-status code="400" reason="Bad Request" />
      <set-header name="Content-Type" exists-action="override"><value>application/json</value></set-header>
      <set-body>{"errors":["Request body is required"]}</set-body>
    </return-response>
  </when>
</choose>
```

## APIM-T-query-guard - Query guard (condensed): required / optional / unexpected parameters, case-insensitive

```xml
<set-variable name="requiredParams" value="<comma separated names or empty>" />
<set-variable name="optionalParams" value="<comma separated names or empty>" />
<set-variable name="errorList" value="@{
  var errors = &quot;&quot;;
  var q = new Dictionary&lt;string, string&gt;(System.StringComparer.OrdinalIgnoreCase);
  foreach (var k in context.Request.Url.Query.Keys) { q[k] = context.Request.Url.Query.GetValueOrDefault(k); }
  var req = ((string)context.Variables[&quot;requiredParams&quot;]).Split(new[] { ',' }, System.StringSplitOptions.RemoveEmptyEntries);
  var opt = ((string)context.Variables[&quot;optionalParams&quot;]).Split(new[] { ',' }, System.StringSplitOptions.RemoveEmptyEntries);
  foreach (var p in req) { var n = p.Trim(); if (!q.ContainsKey(n)) { errors += &quot;Required query parameter '&quot; + n + &quot;' is missing||&quot;; } else if (string.IsNullOrWhiteSpace(q[n])) { errors += &quot;Required query parameter '&quot; + n + &quot;' cannot be empty||&quot;; } }
  foreach (var p in opt) { var n = p.Trim(); if (q.ContainsKey(n) &amp;&amp; string.IsNullOrWhiteSpace(q[n])) { errors += &quot;Query parameter '&quot; + n + &quot;' cannot be empty||&quot;; } }
  foreach (var k in q.Keys) { var ok = req.Any(p => string.Equals(k, p.Trim(), System.StringComparison.OrdinalIgnoreCase)) || opt.Any(p => string.Equals(k, p.Trim(), System.StringComparison.OrdinalIgnoreCase)); if (!ok) { errors += &quot;Unexpected query parameter '&quot; + k + &quot;' is not allowed||&quot;; } }
  return errors.TrimEnd('|');
}" />
<choose>
  <when condition="@(!string.IsNullOrEmpty(context.Variables[&quot;errorList&quot;] as string))">
    <return-response>
      <set-status code="400" reason="Bad Request" />
      <set-header name="Content-Type" exists-action="override"><value>application/json</value></set-header>
      <set-body>@{ var e = ((string)context.Variables["errorList"]).Split(new[] { "||" }, System.StringSplitOptions.RemoveEmptyEntries); return Newtonsoft.Json.JsonConvert.SerializeObject(new { errors = e }); }</set-body>
    </return-response>
  </when>
</choose>
```

## APIM-T-rewrite - Backend: Logic App trigger invoke URL

```xml
<set-backend-service base-url="{{<ShortAssetName>-AIS-BTP-BaseURL}}/<wf-folder>" />
<rewrite-uri template="triggers/<TriggerName>/invoke?api-version=2022-05-01&amp;sp=%2Ftriggers%2F<TriggerName>%2Frun&amp;sv=1.0&amp;sig={{<wf-folder>-sig}}" />
<set-header name="Authorization" exists-action="delete" />
```

## APIM-T-on-error - on-error: sanitised response (no backend detail)

```xml
<on-error>
  <base />
  <return-response>
    <set-status code="502" reason="Bad Gateway" />
    <set-header name="Content-Type" exists-action="override"><value>application/json</value></set-header>
    <set-body>@{ return Newtonsoft.Json.JsonConvert.SerializeObject(new { statusCode = 502, message = "The service is temporarily unavailable", requestId = context.RequestId }); }</set-body>
  </return-response>
</on-error>
```
