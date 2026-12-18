param namespaceName string
param logicAppPrincipalId string

resource sb 'Microsoft.ServiceBus/namespaces@2022-10-01-preview' existing = {
  name: namespaceName
}

resource queue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sb
  name: 'sbq-orders'
  properties: {
    lockDuration: 'PT5M'
    maxDeliveryCount: 10
    requiresDuplicateDetection: false
    duplicateDetectionHistoryTimeWindow: 'PT10M'
    deadLetteringOnMessageExpiration: true
  }
}

resource receiver 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(queue.id, logicAppPrincipalId, 'receiver')
  scope: sb
  properties: {
    principalId: logicAppPrincipalId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '<TODO:role-id-from-docs>')
    principalType: 'ServicePrincipal'
  }
}

output conn string = listKeys(sb.id, '2022-10-01-preview').primaryConnectionString
