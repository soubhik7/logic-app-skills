# LLD - Hourly table load orchestrator (synthetic golden case)

## 1 Purpose
Load every table listed in a control table through a child pipeline, once an hour. Synthetic: no real system.

## 4 Data flow
4.1 PL_Load_Tables: every hour (schedule trigger).
1. Look up all table names from the control dataset DS_Control (query: SELECT TableName FROM etl.TableList), all rows.
2. For each table, in parallel (batch of 10), run the child pipeline PL_Child_LoadTable with the parameter TableName = the current item and wait for it.
3. When the loop fails, fail the run with the message "Load failed: <error>" and the error code LOAD_FAILED.

4.2 PL_Child_LoadTable: takes the parameter TableName and stores it in the variable CurrentTable.
