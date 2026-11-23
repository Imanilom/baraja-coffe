# Baraja Store - Amphitheater Receiving Integration Plan

## Scope and invariants

- Baraja Store remains the source of approved Marketlists, verified Purchases, and submitted physical Goods Receipts.
- Amphitheater owns receiving verification/approval and the inventory balance.
- Only an Amphitheater-approved accepted quantity, net of recorded receiving waste, may be posted.
- ProductStock remains the ingredient balance; MenuStock remains the finished-menu balance and is recalculated when receipts or synchronized ingredient waste change recipe inputs.
- Each receipt item targets one Warehouse. A receipt may target several Warehouses.
- Existing POS order creation and stock deduction are not changed by this integration.
- External IDs are mapped explicitly; MongoDB ObjectIds are never shared across systems.

## Existing architecture

Baraja Store is an Express/Mongoose API at `/api/v1` with Next.js web and Flutter mobile clients. It already models Marketlist, Purchase, GoodsReceipt, and GoodsReceiptItem. Its receiving service records accepted/rejected quantities but does not update Amphitheater inventory.

Baraja Amphitheater is an Express/Mongoose API at `/api` with a React/Vite admin client and Flutter customer app. Ingredient stock is ProductStock per Warehouse; MenuStock is a separate finished-menu stock. POS updates inventory asynchronously through the existing BullMQ worker.

## Implemented changes

### Baraja Store

- GoodsReceipt and GoodsReceiptItem now retain Amphitheater status, receipt, movement, and posted-quantity references.
- A durable Store outbox, bearer-secret middleware, export/status endpoints, automatic retry worker, and receiving UI status/retry control are implemented.
- New and idempotently resubmitted receipts enqueue outbox events; edits are blocked once Amphitheater verification/approval has started.

### Baraja Amphitheater

- IntegrationMapping, inbox/outbox events, GoodsReceipt, GoodsReceiptItem, and PurchaseReceiptBalance models/indexes are implemented.
- StockMovement retains legacy fields while supporting canonical Goods Receipt references and idempotent source-line indexing.
- Authenticated ingestion, mapping, verification, separate approval/rejection, transactional posting, callback retries, and the inventory UI are implemented.
- The receiving UI supports per-line Warehouse/unit verification, approval, posting, history, and movement ledger details.
- A Store integration endpoint records post-receipt waste idempotently, debits the mapped ingredient stock, and refreshes affected MenuStock.
- A sales reconciliation report compares recipe-expected ingredient consumption for completed orders with recorded stock movements; it flags missing products, unmatched options, and unit mismatches. It uses the current recipe because historical recipe snapshots are not available.
- Existing POS order/stock worker paths remain unchanged.

## Integration flow

1. A Store Goods Receipt is saved and its outbox event is persisted.
2. The Store worker sends a stable event and line IDs to Amphitheater.
3. Amphitheater validates the source identifiers and maps products/locations.
4. Warehouse staff record receiving waste, verify net accepted/rejected quantities, and assign a Warehouse per item.
5. A different authorized SPV/Leader approves the receipt.
6. Posting updates ProductStock, refreshes affected MenuStock, and creates one StockMovement per item in a MongoDB transaction.
7. Post-receipt waste is sent as an idempotent event and debits the mapped ingredient stock once.
8. Amphitheater sends receipt status and movement references back to Store; failed delivery/callbacks remain retryable without repeating stock posting.

## Database and API changes

- New mapping rows are unique by source system, entity type, and external ID.
- Inbox/outbox event IDs and external receipt IDs are unique.
- Goods receipt line posting is unique by receipt and source line.
- A purchase-item balance/reservation is updated transactionally to prevent concurrent over-receiving.
- Existing balances and movement history are not migrated or rewritten.
- Integration endpoints use an environment-provided server-to-server credential; no secret is committed.
- Store exposes the receipt export, waste outbox, and callback endpoints. Amphitheater exposes receipt and waste ingestion, mapping, verification, approval, posting, stock reconciliation, and ledger endpoints.

## Compatibility risks

- Store and Amphitheater have independent product, supplier, unit, and location IDs.
- Store receipt lines do not currently identify a PurchaseItem; the export must resolve them from the verified Purchase and Marketlist line.
- A Store Location may not map to the right Amphitheater Warehouse; unresolved mappings must block approval/posting.
- ProductStock movements are embedded in legacy code while other writers use StockMovement documents. New receiving movements use StockMovement without deleting or rewriting legacy history.
- MongoDB transaction support must be enabled in the Amphitheater deployment.
- Sales deduction remains in the existing POS worker. The new reconciliation report reads those movements and current recipes without changing POS order or deduction behavior.

## Validation and tests

- Run the existing Store acceptance suite.
- Store model tests cover integration schema constraints.
- Amphitheater replica-set integration tests cover transaction rollback, mapping failures, duplicate events, payload conflicts, separate verifier/approver, multi-Warehouse posting, over-receiving, idempotent posting, and callback outbox creation.
- Amphitheater model tests cover mapping validation and legacy/canonical movement compatibility.
- Store outbox tests cover PurchaseItem resolution, historical receipt quantities, exponential retry state, and successful delivery after a transient failure.
- Run static syntax/build checks for both APIs and the Amphitheater client.
- Verify POS paths remain untouched and existing POS/inventory tests or smoke checks still pass.

Validation completed: Store's existing acceptance suite, both focused Store tests, both Amphitheater receiving tests, API syntax checks, and production builds for the Store web app and Amphitheater client passed. The existing Store acceptance runner prints a `50/50` banner while enumerating 54 passing criteria.

## Deployment and rollback

1. Back up both MongoDB databases and confirm the Amphitheater replica set supports transactions.
2. Configure the integration URL and matching shared credential in the deployment secret store.
3. Deploy additive schemas/indexes and APIs; do not modify current balances.
4. Create and verify product/location/unit mappings before enabling outbox delivery.
5. Enable the Store outbox worker and monitor event failures before turning on receiving approval/posting.
6. Roll back by disabling outbound delivery and the new routes/UI. Preserve receipt/event/movement documents; never delete posted history or reverse balances by direct editing.

## Checkpoints

- C1: complete — additive models and indexes.
- C2-C3: complete — authenticated integration APIs and receiving workflow.
- C4: complete — atomic, idempotent ProductStock posting and canonical movement.
- C5-C6: complete — callback retry and Amphitheater UI.
- C7: complete — focused tests, existing acceptance suite, syntax checks, production builds, deployment notes, and rollback instructions.

Do not proceed past a checkpoint with failing critical tests or unresolved stock-integrity errors.
