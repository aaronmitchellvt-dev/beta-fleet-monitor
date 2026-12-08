# DynamoDB Access Patterns

Beta Fleet Monitor stores all of its data in **one DynamoDB table** with a
generic primary key (`PK`, `SK`) and one overloaded global secondary index
(`GSI1PK`, `GSI1SK`). This document is the spec for that design. Every key
built in `services/src/lib/keys.ts` must match a row in the tables below.

## 1. Why a single table

In DynamoDB the efficient operations are `GetItem` (one item by full key) and
`Query` (many items that share a partition key, optionally narrowed by a sort
key condition). There are no joins. So the design starts from the questions the
app needs to ask (the **access patterns**) and works backwards to keys that
answer each one with a single request.

Items that are read together are placed in the same partition. An aircraft's
metadata, telemetry, charging sessions, and alerts all share
`PK = AIRCRAFT#<id>`. One `Query` can then return all of them, already sorted
by `SK`. The key attributes are generic names (`PK`, not `aircraftId`), so many
item types can share one table and one index. This is called *index
overloading*.

This is the opposite of relational modeling, where you normalize entities first
and work out queries later. In DynamoDB, the access patterns drive the
schema.

## 2. Entities

| Entity | What it is |
|---|---|
| **Base** | An airfield where aircraft and chargers are located. Exists only as a key prefix, with no item of its own. |
| **Aircraft** | An electric aircraft with one battery system. Its metadata item also holds a copy of the *latest* battery state. |
| **Charger** | A charging station at a base. |
| **TelemetryReading** | A battery snapshot from the simulator: state of charge (SoC), state of health (SoH), temperature, voltage, current. High volume, short-lived. |
| **ChargingSession** | One aircraft on one charger, from start to end, with the energy delivered. |
| **Alert** | A threshold breach (overtemperature, low SoH, charge fault). Has a severity (`CRITICAL`, `WARNING`, `INFO`) and a status (`OPEN` or `RESOLVED`). |

## 3. Item types and keys

### Main table

| Item | PK | SK | GSI1PK | GSI1SK | Notes |
|---|---|---|---|---|---|
| Aircraft | `AIRCRAFT#<aircraftId>` | `META` | `BASE#<baseId>` | `AIRCRAFT#<aircraftId>` | Holds a denormalized `latest` map: SoC, SoH, status, updatedAt |
| Charger | `CHARGER#<chargerId>` | `META` | `BASE#<baseId>` | `CHARGER#<chargerId>` | `status` (`IN_USE`/`AVAILABLE`), `currentAircraftId`, `lastEventAt` (ordering guard, see W2) |
| TelemetryReading | `AIRCRAFT#<aircraftId>` | `TELEMETRY#<isoTimestamp>` | (not set) | (not set) | `ttl` = timestamp + 7 days (epoch seconds) |
| ChargingSession | `AIRCRAFT#<aircraftId>` | `SESSION#<isoStart>` | `CHARGER#<chargerId>` | `SESSION#<isoStart>` | `status` (`ACTIVE`/`COMPLETED`), `endedAt`, `energyKwh` |
| Alert (open) | `AIRCRAFT#<aircraftId>` | `ALERT#<isoTimestamp>#<alertType>` | `ALERTS#OPEN` | `<severityKey>#<isoTimestamp>#<aircraftId>` | `severityKey`: `3-CRITICAL`, `2-WARNING`, `1-INFO`. `alertType` in the SK keeps two alerts from one reading distinct |
| Alert (resolved) | `AIRCRAFT#<aircraftId>` | `ALERT#<isoTimestamp>#<alertType>` | (removed) | (removed) | Removing GSI1 keys drops it from the index |

Every item also has a `type` attribute (`Aircraft`, `Charger`,
`TelemetryReading`, `ChargingSession`, `Alert`). Code uses it to parse a mixed
query result, and it makes items easy to tell apart in the console.

### Example: one aircraft's partition

Sort keys are compared as strings, so items group by prefix and then sort by
time inside each group:

```
PK = AIRCRAFT#A-101
  SK = ALERT#2026-12-06T14:02:11.000Z#OVERTEMP
  SK = META
  SK = SESSION#2026-12-06T09:00:00Z
  SK = SESSION#2026-12-06T13:30:00Z
  SK = TELEMETRY#2026-12-06T14:00:00Z
  SK = TELEMETRY#2026-12-06T14:00:10Z
  ...
```

### GSI1 (overloaded)

