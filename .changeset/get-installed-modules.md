---
"permissionless": minor
---

Added `getInstalledModules` to `erc7579Actions`. It lists the validators or executors installed on Nexus and Safe ERC-7579 accounts, with optional `pageSize` and `cursor`. Accounts without a listing function throw `GetInstalledModulesNotSupportedError`.
