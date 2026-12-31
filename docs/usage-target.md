# Advisory session token target

The current authenticated dashboard's analytics endpoint is the only data source. The target comparison never consumes provider quota data, cost estimates or credentials. It is cleared by profile or period switch, by leaving the pane, and by remount on dashboard, username, sign-in method or connection phase change. No target is persisted to another account or host.

Hermes public source at 4eee7717c22ad404f1ddc84b96376209decc5f20:
- `hermes_cli/web_routers/analytics.py`: the usage route reads sessions read-only, separately folds auxiliary usage into model rows, and returns period_days and totals. It queries by selected profile.
- `persistence/sqlite/conversation/usage_analytics.py`: session_usage_totals sums input/output for sessions WHERE started_at > cutoff; cached reads and reasoning are separate columns. Counts for sessions started before that cutoff, and separately reported auxiliary model calls, are not covered by the comparison.
- `model.options`: provider quota is a separate surface; it does not establish spend or a hard limit on new requests.

For the advisory comparison only accept a successful fresh read in the open view when it reports the exact requested period and non-negative integer input/output totals that fit a safe integer sum. NULL/missing, refusals, cache-only values or a different period never masquerade as zero. The displayed timestamp is when the client read the report, not a claim that every provider's usage is current.

This is intentionally a simple, temporary planning calculation. A cross-device hard ceiling would require an authoritative per-account billing identity, server-side per-dispatch reservations, reconciliation of all parallel/auxiliary usage and a separate approval/override contract. Those are not available from these aggregate reads. This change calls no new route, never blocks a run, does not alter existing usage/report/quota semantics, and offers no spending guarantee.
