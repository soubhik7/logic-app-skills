# LLD - Nightly orders push (synthetic golden case)

## 1 Purpose
Push the day's orders to a partner API once a night and check the partner's status. Synthetic: no real system.

## 4 Data flow
4.1 PL_Orders_Push: every night at 02:00 UTC (schedule trigger).
1. Set the variable RunStatus to "started".
2. POST the orders to the partner API (global parameter apiBaseUrl, path /v1/orders) with a managed identity; retry 3 times, 30 seconds apart.
3. Wait 30 seconds.
4. GET the order status from the partner API (path /v1/orders/status), same retry and identity.
5. When the POST fails, fail the run with the message "Push failed: <error>" and the error code PUSH_FAILED.
