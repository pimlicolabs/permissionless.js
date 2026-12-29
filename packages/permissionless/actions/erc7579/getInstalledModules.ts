import {
    type Address,
    BaseError,
    type Chain,
    type Client,
    ContractFunctionExecutionError,
    ContractFunctionRevertedError,
    ContractFunctionZeroDataError,
    ExecutionRevertedError,
    type Hex,
    type Transport,
    zeroAddress
} from "viem"
import type {
    GetSmartAccountParameter,
    SmartAccount
} from "viem/account-abstraction"
import { readContract } from "viem/actions"
import { getAction, parseAccount } from "viem/utils"
import { AccountNotFoundError } from "../../errors/index.js"
import type { ModuleType } from "./supportsModule.js"

/** First and last entry of the linked list that accounts keep modules in. */
const SENTINEL_ADDRESS = "0x0000000000000000000000000000000000000001"

const DEFAULT_PAGE_SIZE = BigInt(100)

export type GetInstalledModulesParameters<
    TSmartAccount extends SmartAccount | undefined
> = GetSmartAccountParameter<TSmartAccount> & {
    /** Hooks and fallbacks have no listing function that accounts share. */
    type: Extract<ModuleType, "validator" | "executor">
    /**
     * Maximum number of modules to return. The account allocates this many
     * slots, so a very large value can run out of gas.
     * @default 100n
     */
    pageSize?: bigint | undefined
    /**
     * `nextCursor` of the previous page. Defaults to the start of the list.
     */
    cursor?: Address | undefined
}

export type GetInstalledModulesReturnType = {
    modules: readonly Address[]
    /** Pass as `cursor` to get the next page. `undefined` on the last page. */
    nextCursor: Address | undefined
}

export class GetInstalledModulesNotSupportedError extends BaseError {
    constructor({
        address,
        cause,
        type
    }: {
        address: Address
        cause?: BaseError | undefined
        type: GetInstalledModulesParameters<undefined>["type"]
    }) {
        super(
            `Listing installed ${type} modules is not supported by the account "${address}".`,
            {
                cause,
                metaMessages: [
                    "Nexus and Safe ERC-7579 accounts support it. A Safe ERC-7579 account only does once it is deployed."
                ],
                name: "GetInstalledModulesNotSupportedError"
            }
        )
    }
}

type FactoryArgs = {
    factory?: Address | undefined
    factoryData?: Hex | undefined
}

const pageInputs = [
    { name: "cursor", type: "address" },
    { name: "size", type: "uint256" }
] as const

const pageOutputs = [
    { name: "array", type: "address[]" },
    { name: "next", type: "address" }
] as const

const abi = [
    {
        type: "function",
        name: "getValidatorsPaginated",
        inputs: pageInputs,
        outputs: pageOutputs,
        stateMutability: "view"
    },
    {
        type: "function",
        name: "getExecutorsPaginated",
        inputs: pageInputs,
        outputs: pageOutputs,
        stateMutability: "view"
    },
    // Thrown by the list for a bad cursor or page size.
    {
        type: "error",
        name: "LinkedList_InvalidEntry",
        inputs: [{ name: "entry", type: "address" }]
    },
    { type: "error", name: "LinkedList_InvalidPage", inputs: [] },
    // Thrown by account fallbacks for an unknown function.
    // Kernel
    { type: "error", name: "InvalidSelector", inputs: [] },
    // Nexus
    {
        type: "error",
        name: "MissingFallbackHandler",
        inputs: [{ name: "selector", type: "bytes4" }]
    },
    // Safe7579, Etherspot
    {
        type: "error",
        name: "NoFallbackHandler",
        inputs: [{ name: "selector", type: "bytes4" }]
    }
] as const

const unknownFunctionErrors = [
    "InvalidSelector",
    "MissingFallbackHandler",
    "NoFallbackHandler"
]

const isBareRevert = (message: string | undefined) =>
    message?.trim().toLowerCase() === "execution reverted"

/**
 * Whether the account answered the call but doesn't have the function. Must stay
 * false for RPC failures and for reverts with any other reason.
 */
