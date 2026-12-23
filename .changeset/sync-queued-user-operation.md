---
"permissionless": patch
---

Fixed `sendUserOperationSync` reporting a user operation as `rejected` when the bundler had added it to its mempool instead of sending it right away (Alto answers `-32602` with `data.userOpHash` when no executor is free, and always when instant bundling is off, as on Ethereum mainnet). It now polls for the receipt and returns it, or throws `pending` with `canResend: false` at the deadline. Apps that treated `rejected` as "nothing was sent" and retried with a new user operation could execute the same action twice.