GSI1 holds three unrelated groupings, told apart by the GSI1PK prefix:

| GSI1PK | GSI1SK | Items in that partition |
|---|---|---|
| `BASE#<baseId>` | `AIRCRAFT#<id>` / `CHARGER#<id>` | Aircraft and chargers at a base |
| `CHARGER#<chargerId>` | `SESSION#<isoStart>` | Every session on a charger |
| `ALERTS#OPEN` | `<severityKey>#<isoTimestamp>#<aircraftId>` | Only alerts that are currently open, grouped by severity |

The projection is `ALL`: index queries return full items, so nothing has to be
fetched again from the main table.

## 4. Access patterns

| # | Access pattern | Operation | Keys used |
|---|---|---|---|
| AP1 | Get one aircraft with its latest state | `GetItem` | `PK = AIRCRAFT#<id>`, `SK = META` |
| AP2 | Aircraft detail page (metadata, telemetry, sessions, alerts) | `Query` | `PK = AIRCRAFT#<id>` |
| AP3 | Latest N telemetry readings for an aircraft | `Query` | `PK = AIRCRAFT#<id>`, `SK begins_with TELEMETRY#`, `ScanIndexForward = false`, `Limit = N` |
| AP4 | Telemetry in a time range (charts) | `Query` | `PK = AIRCRAFT#<id>`, `SK BETWEEN TELEMETRY#<from> AND TELEMETRY#<to>` |
| AP5 | Charging history for an aircraft | `Query` | `PK = AIRCRAFT#<id>`, `SK begins_with SESSION#` |
| AP6 | Alert history for an aircraft | `Query` | `PK = AIRCRAFT#<id>`, `SK begins_with ALERT#` |
| AP7 | Fleet overview: aircraft at a base with latest state | `Query` on GSI1 | `GSI1PK = BASE#<id>`, `GSI1SK begins_with AIRCRAFT#` |
| AP8 | Chargers at a base | `Query` on GSI1 | `GSI1PK = BASE#<id>`, `GSI1SK begins_with CHARGER#` |
| AP9 | Everything at a base | `Query` on GSI1 | `GSI1PK = BASE#<id>` |
| AP10 | Session history for a charger (utilization) | `Query` on GSI1 | `GSI1PK = CHARGER#<id>`, `GSI1SK begins_with SESSION#` |
| AP11 | All open alerts fleet-wide, most severe first, newest first within each severity | `Query` on GSI1 | `GSI1PK = ALERTS#OPEN`, `ScanIndexForward = false` |
| AP12 | Open alerts of one severity, newest first (alerts feed filter) | `Query` on GSI1 | `GSI1PK = ALERTS#OPEN`, `GSI1SK begins_with 3-CRITICAL#`, `ScanIndexForward = false` |

### Write patterns

