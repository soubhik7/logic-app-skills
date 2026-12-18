# LLD AIS \- I002659A \- Lucernex \- Fixed Assets

|  |  |
| --- | --- |
| **IFT Number** | REQ\_00657 |
| **Documents (related links - HLD, asset )** | <https://[INTERNAL_HOST_REDACTED]/wiki/spaces/IH/pages/edit-v2/5267652634?> |
| **Product Requirement** | Provide link to the product requirements page (optional) |
| **Solution Architect** | @Christine Khomyk |
| **Documented by** | @Sarkar, Sharmishtha (Contractor) , @Varaprasad Kola |
| **Delivery Team ** | @Varaprasad Kola |

# 1 Introduction

## 1.1 Project Summary

This document describes the technical solution design for integration between Lucernex and Solace (AIS)

## 1.2 Document Objectives

The objective of this Low-Level Design (LLD) document is to describe the detailed technical implementation of the Lucernex-to-SAP S/4 integration for posting lease-accounting journal entries. It defines how journal-entry files are securely received from Lucernex through Mars SFTP, decrypted and validated in Azure Logic Apps, split into individual messages, enriched with routing metadata, transformed into the SAP-required format, and reliably delivered through Azure Service Bus, Solace, and SAP BTP to the SAP S/4 Journal Entry Create API.

The document also describes the Release 0.6 routing enhancements, including the derivation of region, country, and segment from the company code and SAP S/4 instance; dynamic construction of Solace topics; region-specific Solace queue subscriptions and BTP integration flows; and optional test-system routing based on the `System_Instance` value extracted from the source file name. 

Additionally, the LLD establishes the implementation requirements for security, configuration management, message reliability, transformations, monitoring, retry handling, dead-lettering, and operational support. It provides developers, testers, deployment teams, and support teams with a common technical reference for implementing, validating, deploying, and maintaining the integration consistently across environments.

## B2. Change History/Version Control: 

|  | **Version** | **Date** | **Author** | **Description of the Change** |
| --- | --- | --- | --- | --- |
| 1 | 0.1 | 1/8/2025 | Sharmishtha Sarkar | Created |
| 2 | 0.2 | 09/15/2026 | Varaprasad Kola | Release 0.6 related changes - Instance routing, Regional routing |

# 3. Technical Scope:

|  |  | Interface Region | Interface ID | Interface Name | API Enabled | Source Application | Source Format | Source Protocol | Target Application | Target Format | Target Protocol | Business Criticality | Business Event |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Regional | Global | *INT01* | Lucernex - Journal Entry | No | Lucernex | XMLPGP encrypted | *sFTP* | *Solace* | XML | *HTTPS* | *High* | *Batch* |

# 4. Azure Integration Services section 

**Test Routing : **  
As part of Release 0.6, Lucernex may include the target system instance in the source file name, such as `BAU`, `SIT`, or `SIT2`. The Azure Integration Services workflow extracts this value during file processing and stores it as the `System_Instance` message property. No separate routing table is maintained in AIS for this requirement.

When a valid value is identified, AIS logs it and forwards it unchanged with the message to Solace. This property provides the downstream integration layer with the information required to identify the intended test environment. The `System_Instance` value is technical routing metadata and must not modify the journal-entry business payload.

If the file name does not contain a system-instance value, AIS logs that no value was found and sends it as empty, as agreed in the interface contract. This is the expected production behaviour, where test-system information is normally not included in the file name. The absence of `System_Instance` must not prevent the message from being published to Solace.


### Regional Routing

As part of Release 0.6, the integration supports dynamic regional routing of Lucernex journal-entry messages. During file processing, Azure Integration Services extracts `CompanyCode` along with`SAP_S4_Instance` from the business payload. These values are used as routing metadata and do not modify the journal-entry financial data.

AIS uses externally maintained configuration mappings to determine the destination details. The `CompanyCode` is mapped to the applicable **region** and **country**, while `SAP_S4_Instance` is mapped to the corresponding **segment**, such as `petc` or `st`. The mappings must be environment-specific and must not be hard-coded in the Logic App workflow.

After resolving the routing information, AIS constructs the Solace topic using the following format:

