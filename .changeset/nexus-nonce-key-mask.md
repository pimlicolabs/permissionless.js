---
"permissionless": patch
---

Fixed Nexus `getNonce` reducing the nonce key modulo `0xffffff` instead of masking it to 3 bytes, which made key `0xffffff` unreachable and mapped `k` and `k + 0xffffff` to the same key.