| # | Write | Operation | Details |
|---|---|---|---|
| W1 | Ingest a telemetry reading (SQS consumer) | `PutItem`, `GetItem`, `TransactWriteItems` | Put `TELEMETRY#<ts>` with `ttl`. Read `META` (consistent read); stop if `latest.updatedAt >= ts`. Then in one transaction: update `META.latest` only if `latest.updatedAt` still equals what was read, and put any new alerts (W3). See "Ingestion: idempotency and ordering" |
| W2 | Start / end a charging session (SQS consumer, same queue as W1) | 2 × `UpdateItem` | Upsert `SESSION#<isoStart>` with GSI1 keys set to the charger; START sets `status = if_not_exists(status, ACTIVE)`, END sets `COMPLETED`, `endedAt`, `energyKwh`. Update charger `META` only if `lastEventAt < :eventTime`. See "Charging sessions: two writes, no transaction" |
| W3 | Raise an alert (inside W1's transaction) | `Put` with `attribute_not_exists(PK)` | `ALERT#<ts>#<alertType>` with `status = OPEN`, `severity`, `GSI1PK = ALERTS#OPEN`, `GSI1SK = <severityKey>#<ts>#<aircraftId>` |
| W4 | Resolve an alert (alerts feed action) | `UpdateItem` | `SET status = RESOLVED, resolvedAt = :now REMOVE GSI1PK, GSI1SK` |

## 5. Design decisions and trade-offs

- **ISO-8601 timestamps in sort keys.** Strings like `2026-12-06T14:00:00Z`
  sort the same way as text and as time. That is what makes `BETWEEN`
  ranges (AP4) and newest-first queries (AP3, AP11, AP12) work. All timestamps are UTC,
  in the same format and with the same precision. Mixing formats would break the
  ordering.

- **Denormalized latest state on `META`.** The fleet overview (AP7) needs
  every aircraft's current SoC and status. Without the copy, it would take
  one telemetry query per aircraft (an N+1 pattern). With it, the overview is one query.
  The cost is a second write on every ingest (W1). SQS can deliver messages out
  of order, so the update is *conditional*: an older reading can never
  overwrite a newer one.

- **Sparse index for open alerts.** DynamoDB only copies an item into a GSI if
  the item has the index's key attributes. Open alerts have `GSI1PK`. Resolving
  one removes it, so the alert disappears from the index. AP11 and AP12 read only
  open alerts, however many resolved alerts pile up.

- **Severity encoded in the sort key, with a rank.** Open alerts' GSI1SK
  starts with `3-CRITICAL`, `2-WARNING` or `1-INFO`. The plain names would sort
  alphabetically (CRITICAL, INFO, WARNING), which isn't useful. The rank digit
  makes one descending query (AP11) return critical alerts first, newest first
  within each severity, which is the order an operator triages in. The name
  after the digit keeps the key readable, and `begins_with` on the prefix gives
  the severity filter (AP12) without a second index. Trade-off: a strict
  "newest first regardless of severity" list needs one query per severity
  (three), merged in code. The open set is small, so that's cheap.
  `services/src/lib/keys.ts` owns the mapping from severity to `severityKey`.

- **Ingestion: idempotency and ordering.** SQS standard queues deliver *at
  least once* and *not in order*, so W1 must be safe to run twice and safe to
  run with an old reading after a new one. A naive "put telemetry, update
  latest, put alert" sequence has two bugs: a crash between the update and the
  alert put loses the alert forever (the retry sees latest already updated), and
  a battery that stays hot raises a new alert on every reading. The fix:
  1. Put `TELEMETRY#<ts>` (idempotent: same key, same data).
  2. Read `META` with a strongly consistent read. If `latest.updatedAt >= ts`,
     the message is a duplicate or arrived late: stop. The reading is still
     stored for charts.
  3. Compute alerts **edge-triggered**: compare each alert type's severity with
     the previous reading's (stored as `latest.alertLevels`), and raise only on an
     increase (none → WARNING, WARNING → CRITICAL).
  4. `TransactWriteItems`: update `META.latest` **only if `latest.updatedAt`
     still equals the value read in step 2**, and put the new alerts. All or
     nothing.

  Step 4 is **optimistic locking**, the same idea as SQLAlchemy's
  `version_id_col`. If another invocation updated the aircraft in between, the
  transaction is cancelled, the message fails, SQS retries it, and the retry
  recomputes against fresh state. There are no locks and no lost or duplicate
  alerts. Messages that fail 3 times move to a dead-letter queue (DLQ).

  *Alternative considered:* an SQS FIFO queue with `MessageGroupId = aircraftId`
  gives per-aircraft ordering and deduplication, so steps 2 and 4 would be simpler.
  It wasn't chosen because the standard queue is simpler to operate, has no
  throughput ceiling, and the conditional writes above already make ordering
  safe.

  *Known limitation:* a value hovering right at a threshold (54.9 °C, 55.1 °C,
  54.9 °C, ...) raises an alert on every upward crossing. The usual fix is
  **hysteresis**: clear the alert level only after the value drops some margin
  below the threshold (for example 50 °C).

- **Charging sessions: two writes, no transaction.** A session event updates
  the session item and the charger's status. Each write is safe on its own:
  - The session is an upsert keyed by `(aircraftId, startedAt)`, and both START
    and END write every identity field, so whichever arrives first creates a
    complete item. START uses `if_not_exists(status, ACTIVE)`, so an END that
    arrived first is never undone.
  - The charger update is conditional on `lastEventAt < :eventTime`. An older
    or duplicate event fails the condition and is skipped (logged as STALE).

  W1 needs a transaction because an alert is computed from the state it reads.
  Here there is no invariant spanning the two items, so a transaction would add
  cost (2x write units) without protecting anything. If the second write fails,
  SQS retries the message and the first write repeats harmlessly.

  The charger guard is strict (`<`), so the simulator never reuses a freed
  charger on the same tick: an END and the next START never share a timestamp.

  *Known limitation:* if the simulator crashes mid-charge, that session stays
  `ACTIVE`. A graceful stop (SIGTERM from ECS) ends open sessions first. The
  charger's status corrects itself on its next session event.

- **One overloaded GSI instead of three.** Base membership, charger sessions,
  and open alerts each need a different "view" of the data. The GSI1PK prefixes
  (`BASE#`, `CHARGER#`, `ALERTS#`) never collide, so one index serves all three.
  Fewer indexes means fewer items to keep in sync on write, and lower cost.

- **TTL on telemetry.** Telemetry is the highest-volume item and is only useful
  for recent charts. A `ttl` attribute (epoch seconds) lets DynamoDB delete
  expired readings in the background at no cost, so storage stays bounded.
  Long-term history would go to S3 if it's ever needed. Note: TTL deletion is
  eventual (usually within days), so queries that must hide expired data also
  filter on `ttl`.

- **Hot-partition caveat.** `ALERTS#OPEN` is a single partition, and each
  partition handles about 1,000 writes/sec. Alerts are rare, so that's fine here. At
  real scale, the fix is write sharding: `ALERTS#OPEN#<0..9>`, then query all
  shards and merge.

- **No scans.** Every access pattern above is a `GetItem` or a `Query`. A
  `Scan` reads (and bills for) the whole table, so it doesn't appear in any
  request path.

- **Charger metadata lives in its own partition.** Chargers are not
  stored under the base (`PK = BASE#...`). A charger is looked up by ID on its
  own, and placing it under a base would mean rewriting its primary key if
  it were ever moved. Base membership is a GSI1 attribute, which is cheap to
  change.

## 6. REST API

One Lambda serves every route (HTTP API passes the matched route as
`event.routeKey`; `services/src/lib/api/routes.ts` maps it to a handler). Each
route is one access pattern. Response types live in `shared/src/api.ts`, so the
dashboard compiles against the same contract.

| Route | Pattern | Notes |
|---|---|---|
| `GET /bases/{baseId}/aircraft` | AP7 | Fleet overview with latest state |
| `GET /bases/{baseId}/chargers` | AP8 | |
| `GET /aircraft/{aircraftId}` | AP1 | 404 if unknown |
| `GET /aircraft/{aircraftId}/telemetry?from&to&limit&cursor` | AP4 | Default: last hour, limit 500 (max 1000). Filters `ttl > now`. Paginated |
| `GET /aircraft/{aircraftId}/sessions` | AP5 | Newest 50 |
| `GET /aircraft/{aircraftId}/alerts` | AP6 | Newest 50, open and resolved |
| `GET /chargers/{chargerId}/sessions` | AP10 | Newest 50 |
| `GET /alerts?severity=` | AP11 / AP12 | Open alerts, most severe first |
| `POST /aircraft/{aircraftId}/alerts/resolve` | W4 | Body `{raisedAt, alertType}`. 404 if missing, 409 if already resolved |

- **AP2 is not exposed.** A query on the whole aircraft partition would return
  every telemetry reading (about 40,000 over 7 days). The detail page calls the
  narrow routes instead.
- **Pagination.** DynamoDB returns `LastEvaluatedKey` when a query stops early;
  the API returns it as an opaque base64url `nextCursor`. A cursor comes from the
  client, so it's checked to be a key inside the partition and SK range being
  queried before it's used as `ExclusiveStartKey`.
- **404 vs 409 on resolve, in one request.** The update is conditional on
  `status = OPEN` and asks for `ReturnValuesOnConditionCheckFailure: ALL_OLD`:
  if the condition fails, an item in the error means "already resolved", no item
  means "not found".
- **Validation.** Path IDs must match `[A-Za-z0-9_-]{1,64}`, so a `#` can never
  reach a key. Query strings and bodies are validated with zod; invalid input is
  400. Unexpected errors are logged and returned as a generic 500.
- **No authentication yet.** Stage throttling (20 req/s, burst 40) caps what a
  misbehaving client can cost. Auth (a Cognito JWT authorizer) is future work.

## 7. Not yet supported

These would need a new index or a different key, and are left out until a
feature needs them:

- **Aircraft by status across all bases** (for example, all aircraft currently
  charging). Would need a GSI2 with `GSI2PK = STATUS#<status>`.
- **Fleet-wide telemetry over time** (for example, average SoH trend). Better
  served by exporting to S3 and querying with Athena than by DynamoDB.
- **Resolved alerts fleet-wide by severity.** Resolved alerts leave GSI1 by
  design. Reporting on them across the fleet would need a GSI2, or an export.
- **Session and alert history beyond the newest 50.** Those routes return one
  page; adding a cursor works the same way as telemetry.
