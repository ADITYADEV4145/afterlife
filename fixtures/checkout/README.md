# Synthetic checkout fixture

This workspace is a local educational checkout application. It uses synthetic customer and inventory records, integer minor-unit money, an application SQLite database, and a separate SQLite payment ledger simulator. It never calls a payment provider or any external service.

The `reference` variant implements logical-intent idempotency across payment, order, inventory, confirmation, and response phases. The `seeded_teaching` variant deliberately uses transport-request idempotency and is explicitly seeded educational behavior; its outcomes are not independently discovered defects.

`@afterlife/experiments` owns the registered process boundary supervisor and only starts this fixture through its fixed executable entrypoint. Each attempt receives a fresh, isolated pair of `app.sqlite` and `ledger.sqlite` files.
