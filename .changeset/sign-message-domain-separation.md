---
"permissionless": patch
---

Fixed `signMessage` so a message signature can no longer be used as a UserOperation signature. Kernel accounts with a WebAuthn owner now hash and wrap `{ raw }` messages like string messages. Kernel 0.2.1 and 0.2.2, Etherspot and Biconomy accounts now have the owner sign the EIP-191 hash of the message hash, which the on-chain validators accept.
