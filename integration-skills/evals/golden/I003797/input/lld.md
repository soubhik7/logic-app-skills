# LLD AIS \- I003797 \- Teta Payroll




|  |  |
| --- | --- |
| WRICEF ID/ Request Id | I003797 REQ\_00074 |
| **Documents (related links - HLD, asset )** | [HLD - I003797 - Teta Payroll](https://marsaoh.atlassian.net/wiki/spaces/IH/pages/5535236099/HLD+-+I003797+-+Teta+Payroll)[teta-fin-sys](https://marsaoh.atlassian.net/wiki/spaces/IH/pages/6104743937/teta-fin-sys) |
| **Product Requirement** | Provide link to the product requirements page (optional) |
| **Solution Architect** | @Christine Khomyk |
| **Documented by** | @Sarkar, Sharmishtha (Contractor) |
| **Delivery Team ** | @Hemantha Boyina |
| **Segment** | Petcare |

# 1 Introduction

## 1.1 Project Summary

The TETA Payroll Integration project aims to establish a modern, automated interface between the TETA payroll system and SAP S/4 HANA for Royal Canin Poland entities as part of the EOS Poland Pilot Release 0.5. This integration replaces the existing TETA to 1Navision integration with a cloud-native solution using Azure Integration Services and SAP BTP.

The project enables automated posting of payroll accounting documents including monthly salary calculations, benefits, tax deductions, bonuses, and occasional payments directly into S/4 HANA using standard SAP APIs. The solution supports both CSV file transfer via SFTP and direct API integration patterns to accommodate TETA system capabilities.

This integration is critical for Royal Canin Poland's migration from legacy 1Navision to S/4 HANA, ensuring continuity of payroll operations while modernizing the integration architecture with enhanced monitoring, error handling, and scalability.

## 1.2 Document Objectives

## B2. Change History/Version Control: 


|  | **Version** | **Date** | **Author** | **Description of the Change** |
| --- | --- | --- | --- | --- |
| 1 | 0.1 | 1-09-2025 | Sharmishtha Sarkar | Initial Draft |

# 3. Technical Scope:

| Interface ID | Source Application | Source Format | Source Protocol | Target Application  |  Target Format | Target Protocol  | Caching Req?  | On-Prem Connectivity?  | Data Classification  |  Business Criticality | SLA  | Process Complexity  |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| REQ\_00074 | Teta Payroll | json | HTTP | Solace | XML | HTTP | No | No | Confidential | Medium | None | Simple |

# 4. Azure Integration Services section 

## 4.1.1 Low Level Design details 

## 4.2 Integration Component 

|  |  |  |  |  |  |  |  |
| --- | --- | --- | --- | --- | --- | --- | --- |
| GitHub: |  |  |  |  |  |  |  |
| **Environment** | **LogicApp** | **Workflow** | **ServiceBus** | **Queue** | **Cosmos** | **Database** | **Container** |
| rg-marsis-np-eu2-02 | logic-tetapetcfinsys-np-eu2-01 | wf-TetaToASB-Publish wf-ASBToSolace-Publish | sb-marsis-np-eu2-01 | sbq-tetapetcfinsys-np | cosmos-marsisnpeu201 | NA | NA |
| rg-marsis-test-eu2-02 | logic-tetapetcfinsys-test-eu2-01 | wf-TetaToASB-Publish wf-ASBToSolace-Publish | sb-marsis-np-eu2-01 | sbq-tetapetcfinsys-test | cosmos-marsistesteu201 | NA | NA |
| rg-marsis-prod-eu2-02 | logic-tetapetcfinsys-prod-eu2-01 | wf-TetaToASB-Publish wf-ASBToSolace-Publish | sb-marsis-prod-eu2-01 | sbq-tetapetcfinsys-prod | cosmos-marsisprodeu201 | NA | NA |

| **#** | **Artifact** | **Artifact Names** |
| --- | --- | --- |
| 1 | APIM | [tetafinsys](https://apimanagement.hosting.portal.azure.net/apimanagement/Content/1.1178.3.1/apimap//apimap-apis/index.html?clientOptimizations=undefined&l=en.en-us&trustedAuthority=https%3A%2F%2Fportal.azure.com&shellVersion=undefined#) |
| 2 | ClientId & Key vault Secret Name | tetapetcfinsys-Mars-ClientID & 1f39d0df-4597-4cae-aa8c-8b38e9c5dd95 |
| 4 | Storage Account | NA |
| 5 | Key Vault | [kv-marsis-np-eu2-01](https://portal.azure.com/#resource/subscriptions/2d2ae2ca-7228-4391-af4a-793ebcf81657/resourceGroups/rg-marsis-np-eu2-01/providers/Microsoft.KeyVault/vaults/kv-marsis-np-eu2-01) |
| 6 | Integration Account | NA |
| 7 | DB: Azure SQL/Cosmos DB | BAU Lookup asset SQL Server, [cosmos-marsisnpeu201](https://portal.azure.com/#resource/subscriptions/2d2ae2ca-7228-4391-af4a-793ebcf81657/resourceGroups/rg-marsis-np-eu2-01/providers/Microsoft.DocumentDB/databaseAccounts/cosmos-marsisnpeu201) |

##  4.3 Logging & Exception Handling 

Logging, monitoring and exception handling is done using **MARS Common Logger** with Datadog integration which is documented at [MARS Common Logger Details - Overview](https://dev.azure.com/MarsDevTeam/Azure%20IS/_wiki/wikis/Azure-IS.wiki/32386/MARS-Common-Logger-Details). 

Below fields will be logged by ** teta-fin-sys** layer. 

|  |  |  |  |
| --- | --- | --- | --- |
| **FieldName** | **Workflow 1 **wf-TetaToASB-Publish | **Workflow 2 **wf-ASBToSolace-Publish | **Error** |
| **additionalProperty** |   |   |   |
| Processing State | Queued | Processed | Error |
| TerminalState | Initiated |  Completed |   |
| **correlations** |   |   |   |
| correlationId | \[GUID\] | \[GUID\] | \[GUID\] |
| businessId | FileName | FileName | FileName |
| messageId | \[Workflow.RunId\] | \[Workflow.RunId\] | \[Workflow.RunId\] |
| **businessApplicationName** |   |   |   |
| current | AIS | AIS | AIS |
| previous | TetaPayroll | AIS | \<TetaPayroll/AIS\> |
| **transactionId** |   |   |   |
| current | \[Workflow.RunId\] | \[Workflow.RunId\] | \[Workflow.RunId\] |
| previous | NA | \[Workflow.RunId\]  of the previous Workflow | \<NA/ \[Workflow.RunId\]  of the previous Workflow\> |
| **technicalApplicationName** |   |   |   |
| current | workflow().name | workflow().name | workflow().name |
| previous |  TetaPayroll | workflow().name |   |
| **applicationTimestamp** | \[yyyy-MM-ddTHH:mm:ssZ\] | \[yyyy-MM-ddTHH:mm:ssZ\] | \[yyyy-MM-ddTHH:mm:ssZ\] |
| **businessMarker** | Payroll Data retrieved from Teta | AIS: Journal Entry Data successfully sent to Solace | Raw error message |
| **environment** | \[dev/test/production\] | \[dev/test/production\] | \[dev/test/production\] |
| **message** | \[base 64 encoded payload\] | \[base 64 encoded payload\] | \[base 64 encoded payload\] |
| **messageSchemaName** | Payroll | Payroll | \[entity\] |
| **messageSize** | 0 | 0 | 0 |
| **mediaType** | json | XML | \<XML/Json\> |
| **serverName** | logic-tetapetcfinsys-\<env\>-\<region\>-\<instance\> | logic-tetapetcfinsys-\<env\>-\<region\>-\<instance\> | logic-tetapetcfinsys-\<env\>-\<region\>-\<instance\> |
| **severity** | info | info | error |
| **technicalMarker** | workflow().name | workflow().name | workflow().name |
| BulkBusinessID | All Document No.  in Teta Payload | All Document No.  in Teta Payload | All Document No.  in Teta Payload |

# 10. Solace Section

## 10.1.1 AS IS Low Level Design details

## 10.1.2 To BE Low Level Design details 

## 10.2 Integration Component 

| [**S.No**](http://s.no/) | **Message Type** | **Environment** | **Topic Structure** | **Topic Subscriptions** |
| --- | --- | --- | --- | --- |
| 1 | expense | Dev | fin/afc/s4petc/expense/1000/created/v1/live/mxp/glob | fin/afc/s4petc/expense/1000/created/v1/live/mxp/glob |

| **Message Type** | **Domain** | **Topic Domain** | **Schemas/Events** | **ACL Profile** | **Client Profile** | **Queue Name** |
| --- | --- | --- | --- | --- | --- | --- |
| expense | fin/afc/s4petc | fin/afc/s4petc | expense/1000/created/v1 | fin-ais-solace-acl | fin-ais-solace-cp | q-s4-petc-fin-sys-expense |

## 10.3 Connectivity details 

| **Component Name** | **Development** | **TEST/UAT** | **Production** |
| --- | --- | --- | --- |
| License Details   |  |  |  |
| ITSA (If applicable) |  |  |  |
|  |  |  |  |
|  |  |  |  |

## 10.4 High level Data flow Details

      Sequence diagram

# 11. Interface Process Details:

1. Azure exposes an API ( with Oauth2.0 authentication) for Teta to send data.
2. Teta sends the json payload in the API. 

    POST [https://](https://apim-marsis-np-eu2-01.mars/crossblacklinefinafcsys/JournalEntryDocumentPost)`marsis-np.cloud-effem.com`[/](https://apim-marsis-np-eu2-01.mars/crossblacklinefinafcsys/JournalEntryDocumentPost)xxxxxxxx    A cloudflare URL is exposed for Teta to send the data.
3. The workflow wf-TetaToASB-Publish   will publish the message to the Service Bus queue. Any failure to log to a ASB queue, an error is created in DataDog.
4. A workflow  wf-ASBToSolace-Publish picks the message from Service Bus Queue. **No Debatching** , JE ( Journal Entry)  S/4 file can accept multiple JEs. The file is transformed to a format required by S/4 API and published to a Solace Topic. Any error in transformation/ publishing to Service Bus Queue, an error is logged in DataDog. The message is not moved to DLQ.   The entire payload fails and an error is logged in DataDog. Teta will re-send the error file again.
5. Teta confirmed that no more than 600 Items per JE will be sent by Teta Payroll. 
6. Topic:  
fin/afc/s4petc/expense/1000/created/v1/live/teta/glob/ww
7. Teta will correct and re-send the file again for processing.
8. Additionally, it has been confirmed by RC team that a new entity will be created as a complete copy of our Poland entity Pilot to be used for testing purposes as not to disrupt Live operations, therefore the pathway on the SFTP where the test file will be placed is the following:[\\\\Mobilexpense\\crushftp\\FTP\\LOGI\\GROUP\\29\_Royal\_Canin\\Accounting\\551](file://mobilexpense/crushftp/FTP/LOGI/GROUP/29_Royal_Canin/Accounting/5512)

Delivery Kit : [https://team.effem.com/:x:/r/sites/EOSTransformationDeliveryTeam/\_layouts/15/Doc.aspx?sourcedoc={EE7EC00F-9922-4C4D-872C-06FD403C79B5}&file=DeliveryKit\_I003797\_FIN\_Payroll Interface.xlsx&action=default&mobileredirect=true](https://team.effem.com/:x:/r/sites/EOSTransformationDeliveryTeam/_layouts/15/Doc.aspx?sourcedoc=%7BEE7EC00F-9922-4C4D-872C-06FD403C79B5%7D&file=DeliveryKit_I003797_FIN_Payroll%20Interface.xlsx&action=default&mobileredirect=true)

FSD :  [FSD\_Petcare\_I003797\_FIN\_Payroll - TETA\_Inbound\_V1.1.docx](https://team.effem.com/:w:/r/sites/DigitalCorePetcare/_layouts/15/Doc.aspx?sourcedoc=%7BC1B16599-EB29-406A-89AD-A7EDB5A3599D%7D&file=FSD_Petcare_I003797_FIN_Payroll%20-%20TETA_Inbound_V1.1.docx&action=default&mobileredirect=true)

#  12. Source and Target Connectivity Details (Security related concern):

| **Component Name** | **Development** | **TEST/UAT** | **Production** |
| --- | --- | --- | --- |
| AIS APIm API | 1.  POST [https://](https://apim-marsis-np-eu2-01.mars/crossblacklinefinafcsys/JournalEntryDocumentPost)`marsis-np.cloud-effem.com`[/](https://apim-marsis-np-eu2-01.mars/crossblacklinefinafcsys/JournalEntryDocumentPost)xxxxxxxx    A cloudflare URL is exposed for Teta to send the data. |  |  |

# 13. Sample Payloads:

| **Request Type** | **Source Payload** | **Target Payload** |
| --- | --- | --- |
| Request Payload from Teta | [demo.json](https://team.effem.com/sites/IHUB-DigitalCoreSharedTemplateDeliveryTeam-Finance/_layouts/15/download.aspx?UniqueId=68bdf2e680614e4ab5ef6cf5f9a445c2&e=e4yFep) |   S/4 Journal Entry[https://team.effem.com/sites/IHUB-DigitalCoreSharedTemplateDeliveryTeam-Finance/Shared Documents/Forms/AllItems.aspx?id=%2Fsites%2FIHUB-DigitalCoreSharedTemplateDeliveryTeam-Finance%2FShared Documents%2F2. Design%2FMXP%2FS4Payload\_F2.xml&parent=%2Fsites%2FIHUB-DigitalCoreSharedTemplateDeliveryTeam-Finance%2FShared Documents%2F2. Design%2FMXP](https://team.effem.com/sites/IHUB-DigitalCoreSharedTemplateDeliveryTeam-Finance/Shared%20Documents/Forms/AllItems.aspx?id=%2Fsites%2FIHUB%2DDigitalCoreSharedTemplateDeliveryTeam%2DFinance%2FShared%20Documents%2F2%2E%20Design%2FMXP%2FS4Payload%5FF2%2Exml&parent=%2Fsites%2FIHUB%2DDigitalCoreSharedTemplateDeliveryTeam%2DFinance%2FShared%20Documents%2F2%2E%20Design%2FMXP) |

# 14. Data Mapping:

[https://team.effem.com/:x:/r/sites/EOSTransformationDeliveryTeam/\_layouts/15/Doc.aspx?sourcedoc={EE7EC00F-9922-4C4D-872C-06FD403C79B5}&file=DeliveryKit\_I003797\_FIN\_Payroll Interface.xlsx&action=default&mobileredirect=true](https://team.effem.com/:x:/r/sites/EOSTransformationDeliveryTeam/_layouts/15/Doc.aspx?sourcedoc=%7BEE7EC00F-9922-4C4D-872C-06FD403C79B5%7D&file=DeliveryKit_I003797_FIN_Payroll%20Interface.xlsx&action=default&mobileredirect=true)

#  15. DB Configurations:

| **Direction** | **Json files** |
| --- | --- |
| Outbound | NA |

# 16. Authentication/Security:

The AIS API is exposed by Oauth 2.0 authentication.

AIS to Solace : Basic Authentication


# 17. TEST Section

##   17.1 Unit Test Results

This should be attached by the development team.

##   17.2 Test Scenarios and expected results:

         This should be attached by the development team.

##   17.3 Postman Collection

This should be attached by the development team.

# 18. Volumetric Data:

| Interface ID | Average Doc per day | Max Doc per day | Average Doc per hour | Max Doc per hour | Max Doc per min | Avg doc Size (MB) | Max doc Size (MB) | Application calls per Transaction | 1 year growth (%) | Seasonality | Working Days | Working Hours | \[new\] Frequency | **(NEW)** **RTO ** | **(NEW) RPO** |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| REQ\_00074 | 1 | 1 | 0 | 0 | 0 | 0.005 | 0.005 | 1 | N/A | N/A | 5 | 9-17 | 1 p.d. |  |  |

# 20. Open Topics:

|  | **Topic Name** | **Description** |
| --- | --- | --- |
| 1 | Connection Details   | NIL |
| 2 | No of JE in 1 Payroll payload | confirmed by functional |

# 21. Platform Review Recommendations


Review date: .2 Sept 2025.

Release note: \<put link here\>

| **Recommendation Item** | **Development Team Remarks (Comment on Resolution)** | **Status (open, resolved, postponed)** | **Comments to Postponed Status** |
| --- | --- | --- | --- |
|  The LLD diagram should be updated to include all the workflow steps and schema details exchanged between the systems. | * added* | *Resolved* |  |
| Platform Team | Reviewed | Approved | 9-9-2025-SEB-approved and platform recommendation included |

# 22. ITSA Information (if applicable)

|  | Landscape | IP Address(Source Application Server) | Middleware details | IP Addresses(Target Application Server) | Ports (TCP or UDP ) | Rule Comments / Purpose of Connection |
| --- | --- | --- | --- | --- | --- | --- |
| 1 |  |  |  |  |  |  |

 