function isUnknownFunctionError(
    error: unknown
): error is ContractFunctionExecutionError {
    if (!(error instanceof ContractFunctionExecutionError)) return false

    const { cause } = error
    if (cause instanceof ContractFunctionZeroDataError) return true

    if (cause instanceof ContractFunctionRevertedError) {
        if (cause.data) {
            return unknownFunctionErrors.includes(cause.data.errorName)
        }
        // viem also uses this class for internal RPC errors (-32603), which
        // have no revert data and a different message.
        return (
            cause.raw === "0x" ||
            (cause.raw === undefined && isBareRevert(cause.reason))
        )
    }

    // Geth reports a revert without data as -32000, which viem leaves as is.
    const reverted = error.walk((e) => e instanceof ExecutionRevertedError)
    return (
        reverted instanceof ExecutionRevertedError &&
        isBareRevert(reverted.details)
    )
}

/**
 * Lists the validators or executors installed on an account, one page at a time.
 *
 * ERC-7579 has no listing function. This calls `getValidatorsPaginated` and
 * `getExecutorsPaginated`, which Nexus and Safe ERC-7579 accounts have. Throws a
 * {@link GetInstalledModulesNotSupportedError} for accounts that don't.
 *
 * @param client - Client to use
 * @param parameters - {@link GetInstalledModulesParameters}
 * @returns The modules and the next cursor. {@link GetInstalledModulesReturnType}
 *
 * @example
 * import { getInstalledModules } from "permissionless/actions/erc7579"
 *
 * const { modules, nextCursor } = await getInstalledModules(smartAccountClient, {
 *     type: "validator"
 * })
 */
export async function getInstalledModules<
    TSmartAccount extends SmartAccount | undefined
>(
    client: Client<Transport, Chain | undefined, TSmartAccount>,
    parameters: GetInstalledModulesParameters<TSmartAccount>
): Promise<GetInstalledModulesReturnType> {
    const {
        account: account_ = client.account,
        type,
        pageSize = DEFAULT_PAGE_SIZE,
        cursor = SENTINEL_ADDRESS
    } = parameters

    if (!account_) {
        throw new AccountNotFoundError({
            docsPath: "/docs/actions/wallet/sendTransaction"
        })
    }

    if (type !== "validator" && type !== "executor") {
        throw new Error("Invalid module type")
    }

    const account = parseAccount(account_) as SmartAccount

    const publicClient = account.client

    const getPage = async (
        factoryArgs: FactoryArgs,
        size = pageSize
    ): Promise<GetInstalledModulesReturnType> => {
        const [modules, next] = await getAction(
            publicClient,
            readContract,
            "readContract"
        )({
            abi,
            functionName:
                type === "validator"
                    ? "getValidatorsPaginated"
                    : "getExecutorsPaginated",
            args: [cursor, size],
            address: account.address,
            ...factoryArgs
        })

        // `next` is the last module of this page if there are more, and the
        // sentinel at the end of the list (zero if it was never initialized).
        const isLastPage = next === SENTINEL_ADDRESS || next === zeroAddress

        return { modules, nextCursor: isLastPage ? undefined : next }
    }

    const throwNotSupported = async (
        cause: ContractFunctionExecutionError,
        factoryArgs: FactoryArgs
    ): Promise<never> => {
        // A large page that runs out of gas also reverts without data. The
        // function exists if a page of one works.
        if (pageSize > DEFAULT_PAGE_SIZE) {
            const isSupported = await getPage(factoryArgs, BigInt(1)).then(
                () => true,
                (error) => {
                    if (isUnknownFunctionError(error)) return false
                    throw error
                }
            )
            if (isSupported) throw cause
        }

        throw new GetInstalledModulesNotSupportedError({
            address: account.address,
            cause,
            type
        })
    }

    try {
        return await getPage({})
    } catch (error) {
        if (!isUnknownFunctionError(error)) throw error

        const { factory, factoryData } = await account.getFactoryArgs()

        // No factory: the account is deployed and lacks the function.
        if (!factory) return throwNotSupported(error, {})

        const factoryArgs = { factory, factoryData }

        try {
            return await getPage(factoryArgs)
        } catch (error) {
            if (!isUnknownFunctionError(error)) throw error
            return throwNotSupported(error, factoryArgs)
        }
    }
}