```
/fin/afc/s4shared/journalentry/1000/created/v1/live/lucernex/{region}/{country}/na/{segment}
```

Before publishing, AIS validates that region, country, and segment have been resolved successfully. If any mandatory routing value or mapping is missing, processing stops and the error is logged in Datadog. AIS must not derive a value or publish the message to an unrelated default regional topic.

When onboarding a new region, the required company-code and SAP-instance mappings, regional Solace queue subscription, and corresponding downstream BTP integration flow must be configured. Datadog logs must capture the resolved routing values and final topic to provide end-to-end traceability.

## 4.1.1 AS IS Low Level Design details 

## 4.2 Integration Component 

| **#** | **Artifact** | **Artifact Names** |
| --- | --- | --- |
| 1 | APIM | NA |
| 2 | Logic Apps | Logic App instance: `logic-lucernex-<env>-eu2-01` workflows: 1. `wf-MarsSFTP2ASB-JournalEntry` 1. `wf-ASB2Solace-JournalEntry` |
| 3 | Service Bus | Namespace `sb-marsis-<env>-eu2-01`.**New queues (with DLQ):** 1. `sbq-lucernexjournalentry-lucernextosolace-<env>` |
| 4 | Storage Account | NA |
| 5 | Key Vault | `kv-marsis-<env>-eu2-01` |
| 6 | Integration Account | NA |
| 7 | DB: Azure SQL/Cosmos DB | BAI Lookup API [Enterprise Lookup Service - Integration Hub - Confluence](https://[INTERNAL_HOST_REDACTED]/wiki/spaces/IH/pages/5267260084/Enterprise+Lookup+Service) |
| 8 | IBM MQ | NA |

##  4.3 Connectivity details 

| **Component Name** | **Development** | **TEST/UAT** | **Production** |
| --- | --- | --- | --- |
| Logic App resource group | `rg-marsis-np-eu2-01` | `rg-marsis-test-eu2-01` | `rg-marsis-prod-eu2-01` |
| External Endpoint - Solace Topic Endpoint | <https://glb-cus-saz-use2-dev01.internal-messaging.effem.com:9443/fin/afc/s4shared/journalentry/1000/created/v1/live/lucernex/glob/ww/na/>{segment} | <https://glb-cus-saz-use2-test01.internal-messaging.effem.com:9443/fin/afc/s4shared/journalentry/1000/created/v1/live/lucernex/glob/ww/na/>{segment} | <https://marsglbcusprod-primary.internal-messaging.effem.com:9443/fin/afc/s4shared/journalentry/1000/created/v1/live/lucernex/glob/ww/na/>{segment} |
| Ports Details   | 443 | 443 | 443 |
| IP details to be whitelisted   |  |  |  |
| License Details   |  |  |  |
| ITSA (If applicable) |  |  |  |


## 4.4 High level Data flow Details

      Sequence diagram

## 4.5 High level Data flow Details

#  **Lucernex to Solace Integration:**

## Lucernex to SAP S/4 — Journal Entry Posting

1. Lucernex generates the Journal Entry file and places it in the configured Mars SFTP location. The source file name may contain an optional test `System_Instance` value, such as `BAU`, `SIT`, or `SIT2`.
2. Azure Logic App workflow `wf-MarsSFTP2ASB-JournalEntry`, hosted in `logic-lucernex-<env>-eu2-01`, is triggered when a new file becomes available in the configured SFTP folder.
3. Store SFTP credentials, PGP keys, API credentials, Service Bus connection information, and other sensitive configuration securely in Azure Key Vault. The Logic App should access Key Vault through managed identity wherever supported.
4. Validate the inbound file name, file extension, file size, and content. Confirm that the file is not empty and follows the agreed Lucernex Journal Entry file structure.
5. Perform PGP decryption of the inbound file. If decryption fails, stop processing, log the file reference and error details in Datadog, and create a ServiceNow incident where required.
6. Parse the decrypted file and validate the mandatory Journal Entry header and line-item fields before continuing with downstream processing.
7. Extract the file name, transaction ID, correlation ID, company code, SAP S/4 instance, and other required identifiers for end-to-end monitoring. Log the start of processing through the MARS Global Logger into Datadog.
8. Invoke the BAI lookup API using the company code and SAP S/4 instance to retrieve the routing information required for the message. The lookup resolves:

- `CompanyCode` to `Region` and `Country`
- `SAP_S4_Instance` to `Segment`

1. **Release 0.6 test-routing change:** Extract the optional `System_Instance` value from the Lucernex file name. If a valid value is found, log it and include it in the message header or Service Bus application properties. If no value is found, omit the property or send it empty.
2. Split the source file into individual Journal Entry messages or logical Journal Entry groups. For each entry, construct an Azure Service Bus message containing the business payload and the following application properties where available:

- `Message`
- `messageId`
- `correlationId`
- `sapS4Instance`
- `region`
- `country`
- `segment`
- `regionalRouting`
- `System_Instance`
- `companyCode`

1. Publish the array of Journal Entry messages to the configured Azure Service Bus queue. Configure the queue for reliable delivery, appropriate lock duration, message TTL, retry handling, and dead-lettering.
2. Archive and remove the Lucernex source file from the active SFTP location only after all Journal Entry messages have been published successfully to Azure Service Bus. Log the file status, total record count, and published-message count in Datadog.
3. Azure Logic App workflow `wf-ASB2Solace-JournalEntry` is triggered when a message arrives in the Azure Service Bus queue. Configure the trigger in **peek-lock mode** so that the message is completed only after successful publication to Solace.
4. Extract the Journal Entry identifiers and routing properties from the Service Bus message. Log the message ID, correlation ID, company code, region, country, segment, `System_Instance`, and constructed Solace topic in Datadog.
5. Invoke the BAI lookup API to retrieve any account mapping or configuration required for the SAP Journal Entry transformation.
6. Apply a Liquid transformation to convert the Lucernex JSON payload into the agreed intermediate structure. Source fields not included in the approved mapping specification must remain unmapped.
7. Apply an XSLT transformation to convert the Lucernex JE message into the final XML structure required by the SAP S/4 Journal Entry Create API.
8. Publish the transformed message to Solace using the dynamically constructed regional topic. The Solace endpoint URL and authentication details must be maintained as environment-specific configuration and must not be hard-coded in the workflow.
9. Solace applies topic subscriptions and guaranteed-delivery routing to deliver the message to the appropriate regional queue. The preferred subscription pattern is:

```
   /fin/afc/s4shared/journalentry/1000/created/v1/live/lucernex/{region}/{country}/na/{segment}
```

1. Before publishing, AIS validates that region, country, and segment have been resolved successfully. If any mandatory routing value or mapping is missing, processing stops and the error is logged in Datadog. AIS must not derive a value or publish the message to an unrelated default regional topic.
2. The corresponding regional SAP BTP integration flow consumes the message from Solace. Separate regional queues and BTP integration flows may be configured for destinations such as SAP S/4 EU and SAP S/4 Americas.

**sFTP process**

1. Lucernex sends sFTP request to [INTERNAL_IP_REDACTED]:22 
2. Azure Load Balancers receives Traffic and send to Firewall ([INTERNAL_IP_REDACTED], [INTERNAL_IP_REDACTED] or [INTERNAL_IP_REDACTED]) on TCP/8003.
3. From DMZ Firewall it must have a NAT Policy translating TCP/8003 to [INTERNAL_IP_REDACTED] on tcp/22 OR [INTERNAL_IP_REDACTED] on tcp/22
4. From DMZ Firewall there should be security policy allowing connections from old Lucernex IP addresses to public zone (untrust)


- Azure Logic App → Solace :   Basic authentication
- Mars sFTP : SSH keys

Azure Landscape


# 11. Interface Process Details:

Please  provide the functional and techinical details of the  development.  Please replicate the section for each interface in scope.


#  12. Source and Target Connectivity Details (Security related concern):

| **Component Name** | **Development** | **TEST/UAT** | **Production** |
| --- | --- | --- | --- |
| Mars sFTP | Non prod [\\\\[INTERNAL_IP_REDACTED]\\SFTP-DEV\\FTP\_GG\_DEV\_LUCERNEX](file://[INTERNAL_IP_REDACTED]/SFTP-DEV/FTP_GG_DEV_LUCERNEX) \\\\azr-we-w-sftp.mars-ad.net\\SFTP-DEV\\FTP\_GG\_DEV\_LUCERNEX\\  - VDIDEV-   \\\\AZR-WE-W-SFTP.mars-ad.net\\SFTP-DEV\\FTP\_GG\_DEV\_LUCERNEX How many sFTP environments We have preProd and int also given the path below for DEV, UAT and PRODDev - \\\\AZR-WE-W-SFTP.mars-ad.net\\SFTP-DEV UAT - \\\\AZR-WE-W-SFTP.mars-ad.net\\SFTP-UATPROD - \\\\AZR-WE-W-SFTP.mars-ad.net\\SFTP-PROD | sFTP pathsTEST - \\\\AZR-WE-W-SFTP.mars-ad.net\\SFTP-UAT\\FTP\_GG\_UAT\_LUCERNEX | PROD- \\\\AZR-WE-W-SFTP.mars-ad.net\\SFTP-PROD\\FTP\_GG\_PROD\_LUCERNEX |
| PGP encryption ( kleopatra) | KeyVault - kv-marsis-np-eu2-01  public key Secret - Finance-Lucernex-JournalEntry-PGPPublicKey private Key Secret - Finance-Lucernex-JournalEntry-PGPPrivateKeypasscode Secret  - lucernexjournalentry-PGPPrivateKeypassword | KeyVault - kv-marsis-test-eu2-01public key Secret - Finance-Lucernex-JournalEntry-PGPPublicKeyprivate Key Secret - Finance-Lucernex-JournalEntry-PGPPrivateKeypasscode Secret  - lucernexjournalentry-PGPPrivateKeypassword | KeyVault - kv-marsis-prod-eu2-01public key Secret - Finance-Lucernex-JournalEntry-PGPPublicKeyprivate Key Secret - Finance-Lucernex-JournalEntry-PGPPrivateKeypasscode Secret  - lucernexjournalentry-PGPPrivateKeypassword |
|  |  |  |  |

# 13. Sample Payloads:

| Interface ID | **Country** | Schema |
| --- | --- | --- |
|  | Lucernex Input File |  |
|  | S/4 File |  |


# 14. Data Mapping:

[https://[INTERNAL_HOST_REDACTED]/:x:/r/sites/DigitalCorePhase1-02-FinanceNEW/\_layouts/15/Doc.aspx?sourcedoc={[DOCUMENT_ID_REDACTED]}&file=DeliveryKit\_SharedTemplate\_FI\_DA0002659\_Lucernex to SAP Interface\_V.01.xlsx&action=default&mobileredirect=true](https://[INTERNAL_HOST_REDACTED]/:x:/r/sites/DigitalCorePhase1-02-FinanceNEW/_layouts/15/Doc.aspx?sourcedoc=%7BC6E76625-AF81-4B59-B61D-B052CEF7B234%7D&file=DeliveryKit_SharedTemplate_FI_DA0002659_Lucernex%20to%20SAP%20Interface_V.01.xlsx&action=default&mobileredirect=true)

#  15. DB Configurations:

| **Direction** | **Json files** |
| --- | --- |
| Outbound |  |

# 16. Authentication/Security:

| **Authentication Type** | **Authentication** | **Secrets (Key Vault)** |
| --- | --- | --- |
| AIS to Service Bus / Cosmos / Key Vault | Managed Identity (RBAC) |   |
| sFTP to AIS | ssh key | `lucernexjournalentry-*` |
| AIS to Solace | Basic Authentication | `lucernexjournalentry-*` |
|  |  |  |

# 17. TEST Section

##   17.1 Unit Test Results

This should be attached by the development team.

##   17.2 Test Scenarios and expected results:

         This should be attached by the development team.

##   17.3 Postman Collection

This should be attached by the development team.

# 18. Volumetric Data:

| Interface ID | Average Doc per day | Max Doc per day | Average Doc per hour | Max Doc per hour | Avg doc Size (MB) | Max doc Size (MB) | Application calls per Transaction | 1 year growth (%) | Seasonality | Working Days | Working Hours |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| *INT01* | *\<1 File,\~ 200 messages* | *\<1 File, \~275 Messages* | *\<10* | *\<10* | *0.15 per* | *0.4\`* | 1 | 2 | No | 5 | 12 |

# 19. Logging & Exception Handling:

Logging, monitoring and exception handling is done using generic logger with Datadog integration 

1. The subscriber Logic App will log messages and errors in DataDog. Reference : [https://dev.azure.com/MarsDevTeam/Azure IS/\_wiki/wikis/Azure-IS.wiki/30009/Azure-IS-Logger](https://dev.azure.com/MarsDevTeam/Azure%20IS/_wiki/wikis/Azure-IS.wiki/30009/Azure-IS-Logger)

 **Logging**:

- Use the MARS Global Logger and Datadog for start, informational, warning, error and completion logs.
- Include the following trace fields where available:
    - File name
    - Journal-entry ID
    - Company code
    - SAP S/4 instance
    - Region
    - Country
    - Segment
    - Constructed Solace topic
    - `System_Instance`
    - Selected SAP destination
    - Message ID
    - Correlation ID
- For test routing, log whether the destination was selected through:
    - Existing/default routing
    - `System_Instance` override
- Generate a warning when `route_enabled` is active but the `System_Instance` header is empty or unrecognized.
- Generate an error when mandatory production regional-routing configuration is missing.
- Do not log credentials, PGP keys or complete financial payloads.
- Create a ServiceNow incident for critical failures and failures that remain unresolved after retry exhaustion.

**Exception and Retry Handling:**

- SFTP connectivity and file-download failures should follow the configured transient retry policy.
- PGP decryption, malformed-file and mapping-validation failures are non-retryable and must be logged with the source file reference.
- Service Bus messages must use peek-lock processing and be completed only after successful publication to Solace.
- Solace connectivity and temporary downstream failures should be retried according to the approved retry policy.
- After retry exhaustion, dead-letter the Service Bus message with:
    - Original payload
    - File name
    - Error details
    - Retry or delivery count
    - Region, country and segment
    - Constructed Solace topic
    - `System_Instance`
    - Message ID and correlation ID
- A missing test-routing value must not cause message failure when the default route is valid.
- Missing mandatory regional-routing mappings must not silently use an unrelated destination.

# 20. Open Topics:

|  | **Topic Name** | **Description** |
| --- | --- | --- |
| 1 | Connection Details   | NIL |

# 21. Platform Review Recommendations

Release 0.6 - Review date 22 Sep 2026
[https://dev.azure.com/MarsDevTeam/Azure%20IS/\_workitems/edit/1559187](https://dev.azure.com/MarsDevTeam/Azure%20IS/_workitems/edit/1559187)

Review date: 21 March 2025

Audience : Platform Team ( <[EMAIL_REDACTED]>, <[EMAIL_REDACTED]>, <[EMAIL_REDACTED]>)

Approved by Platform Team


| **Recommendation Item** | **Development Team Remarks (Comment on Resolution)** | **Status (open, resolved, postponed)** | **Comments to Postponed Status** |
| --- | --- | --- | --- |
| Generic Utility : A generic utility needs to be developed to poll the data from sFTP location. A log file needs to be created that the partner can access to view the upload time, errors if any. | This needs a discussion with the Platform Team to build and asset or re-usable template. | Open | The Platform Team will work to create the asset or a re-usable template. |
| The chunked messages should be published in a Service Bus queue and then sent to Solace. | Changes are done in the workflow | Resolved |  |
| Mars sFTP , backup the file in a sFTP Archive folder | Changes are done in the workflow | Resolved |  |

# 22. ITSA Information (if applicable)

|  | Landscape | IP Address(Source Application Server) | Middleware details | IP Addresses(Target Application Server) | Ports (TCP or UDP ) | Rule Comments / Purpose of Connection |
| --- | --- | --- | --- | --- | --- | --- |
| 1 |  |  |  |  |  |  |
| 2 |  |  |  |  |  |  |
| 3 |  |  |  |  |  |  |
| 4 |  |  |  |  |  |  |
| 5 |  |  |  |  |  |  |
| 6 |  |  |  |  |  |  |
| 7 |  |  |  |  |  |  |
| 8 |  |  |  |  |  |  |

 
