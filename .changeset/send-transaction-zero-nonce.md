---
"permissionless": patch
---

Fixed `sendTransaction` (and `writeContract`) dropping an explicit `nonce: 0` and using the account's current EntryPoint nonce instead.
