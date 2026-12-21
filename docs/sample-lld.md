# LLD AIS - I004821 - Inbound Sales Orders Integration

| Metadata | Details |
| :--- | :--- |
| **WRICEF ID / Request ID** | I004821 / REQ_00892 |
| **Documents (HLD / Functional Specs)** | [HLD - I004821 - Sales Orders](https://confluence.internal.net/wiki/spaces/IH/pages/5829102/HLD-I004821) |
| **Product Requirement** | Sales Order Processing Pilot (Release 1.2) |
| **Solution Architect** | @Christine Khomyk |
| **Documented by** | @Integration Lead |
| **Delivery Team** | @AIS Core Delivery |
| **Segment** | Petcare / Commercial |

---

# 1. Introduction

## 1.1 Project Summary
The Inbound Sales Orders Integration project establishes an automated, cloud-native interface between external e-Commerce/B2B partner platforms (Source) and SAP S/4HANA (Target) via Azure Integration Services (AIS).

This interface replaces legacy point-to-point batch transfers with an asynchronous, decoupled event-driven architecture utilizing Azure API Management, Azure Logic Apps (Standard), Azure Service Bus (with Peek-Lock and Dead-Letter Queue), and Azure Key Vault.

## 1.2 Document Objectives
This Low-Level Design (LLD) document specifies the exact technical implementation details for developers and automated builders, including:
- Workflow trigger types, parameters, and peek-lock dispositions.
- Step-by-step sequential action flows and Liquid/XSLT transformations.
- Application routing metadata, headers, and parameter definitions.
- Common logging schema, correlation properties, and exception/retry policies.
- Field-level mapping specifications and sample test payloads.

## 1.3 Change History & Version Control

| Version | Date | Author | Description of Change |
| :--- | :--- | :--- | :--- |
| 0.1 | 2026-10-15 | Integration Team | Initial Technical Draft |
| 1.0 | 2026-11-02 | Lead Architect | Approved for Build & Testing |

---

# 3. Technical Scope

| Interface ID | Interface Name | Source App | Source Format | Source Protocol | Target App | Target Format | Target Protocol | Criticality | SLA | Complexity |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| REQ_00892 | Inbound Sales Order | B2B Portal | JSON | HTTPS / REST | SAP S/4HANA | XML (OData/IDoc) | HTTPS | High | < 10 mins | Medium |

---

# 4. Azure Integration Services (AIS) Architecture

## 4.1 Environments & Resource Groups

| Environment | Resource Group | Logic App (Standard) | Service Bus Namespace | Primary Queue |
| :--- | :--- | :--- | :--- | :--- |
| **Dev / Non-Prod** | `rg-marsis-np-eu2-01` | `logic-orders-np-eu2-01` | `sb-marsis-np-eu2-01` | `sbq-orders-inbound-np` |
| **Test / QA** | `rg-marsis-test-eu2-01` | `logic-orders-test-eu2-01` | `sb-marsis-test-eu2-01` | `sbq-orders-inbound-test` |
| **Production** | `rg-marsis-prod-eu2-01` | `logic-orders-prod-eu2-01` | `sb-marsis-prod-eu2-01` | `sbq-orders-inbound-prod` |

## 4.2 Integration Workflows & Artifacts

| # | Artifact | Artifact Names / Identifiers |
| :--- | :--- | :--- |
| 1 | **Logic App Workflows** | 1. `wf-OrdersInbound-Receive`<br>2. `wf-OrdersToSAP-Process` |
| 2 | **Service Bus Queues** | `sbq-orders-inbound-<env>` (Max Delivery Count: 5, Lock: 5 mins, DeadLetteringEnabled: true) |
| 3 | **Key Vault** | `kv-marsis-<env>-eu2-01` (Managed Identity Auth) |
| 4 | **APIM Endpoint** | `/api/v1/orders/submit` (OAuth 2.0 Client Credentials) |
| 5 | **Liquid Transformation** | `OrderJsonToCanonical.liquid` |
| 6 | **XSLT Transformation** | `CanonicalToSapOrder.xslt` |

---

# 4.3 Logging & Exception Handling

Logging and distributed tracing integrate with the **MARS Common Logger** (Datadog format).

### Logged Fields & Traceability

| Field Name | Workflow 1: `wf-OrdersInbound-Receive` | Workflow 2: `wf-OrdersToSAP-Process` | Error Handler |
| :--- | :--- | :--- | :--- |
| **Processing State** | `Queued` | `Processed` | `Error` |
| **Terminal State** | `Initiated` | `Completed` | `Failed` |
| **correlationId** | `headers('x-correlation-id')` or GUID | Service Bus User Property `correlationId` | Retrieved from context |
| **businessId** | `orderNumber` | `orderNumber` | `orderNumber` / `fileId` |
| **transactionId** | `workflow().runId` | `workflow().runId` | `workflow().runId` |
| **technicalAppName** | `workflow().name` | `workflow().name` | `workflow().name` |
| **severity** | `info` | `info` | `error` |
| **businessMarker** | `Order received and enqueued to Service Bus` | `Order transformed and posted to SAP S/4HANA` | `Detailed error and stack trace` |

---

# 11. Interface Process Details

## Workflow 1: `wf-OrdersInbound-Receive` (HTTP Trigger -> Service Bus)

1. **Trigger (`When_a_HTTP_request_is_received`)**:
   - Exposes POST endpoint via APIM.
   - Request JSON Schema validation enforced on inbound payload.
2. **Initialize Correlation ID (`Initialize_CorrelationId`)**:
   - Extracts incoming `x-correlation-id` header or generates `guid()`.
3. **Log Inbound Request (`Log_Inbound_Start`)**:
   - Sends start marker to Logger with payload metadata and order number.
4. **Publish to Service Bus (`Send_Order_to_ServiceBus_Queue`)**:
   - Target Queue: `@appsetting('Orders_ServiceBus_QueueName')`.
   - Content: Inbound order JSON.
   - User Properties:
     - `correlationId`: `variables('CorrelationId')`
     - `orderNumber`: `triggerBody()?['orderNumber']`
     - `sourceSystem`: `'B2B_PORTAL'`
     - `salesOrg`: `triggerBody()?['salesOrg']`
5. **Log Enqueued Event (`Log_Inbound_Complete`)**:
   - Logs completion marker with Service Bus Message ID.
6. **HTTP Response (`Response_202_Accepted`)**:
   - Status: `202 Accepted`.
   - Body: `{"status": "Accepted", "correlationId": "@{variables('CorrelationId')}", "orderNumber": "@{triggerBody()?['orderNumber']}"}`.

---

## Workflow 2: `wf-OrdersToSAP-Process` (Service Bus Queue -> SAP S/4HANA)

1. **Trigger (`When_a_message_is_received_in_ServiceBus_queue_peek_lock`)**:
   - Queue Name: `@appsetting('Orders_ServiceBus_QueueName')`.
   - Mode: `PeekLock`.
   - Auto-complete: `false`.
2. **Extract Message Properties (`Parse_Message_Metadata`)**:
   - Extracts `correlationId`, `orderNumber`, and `salesOrg` from application properties.
3. **Log Processing Start (`Log_Processing_Start`)**:
   - Emits informational log indicating message consumption.
4. **Lookup Enterprise Metadata (`Invoke_Enterprise_Lookup_API`)**:
   - Calls Enterprise Lookup API with `salesOrg` and `companyCode` to resolve SAP target endpoint and destination instance.
5. **Transform JSON to Canonical (`Transform_Order_JSON_to_Canonical`)**:
   - Action: `Liquid Template (OrderJsonToCanonical.liquid)`.
   - Input: Message body.
6. **Transform Canonical to SAP XML (`Transform_Canonical_to_SAP_XML`)**:
   - Action: `XSLT Transform (CanonicalToSapOrder.xslt)`.
   - Input: Liquid transformation output.
7. **HTTP Post to SAP S/4HANA API (`Post_Order_to_SAP_S4HANA`)**:
   - Endpoint: `@appsetting('SAP_S4HANA_OrderApi_Url')`.
   - Method: `POST`.
   - Headers: `Content-Type: application/xml`, `Authorization: Bearer @{body('Get_SAP_OAuth_Token')?['access_token']}`.
   - Retry Policy: Fixed interval 3 retries, count: 3, interval: `PT10S`.
8. **Check Response Status (`Condition_SAP_Success`)**:
   - **If Status Code == 200 or 201**:
     - Complete message in Service Bus (`Complete_ServiceBus_Message`).
     - Log success marker (`Log_SAP_Posting_Success`).
   - **If Failed / Scopes Exception**:
     - Log error marker to Datadog (`Log_SAP_Posting_Failure`).
     - If non-recoverable schema/mapping error: Dead-letter message with reason `NonRecoverableMappingError` (`DeadLetter_ServiceBus_Message`).
     - If transient: Abandon message (`Abandon_ServiceBus_Message`) to allow retry.

---

# 12. Security & Connectivity Details

| Resource | Authentication Type | Secret / Key Vault Reference |
| :--- | :--- | :--- |
| **Logic App -> Service Bus** | Azure Managed Identity (RBAC: `Azure Service Bus Data Receiver/Sender`) | Managed Identity |
| **Logic App -> Key Vault** | System-Assigned Managed Identity | Key Vault Access Policy / RBAC |
| **Logic App -> SAP S/4HANA** | OAuth 2.0 (Client Credentials Flow) | Client ID: `sap-s4-client-id`<br>Client Secret: `sap-s4-client-secret` |
| **APIM -> Logic App** | Internal VNet Integration / Shared Access Signature | `apim-logicapp-sig` |

---

# 13. Sample Payloads

## 13.1 Source Inbound Payload (JSON)
```json
{
  "orderNumber": "ORD-2026-98124",
  "orderDate": "2026-10-24T08:30:00Z",
  "customerNumber": "CUST-104928",
  "companyCode": "PL01",
  "salesOrg": "1000",
  "currency": "EUR",
  "items": [
    {
      "itemNumber": "10",
      "materialCode": "MAT-CAT-8812",
      "quantity": 120,
      "unitOfMeasure": "KG",
      "netPrice": 45.50
    },
    {
      "itemNumber": "20",
      "materialCode": "MAT-DOG-3319",
      "quantity": 50,
      "unitOfMeasure": "EA",
      "netPrice": 12.00
    }
  ]
}
```

## 13.2 Target SAP S/4HANA Order Payload (XML)
```xml
<?xml version="1.0" encoding="UTF-8"?>
<SalesOrderCreateRequest xmlns="urn:sap-com:document:sap:rfc:functions">
  <OrderHeader>
    <RefDocNumber>ORD-2026-98124</RefDocNumber>
    <DocType>TA</DocType>
    <SalesOrg>1000</SalesOrg>
    <DistrChannel>10</DistrChannel>
    <Division>00</Division>
    <SoldToParty>CUST-104928</SoldToParty>
    <DocDate>20261024</DocDate>
    <Currency>EUR</Currency>
  </OrderHeader>
  <OrderItems>
    <Item>
      <ItemNumber>000010</ItemNumber>
      <Material>MAT-CAT-8812</Material>
      <TargetQty>120</TargetQty>
      <TargetQtyUoM>KG</TargetQtyUoM>
      <NetValue>45.50</NetValue>
    </Item>
    <Item>
      <ItemNumber>000020</ItemNumber>
      <Material>MAT-DOG-3319</Material>
      <TargetQty>50</TargetQty>
      <TargetQtyUoM>EA</TargetQtyUoM>
      <NetValue>12.00</NetValue>
    </Item>
  </OrderItems>
</SalesOrderCreateRequest>
```

---

# 14. Data Mapping Specification

| Source JSON Field | Transformation Rule | Target SAP XML Field | Data Type | Mandatory |
| :--- | :--- | :--- | :--- | :--- |
| `orderNumber` | Direct Map | `OrderHeader/RefDocNumber` | String(35) | Yes |
| `salesOrg` | Direct Map | `OrderHeader/SalesOrg` | String(4) | Yes |
| `customerNumber` | Direct Map | `OrderHeader/SoldToParty` | String(10) | Yes |
| `orderDate` | Format to `YYYYMMDD` | `OrderHeader/DocDate` | String(8) | Yes |
| `currency` | Direct Map | `OrderHeader/Currency` | String(3) | Yes |
| `items[].itemNumber` | Left-pad with zeros to 6 digits | `OrderItems/Item/ItemNumber` | String(6) | Yes |
| `items[].materialCode` | Direct Map | `OrderItems/Item/Material` | String(18) | Yes |
| `items[].quantity` | Numeric value | `OrderItems/Item/TargetQty` | Decimal(13,3) | Yes |
| `items[].unitOfMeasure` | Uppercase | `OrderItems/Item/TargetQtyUoM`| String(3) | Yes |
| `items[].netPrice` | Numeric value | `OrderItems/Item/NetValue` | Decimal(11,2) | No |

---

# 17. Testing Section

## 17.1 Unit & Integration Test Scenarios

| Test Case ID | Scenario Description | Expected Trigger / Input | Expected Result |
| :--- | :--- | :--- | :--- |
| **TC_ORD_01** | Happy Path - Valid Order Ingestion | Valid JSON payload with 2 line items | 202 Accepted; Message in Service Bus; Posted to SAP; Message completed. |
| **TC_ORD_02** | Invalid Schema - Missing `orderNumber` | JSON payload missing mandatory header | 400 Bad Request returned from `wf-OrdersInbound-Receive`; No Service Bus message. |
| **TC_ORD_03** | Transient Downstream Failure | SAP endpoint returns HTTP 503 | `wf-OrdersToSAP-Process` retries 3 times; Abandons lock for subsequent redelivery. |
| **TC_ORD_04** | Poison Message / Non-recoverable Error | Malformed payload in Service Bus queue | `wf-OrdersToSAP-Process` catches error; Dead-letters message with reason code. |

---

# 18. Volumetric & Non-Functional Requirements

| Metric | Target Value |
| :--- | :--- |
| **Average Documents / Day** | ~5,000 orders/day |
| **Peak Documents / Hour** | ~800 orders/hour |
| **Average Document Size** | 15 KB |
| **Max Document Size** | 250 KB |
| **Recovery Point Objective (RPO)** | 0 seconds (Guaranteed message delivery with Azure Service Bus) |
| **Recovery Time Objective (RTO)** | < 15 minutes |
