---
"permissionless": minor
---

Fixed the ERC-7579 `revertOnError` flag, which was inverted. `encode7579Calls`, `encodeExecutionMode` and `supportsExecutionMode` now encode `revertOnError: true` (or omitted) as exec type `0x00` (revert on failure) and `false` as `0x01` (try mode, failed calls are skipped). `decode7579Calls` reports `revertOnError: true` for exec type `0x00`.

Breaking: `revertOnError: true` used to produce try mode, and `revertOnError: false` used to produce reverting execution. If you passed `revertOnError: false` to get atomic execution, pass `true` or omit the flag. Built-in accounts (Kernel, Safe, Nexus, Etherspot) are unchanged and still encode reverting execution.
