---
"permissionless": minor
---

`toSafeSmartAccount` now rejects WebAuthn owners when `erc7579LaunchpadAddress` is set, at runtime and in the parameter types.

In ERC-7579 mode the passkey public key was never part of the address derivation and `SafeWebAuthnSharedSigner` was never configured, so every passkey Safe with the same settings got the same counterfactual address, and `Safe7579Launchpad` can never validate the passkey's signature. Funds sent to such an address could not be moved.

Breaking: passing a WebAuthn owner together with `erc7579LaunchpadAddress` now throws. To use a passkey with a Safe 7579 account, install an ERC-7579 WebAuthn validator module through `validators`. If you already deployed a Safe 7579 account with an EOA and a passkey owner, drop the passkey from `owners` and pass the account's `address`.
