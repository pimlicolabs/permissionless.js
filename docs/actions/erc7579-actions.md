# ERC-7579 Actions

ERC-7579 actions manage modular smart account modules: install, uninstall, and query module support. These actions work with any ERC-7579 compatible account (Safe with launchpad, Kernel v3+, Etherspot, Nexus).

## Import

```typescript
import {
    erc7579Actions,
    accountId,
    installModule,
    installModules,
    uninstallModule,
    uninstallModules,
    isModuleInstalled,
    getInstalledModules,
    supportsModule,
    supportsExecutionMode,
} from "permissionless/actions/erc7579"

import type {
    Erc7579Actions,
    InstallModuleParameters,
    InstallModulesParameters,
    UninstallModuleParameters,
    UninstallModulesParameters,
    IsModuleInstalledParameters,
    GetInstalledModulesParameters,
    GetInstalledModulesReturnType,
    SupportsModuleParameters,
    SupportsExecutionModeParameters,
    ModuleType,
    CallType,
    ExecutionMode,
} from "permissionless/actions/erc7579"
```

## `erc7579Actions` Decorator

Factory returning a decorator that adds all ERC-7579 methods to a client:

```typescript
import { erc7579Actions } from "permissionless/actions/erc7579"

const client = createSmartAccountClient({ ... })
    .extend(erc7579Actions())
```

---

## Module Types

```typescript
type ModuleType = "validator" | "executor" | "fallback" | "hook"
```

| Type | Description |
|------|-------------|
| `"validator"` | Validates UserOperation signatures |
| `"executor"` | Executes arbitrary logic on behalf of the account |
| `"fallback"` | Handles unrecognized function calls |
| `"hook"` | Pre/post execution hooks |

---

## `accountId`

Gets the ERC-7579 account identifier string.

```typescript
async function accountId(
    client: Client,
    args?: { account?: SmartAccount }
): Promise<string>
```

### Example

```typescript
const id = await client.accountId()
// e.g., "kernel.advanced.v0.3.1"
```

---

## `installModule`

Installs a single module on the account.

```typescript
async function installModule(
    client: Client,
    args: InstallModuleParameters
): Promise<Hash>
```

### Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `type` | `ModuleType` | Yes | Module type to install |
| `address` | `Address` | Yes | Module contract address |
| `context` | `Hex` | Yes | Module initialization data |
| `account` | `SmartAccount` | No | Override client's account |

### Example

```typescript
const hash = await client.installModule({
    type: "executor",
    address: "0xModuleAddress...",
    context: "0x", // Module-specific init data
})
```

---

## `installModules`

Installs multiple modules in a single UserOperation.

```typescript
async function installModules(
    client: Client,
    args: InstallModulesParameters
): Promise<Hash>
```

### Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `modules` | `{ type: ModuleType, address: Address, context: Hex }[]` | Yes | Modules to install |
| `account` | `SmartAccount` | No | Override client's account |

---

## `uninstallModule`

Uninstalls a single module from the account.

```typescript
async function uninstallModule(
    client: Client,
    args: UninstallModuleParameters
): Promise<Hash>
```

### Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `type` | `ModuleType` | Yes | Module type to uninstall |
| `address` | `Address` | Yes | Module contract address |
| `context` | `Hex` | Yes | Module deinitialization data |
| `account` | `SmartAccount` | No | Override client's account |

---

## `uninstallModules`

Uninstalls multiple modules in a single UserOperation.

```typescript
async function uninstallModules(
    client: Client,
    args: UninstallModulesParameters
): Promise<Hash>
```

---

## `isModuleInstalled`

Checks if a module is currently installed on the account.

```typescript
async function isModuleInstalled(
    client: Client,
    args: IsModuleInstalledParameters
): Promise<boolean>
```

### Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `type` | `ModuleType` | Yes | Module type to check |
| `address` | `Address` | Yes | Module contract address |
| `context` | `Hex` | Yes | Additional context |
| `account` | `SmartAccount` | No | Override client's account |

### Example

```typescript
const installed = await client.isModuleInstalled({
    type: "validator",
    address: "0xModuleAddress...",
    context: "0x",
})

console.log("Module installed:", installed) // true or false
```

---

## `getInstalledModules`

Lists the validators or executors installed on the account, one page at a time.

```typescript
async function getInstalledModules(
    client: Client,
    args: GetInstalledModulesParameters
): Promise<{ modules: readonly Address[]; nextCursor: Address | undefined }>
```

ERC-7579 does not define a listing function. This action calls `getValidatorsPaginated` and `getExecutorsPaginated`, which these accounts have:

| Account | Deployed | Not deployed yet |
|---------|----------|------------------|
| Nexus | Yes | Yes |
| Safe with ERC-7579 | Yes | No, the launchpad does not have these functions |

Other accounts, such as Kernel, throw `GetInstalledModulesNotSupportedError`. They never return an empty list for a missing function. RPC errors, and reverts such as an unknown `cursor`, are thrown unchanged.

### Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `type` | `"validator" \| "executor"` | Yes | Module type to list. Hooks and fallbacks have no shared listing function |
| `pageSize` | `bigint` | No | Maximum number of modules to return (default `100n`). The account reverts on `0n`. A very large value can run out of gas |
| `cursor` | `Address` | No | `nextCursor` of the previous page. Defaults to the start of the list |
| `account` | `SmartAccount` | No | Override client's account |

`nextCursor` is `undefined` on the last page.

### Example

```typescript
const validators: Address[] = []
let cursor: Address | undefined

do {
    const page = await client.getInstalledModules({ type: "validator", cursor })
    validators.push(...page.modules)
    cursor = page.nextCursor
} while (cursor)
```

---

## `supportsModule`

Checks if the account supports a specific module type.

```typescript
async function supportsModule(
    client: Client,
    args: SupportsModuleParameters
): Promise<boolean>
```

### Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `type` | `ModuleType` | Yes | Module type to check |
| `account` | `SmartAccount` | No | Override client's account |

---

## `supportsExecutionMode`

Checks if the account supports a specific execution mode.

```typescript
async function supportsExecutionMode(
    client: Client,
    args: SupportsExecutionModeParameters
): Promise<boolean>
```

### Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `type` | `CallType` | Yes | Execution mode type |
| `revertOnError` | `boolean` | No | `true` (default) reverts the whole execution if any call fails (exec type `0x00`); `false` uses try mode (`0x01`), where failed calls are skipped |
| `selector` | `Hex` | No | Function selector |
| `context` | `Hex` | No | Additional context |
| `account` | `SmartAccount` | No | Override client's account |

### CallType

```typescript
type CallType = "call" | "batchcall" | "delegatecall"
```

### Example

```typescript
const supportsBatch = await client.supportsExecutionMode({
    type: "batchcall",
})
```
