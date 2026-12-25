<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# OAuth2 Token Acquisition & Caching - examples

## OAU-EX-caller - Caller side

Source: skill:logicapps-oauth-token-caching

```json
{
  "Get_Access_Token": {
    "type": "Workflow",
    "inputs": {
      "host": {
        "workflow": {
          "id": "wf-token-caching"
        }
      },
      "body": {
        "audience": "@appsetting('Okta-Audience')"
      }
    },
    "runAfter": {},
    "runtimeConfiguration": {
      "secureData": {
        "properties": [
          "inputs",
          "outputs"
        ]
      }
    }
  },
  "Call_Backend_Api": {
    "type": "Http",
    "inputs": {
      "method": "POST",
      "uri": "@{appsetting('Backend-BaseUrl')}/path",
      "headers": {
        "Authorization": "Bearer @{body('Get_Access_Token')?['accessToken']}"
      },
      "body": "@body('Transform_Request_Using_Liquid')",
      "retryPolicy": {
        "type": "fixed",
        "count": 3,
        "interval": "PT10S"
      }
    },
    "runtimeConfiguration": {
      "secureData": {
        "properties": [
          "inputs"
        ]
      }
    },
    "runAfter": {
      "Get_Access_Token": [
        "SUCCEEDED"
      ]
    }
  }
}
```
