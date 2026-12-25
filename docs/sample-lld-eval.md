# LLD: ORD-001 Order to Warehouse API

Sample design for testing the extension and its eval. All names and values are fictional.

# 0. Document control
| Item | Value |
| :--- | :--- |
| Integration ID | ORD-001 |
| Version | 1.0 |
| Status | Approved for build |

# 1. Purpose and scope
The order system puts every released order as a JSON message on an Azure Service Bus queue. This workflow reads each message, checks it, maps it to the warehouse format and posts it to the Warehouse REST API through Azure API Management.

| Aspect | Value |
| :--- | :--- |
| Source | Azure Service Bus queue (JSON) |
| Target | Warehouse REST API through APIM (JSON, HTTPS) |
| Pattern | Asynchronous, one message per run, at-least-once delivery |
| Application profile | A (Service Bus, Try / Catch) |

# 2. Components
| Component | Name | Notes |
| :--- | :--- | :--- |
| Workflow | wf-OrdertoWarehouse-Order | New, stateful. The only workflow of this interface |
| Queue | app setting Order-SourceQueue | Lock duration 5 minutes, max delivery count 10, duplicate detection on (window 1 day) |
| Service Bus connection | serviceBus | Built-in connector, connection string from app setting serviceBus_connectionString |
| Liquid map | Order-Warehouse.liquid | JsonToJson, in the Maps folder of the Logic App (source LogicApp). The file exists. The workflow only refers to its name and passes its output on unchanged (sample in Section 4.3) |

The Warehouse API is called with a plain HTTP action. No other shared component is used.

# 3. Trigger contract
- Queue from app setting Order-SourceQueue, peek-lock, one message per run.
- Content type application/json, UTF-8, at most 256 KB.
- The sender sets the messageId of the message to the order number. It is the business key and the correlation id.

# 4. Data flow
1. Receive the message in peek-lock mode.
2. Set the variables of Section 5.
3. Parse the message content as JSON against the schema of Section 4.1.
4. Check the order: orderNumber is not empty and quantity is greater than 0. Empty means missing, null, an empty text or only spaces. If the check fails, dead-letter the message with reason InvalidOrder and end the run as Failed. The Warehouse API is not called and nothing is retried.
5. Map the order with Liquid map Order-Warehouse.liquid (JsonToJson). Input: the parsed order.
6. Send the result of step 5 with POST {Order-ApiBaseUrl}/v1/orders and the headers of Section 4.2. The base address has no slash at the end. Retry: fixed, 3 times, every 10 seconds (PT10S). Timeout of one call: 1 minute (PT1M).
7. Complete the message after the Warehouse API answered with HTTP 2xx.

## 4.1 Order schema
| Field | Type | Required |
| :--- | :--- | :--- |
| orderNumber | string | Yes |
| orderDate | string | Yes |
| sku | string | Yes |
| quantity | integer | Yes |
| warehouse | string | Yes |
| comment | string | No |

## 4.2 Request to the Warehouse API
| Header | Value |
| :--- | :--- |
| Content-Type | application/json |
| Ocp-Apim-Subscription-Key | app setting Order-ApiSubscriptionKey |
| Idempotency-Key | messageId of the message |
| x-correlation-id | messageId of the message |

The body is the output of the map as JSON, sent as it is. Any 2xx means the order is accepted. The response body is not used. 4xx and 5xx are errors (Section 6).

## 4.3 Sample of the map
Input (the parsed order):

```json
{ "orderNumber": "SO-1001", "orderDate": "2026-01-15", "sku": "ABC-1", "quantity": 5, "warehouse": "WH01", "comment": "Leave at gate 2" }
```

Output (body of the request; the workflow does not check it):

```json
{ "externalOrderId": "SO-1001", "orderDate": "2026-01-15", "warehouseCode": "WH01", "lines": [ { "sku": "ABC-1", "quantity": 5 } ], "remark": "Leave at gate 2" }
```

# 5. Variables
| Name | Type | Value |
| :--- | :--- | :--- |
| CorrelationId | string | messageId of the message |

# 6. Error handling
| Failed step | Error | Reason | Description | Run status |
| :--- | :--- | :--- | :--- | :--- |
| 3 Parse | Content is not JSON or does not match the schema | InvalidMessage | Error message of the failed action | Failed |
| 4 Check | orderNumber is empty or quantity is 0 or less | InvalidOrder | Order number is empty or quantity is not greater than 0 | Failed |
| 5 Map | Liquid error | TransformFailed | Error message of the failed action | Failed |
| 6 Send | HTTP status code 400 to 499 | WarehouseRejected | Error message of the failed action | Failed |
| 6 Send | Any other failure after the retries: 5xx, timeout or no status code | WarehouseUnavailable | Error message of the failed action | Failed |
| 7 Complete, or any other step | Any error | ProcessingFailed | Error message of the failed action | Failed |

- InvalidOrder is handled in the False branch of step 4: dead-letter, then terminate the run as Failed.
- All other errors are handled in the Catch scope: dead-letter with the reason and description of the table, then terminate the run as Failed. The run also ends as Failed when dead-lettering itself fails.
- The terminate action uses the reason as error code and the description as error message.

# 7. Duplicates
- Duplicate detection on the queue drops a message whose messageId was already received within 1 day.
- When a message is delivered again, the same Idempotency-Key is sent. The Warehouse API then answers 200 with the existing order and creates nothing. No check in the workflow is needed.

# 8. Logging and tracking
- Tracked property on the trigger: orderNumber = messageId of the message.
- Decision D-01 (approved): the Common Logger is not used. The run history with the tracked property is the record for received and delivered orders, the dead-letter queue is the record for errors. No start, success or error log calls are built.
- The correlation id goes to the Warehouse API in the header x-correlation-id.

# 9. Configuration
| App setting | Meaning | Key Vault reference |
| :--- | :--- | :--- |
| Order-SourceQueue | Name of the source queue | No |
| Order-ApiBaseUrl | Base address of the Warehouse API in APIM | No |
| Order-ApiSubscriptionKey | APIM subscription key | Yes |
| serviceBus_connectionString | Connection string of the Service Bus namespace | Yes |

- The release pipeline sets the values for Dev, QA, Stage, Prod and DR. The workflow uses the setting names only.
- APIM checks the subscription key and enforces the rate limit and the maximum request size. These policies exist already.

# 10. Limits
- Trigger concurrency: 10 runs.
- About 2,000 orders per day. Target: less than 2 minutes per order.
- Decision D-02: the retry of step 6 (3 times, PT10S) is an approved exception to the project standard of 5 times.

# 11. Test scenarios
| ID | Scenario | Expected |
| :--- | :--- | :--- |
| T1 | Valid order, API answers 201 | Message completed, run Succeeded |
| T2 | quantity = 0 | Dead-lettered with InvalidOrder, run Failed, API not called |
| T3 | Content is not JSON | Dead-lettered with InvalidMessage, run Failed |
| T4 | API answers 503 every time | 3 retries, then dead-lettered with WarehouseUnavailable, run Failed |
| T5 | API answers 400 | Dead-lettered with WarehouseRejected, run Failed |
| T6 | Same message delivered twice | One order in the warehouse |

# 12. Open topics
None.
