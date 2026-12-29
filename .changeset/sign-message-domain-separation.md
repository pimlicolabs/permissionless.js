---
"permissionless": minor
---

`signMessage` signatures can no longer be used as UserOperation signatures.

Kernel accounts with a WebAuthn owner signed `{ raw }` messages unchanged as the passkey challenge. Kernel 0.2.1 and 0.2.2, Etherspot and Biconomy accounts had the owner `personal_sign` the message, which is also how they sign the userOpHash. In both cases `signMessage({ message: { raw: userOpHash } })` returned a valid UserOperation signature. Kernel accounts with a WebAuthn owner now hash and wrap every message form, like string messages already were.

Breaking: Kernel 0.2.1 and 0.2.2, Etherspot and Biconomy accounts now have the owner sign the EIP-191 hash of the message hash instead of the message. Signatures still verify through ERC-1271, and no addresses change. JSON-RPC owners such as MetaMask now show a 32-byte hash in the signing prompt instead of the message text. Off-chain checks that recover the owner from the message hash directly, without ERC-1271, no longer match. Verify these signatures through the account (`verifyMessage` on a public client).
