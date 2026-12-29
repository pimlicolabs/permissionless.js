import {
    type Address,
    type Hex,
    HttpRequestError,
    RpcRequestError,
    createClient,
    custom,
    decodeFunctionData,
    encodeAbiParameters,
    encodeErrorResult,
    encodeFunctionResult,
    encodePacked,
    isAddressEqual,
    parseAbi
} from "viem"
import { entryPoint07Address, toSmartAccount } from "viem/account-abstraction"
import { foundry } from "viem/chains"
import { describe, expect, test } from "vitest"
import { testWithRpc } from "../../../permissionless-test/src/testWithRpc"
import { getCoreSmartAccounts } from "../../../permissionless-test/src/utils"
import { AccountNotFoundError } from "../../errors/index"
import {
    GetInstalledModulesNotSupportedError,
    getInstalledModules
} from "./getInstalledModules"
import { erc7579Actions } from "./index"

const abi = parseAbi([
    "function getValidatorsPaginated(address cursor, uint256 size) view returns (address[] array, address next)",
    "function getExecutorsPaginated(address cursor, uint256 size) view returns (address[] array, address next)",
    "error LinkedList_InvalidEntry(address entry)",
    "error LinkedList_InvalidPage()",
    "error InvalidSelector()",
    "error MissingFallbackHandler(bytes4 selector)",
    "error NoFallbackHandler(bytes4 selector)",
    "error Unauthorized()"
])

const sentinel = "0x0000000000000000000000000000000000000001"
const accountAddress = "0x1111111111111111111111111111111111111111"
const factory = "0x2222222222222222222222222222222222222222"
const moduleA = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa"
const moduleB = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB"
const moduleC = "0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC"

const rpcError = (code: number, message: string, data?: unknown) =>
    new RpcRequestError({
        body: {},
        url: "http://localhost",
        error: { code, message, data }
    })

const revert = (data: Hex) => rpcError(3, "execution reverted", data)

type CallRequest = { to?: Address; data: Hex }

/** An account whose `eth_call`s are answered by `onCall`. */
const getAccount = async ({
    onCall,
    deployed = true
}: {
    onCall: (request: CallRequest) => Hex | Error
    deployed?: boolean
}) => {
    const calls: CallRequest[] = []
    const client = createClient({
        chain: foundry,
        transport: custom(
            {
                async request({ method, params }) {
                    if (method === "eth_getCode") {
                        return deployed ? "0x01" : "0x"
                    }
                    if (method !== "eth_call") {
                        throw new Error(`unexpected ${method}`)
                    }
                    calls.push(params[0])
                    const result = onCall(params[0])
                    if (result instanceof Error) throw result
                    return result
                }
            },
            { retryCount: 0 }
        )
    })
    const notImplemented = async (): Promise<never> => {
        throw new Error("not implemented")
    }
    const account = await toSmartAccount({
        client,
        entryPoint: { abi: [], address: entryPoint07Address, version: "0.7" },
        getAddress: async () => accountAddress,
        getFactoryArgs: async () => ({ factory, factoryData: "0x1234" }),
        encodeCalls: notImplemented,
        getStubSignature: notImplemented,
        signMessage: notImplemented,
        signTypedData: notImplemented,
        signUserOperation: notImplemented
    })
    return { account, calls, client }
}

/** Same paging as `getEntriesPaginated` in rhinestonewtf/sentinellist. */
const listOf =
    (installed: { validators?: Address[]; executors?: Address[] }) =>
    ({ data }: CallRequest): Hex | Error => {
        const { functionName, args } = decodeFunctionData({ abi, data })
        const [cursor, size] = args
        const list =
            (functionName === "getValidatorsPaginated"
                ? installed.validators
                : installed.executors) ?? []

        const index = list.findIndex((entry) => isAddressEqual(entry, cursor))
        if (cursor !== sentinel && index === -1) {
            return revert(
                encodeErrorResult({
                    abi,
                    errorName: "LinkedList_InvalidEntry",
                    args: [cursor]
                })
            )
        }
        if (size === 0n) {
            return revert(
                encodeErrorResult({ abi, errorName: "LinkedList_InvalidPage" })
            )
        }

        const start = index + 1
        const page = list.slice(start, start + Number(size))
        const next =
            start + page.length < list.length
                ? (page[page.length - 1] ?? sentinel)
                : sentinel
        return encodeFunctionResult({ abi, functionName, result: [page, next] })
    }

const getError = async (onCall: () => Hex | Error, deployed = true) => {
    const { account } = await getAccount({ onCall, deployed })
    return getInstalledModules(account.client as any, {
        account,
        type: "validator"
    }).then(
        () => {
            throw new Error("expected getInstalledModules to throw")
        },
        (error) => error
    )
}

describe("getInstalledModules (mocked transport)", () => {
    test("lists the requested module type", async () => {
        const { account, client, calls } = await getAccount({
            onCall: listOf({
                validators: [moduleA],
                executors: [moduleB, moduleC]
            })
        })

        expect(
            await getInstalledModules(client, { account, type: "validator" })
        ).toEqual({ modules: [moduleA], nextCursor: undefined })
        expect(
            await getInstalledModules(client, { account, type: "executor" })
        ).toEqual({ modules: [moduleB, moduleC], nextCursor: undefined })

        expect(calls).toHaveLength(2)
        expect(calls[0]?.to).toBe(accountAddress)
        expect(
            decodeFunctionData({ abi, data: calls[0]?.data ?? "0x" })
        ).toEqual({
            functionName: "getValidatorsPaginated",
            args: [sentinel, 100n]
        })
    })

    test("is available through erc7579Actions", async () => {
        const { account, client } = await getAccount({
            onCall: listOf({ validators: [moduleA] })
        })

        expect(
            await client.extend(erc7579Actions()).getInstalledModules({
                account,
                type: "validator"
            })
        ).toEqual({ modules: [moduleA], nextCursor: undefined })
    })

    test("pages through the list without gaps or repeats", async () => {
        const { account, client } = await getAccount({
            onCall: listOf({ validators: [moduleA, moduleB, moduleC] })
        })
        const getPage = (pageSize: bigint, cursor?: Address) =>
            getInstalledModules(client, {
                account,
                type: "validator",
                pageSize,
                cursor
            })

        expect(await getPage(2n)).toEqual({
            modules: [moduleA, moduleB],
            nextCursor: moduleB
        })
        expect(await getPage(2n, moduleB)).toEqual({
            modules: [moduleC],
            nextCursor: undefined
        })
        // A full page that ends at the end of the list is the last one.
        expect(await getPage(3n)).toEqual({
            modules: [moduleA, moduleB, moduleC],
            nextCursor: undefined
        })
    })

    test("returns an empty page when the account has no modules", async () => {
        const { account, client } = await getAccount({ onCall: listOf({}) })

        expect(
            await getInstalledModules(client, { account, type: "executor" })
        ).toEqual({ modules: [], nextCursor: undefined })
    })

    test("treats a zero cursor from an uninitialized list as the end", async () => {
        const { account, client } = await getAccount({
            onCall: () =>
                encodeFunctionResult({
                    abi,
                    functionName: "getExecutorsPaginated",
                    result: [[], "0x0000000000000000000000000000000000000000"]
                })
        })

        expect(
            await getInstalledModules(client, { account, type: "executor" })
        ).toEqual({ modules: [], nextCursor: undefined })
    })

    test("calls through the factory when the account is not deployed", async () => {
        const { account, client, calls } = await getAccount({
            deployed: false,
            // A call to an address without code returns no data.
            onCall: ({ to }) =>
                to
                    ? "0x"
                    : encodeFunctionResult({
                          abi,
                          functionName: "getValidatorsPaginated",
                          result: [[moduleA], sentinel]
                      })
        })

        expect(
            await getInstalledModules(client, { account, type: "validator" })
        ).toEqual({ modules: [moduleA], nextCursor: undefined })

        expect(calls).toHaveLength(2)
        expect(calls[1]?.to).toBeUndefined()
        expect(calls[1]?.data).toContain(factory.slice(2))
    })

    test.each([
        ["no data", () => "0x" as Hex],
        ["revert without data", () => revert("0x")],
        [
            "revert without data (geth)",
            () => rpcError(-32000, "execution reverted")
        ],
        [
            "Kernel fallback",
            () =>
                revert(encodeErrorResult({ abi, errorName: "InvalidSelector" }))
        ],
        [
            "Nexus fallback",
            () =>
                revert(
                    encodeErrorResult({
                        abi,
                        errorName: "MissingFallbackHandler",
                        args: ["0x5faac46b"]
                    })
                )
        ],
        [
            "Safe7579 and Etherspot fallback",
            () =>
                revert(
                    encodeErrorResult({
                        abi,
                        errorName: "NoFallbackHandler",
                        args: ["0x5faac46b"]
                    })
                )
        ]
    ])("throws not supported on: %s", async (_, onCall) => {
        for (const deployed of [true, false]) {
            const error = await getError(onCall, deployed)
            expect(error).toBeInstanceOf(GetInstalledModulesNotSupportedError)
            expect(error.message).toContain(
                `Listing installed validator modules is not supported by the account "${accountAddress}".`
            )
        }
    })

    test.each([
        [
            "network failure",
            () => new HttpRequestError({ url: "http://localhost" })
        ],
        ["internal RPC error", () => rpcError(-32603, "Internal error")],
        ["rate limit", () => rpcError(-32005, "limit exceeded")],
        [
            "out of gas",
            () => rpcError(-32000, "gas required exceeds allowance (50000000)")
        ],
        [
            "revert with another error",
            () => revert(encodeErrorResult({ abi, errorName: "Unauthorized" }))
        ]
    ])("does not report as not supported: %s", async (_, onCall) => {
        const error = await getError(onCall)
        expect(error).not.toBeInstanceOf(GetInstalledModulesNotSupportedError)
        expect(error.name).toBe("ContractFunctionExecutionError")
    })

    test("does not report a page that runs out of gas as not supported", async () => {
        const list = listOf({ validators: [moduleA] })
        const { account, client } = await getAccount({
            // Out of gas behind a proxy: reverts without data.
            onCall: (request) =>
                decodeFunctionData({ abi, data: request.data }).args[1] > 1000n
                    ? revert("0x")
                    : list(request)
        })

        const error = await getInstalledModules(client, {
            account,
            type: "validator",
            pageSize: 1_000_000n
        }).catch((e) => e)
        expect(error).not.toBeInstanceOf(GetInstalledModulesNotSupportedError)
        expect(error.name).toBe("ContractFunctionExecutionError")
    })

    test("throws not supported for a large page too", async () => {
        const { account, client } = await getAccount({
            onCall: () => revert("0x")
        })

        await expect(
            getInstalledModules(client, {
                account,
                type: "validator",
                pageSize: 1_000_000n
            })
        ).rejects.toThrow(GetInstalledModulesNotSupportedError)
    })

    test("does not hide an RPC failure of the factory call", async () => {
        const { account, client } = await getAccount({
            deployed: false,
            onCall: ({ to }) =>
                to ? "0x" : new HttpRequestError({ url: "http://localhost" })
        })

        const error = await getInstalledModules(client, {
            account,
            type: "validator"
        }).catch((e) => e)
        expect(error).not.toBeInstanceOf(GetInstalledModulesNotSupportedError)
        expect(error.name).toBe("ContractFunctionExecutionError")
    })

    test("surfaces the revert for a rejected cursor or page size", async () => {
        const { account, client } = await getAccount({
            onCall: listOf({ validators: [moduleA] })
        })

        await expect(
            getInstalledModules(client, {
                account,
                type: "validator",
                cursor: moduleB
            })
        ).rejects.toThrow(/LinkedList_InvalidEntry/)
        await expect(
            getInstalledModules(client, {
                account,
                type: "validator",
                pageSize: 0n
            })
        ).rejects.toThrow(/LinkedList_InvalidPage/)
    })

    test("rejects other module types and a missing account", async () => {
        const { account, client, calls } = await getAccount({
            onCall: listOf({})
        })

        await expect(
            // @ts-expect-error hooks can't be listed
            getInstalledModules(client, { account, type: "hook" })
        ).rejects.toThrow("Invalid module type")
        await expect(
            getInstalledModules(client, { type: "validator" } as any)
        ).rejects.toThrow(AccountNotFoundError)
        expect(calls).toHaveLength(0)
    })
})

const executor = "0x4Fd8d57b94966982B62e9588C27B4171B55E8354"
// Kernel's ECDSA validator is a plain ERC-7579 validator, so Nexus accepts it.
const ecdsaValidator = "0x845ADb2C711129d4f3966735eD98a9F09fC4cE57"
const nexusK1Validator = "0x00000004171351c442B202678c48D8AB5B321E8f"

describe.each(getCoreSmartAccounts())(
    "getInstalledModules $name",
    ({ getErc7579SmartAccountClient, name }) => {
        const isNexus = name === "Nexus"
        const isSafe = name.startsWith("Safe")

        const getClient = async (rpc: {
            anvilRpc: string
            altoRpc: string
            paymasterRpc: string
        }) => {
            if (!getErc7579SmartAccountClient) {
                throw new Error("getErc7579SmartAccountClient not defined")
            }
            const smartClient = await getErc7579SmartAccountClient({
                entryPoint: { version: "0.7" },
                ...rpc
            })
            return smartClient.extend(erc7579Actions())
        }

        testWithRpc.skipIf(!getErc7579SmartAccountClient || !isNexus)(
            "lists modules before the account is deployed",
            async ({ rpc }) => {
                const smartClient = await getClient(rpc)

                expect(
                    await smartClient.getInstalledModules({
                        account: smartClient.account as any,
                        type: "validator"
                    })
                ).toEqual({
                    modules: [nexusK1Validator],
                    nextCursor: undefined
                })
            }
        )

        testWithRpc.skipIf(!getErc7579SmartAccountClient || !isNexus)(
            "pages through two validators",
            async ({ rpc }) => {
                const smartClient = await getClient(rpc)
                const account = smartClient.account as any

                const hash = await smartClient.installModule({
                    account,
                    type: "validator",
                    address: ecdsaValidator,
                    context: account.address
                })
                await smartClient.waitForUserOperationReceipt({
                    hash,
                    timeout: 100000
                })

                const first = await smartClient.getInstalledModules({
                    account,
                    type: "validator",
                    pageSize: 1n
                })
                expect(first).toEqual({
                    modules: [ecdsaValidator],
                    nextCursor: ecdsaValidator
                })
                expect(
                    await smartClient.getInstalledModules({
                        account,
                        type: "validator",
                        pageSize: 1n,
                        cursor: first.nextCursor
                    })
                ).toEqual({
                    modules: [nexusK1Validator],
                    nextCursor: undefined
                })
            }
        )

        testWithRpc.skipIf(
            !getErc7579SmartAccountClient || !(isNexus || isSafe)
        )("lists an executor until it is uninstalled", async ({ rpc }) => {
            const smartClient = await getClient(rpc)
            const account = smartClient.account as any

            const installHash = await smartClient.installModule({
                account,
                type: "executor",
                address: executor,
                context: encodePacked(
                    ["address"],
                    [smartClient.account.address]
                )
            })
            await smartClient.waitForUserOperationReceipt({
                hash: installHash,
                timeout: 100000
            })

            expect(
                await getInstalledModules(smartClient, {
                    account,
                    type: "executor"
                })
            ).toEqual({ modules: [executor], nextCursor: undefined })

            await expect(
                smartClient.getInstalledModules({
                    account,
                    type: "executor",
                    cursor: account.address
                })
            ).rejects.toThrow(/LinkedList_InvalidEntry/)
            await expect(
                smartClient.getInstalledModules({
                    account,
                    type: "executor",
                    pageSize: 0n
                })
            ).rejects.toThrow(/LinkedList_InvalidPage/)

            // Runs out of gas instead of returning.
            const error = await smartClient
                .getInstalledModules({
                    account,
                    type: "executor",
                    pageSize: 1_000_000n
                })
                .catch((e) => e)
            expect(error.name).toBe("ContractFunctionExecutionError")

            const uninstallHash = await smartClient.uninstallModule({
                account,
                type: "executor",
                address: executor,
                context: encodeAbiParameters(
                    [
                        { name: "prev", type: "address" },
                        { name: "moduleInitData", type: "bytes" }
                    ],
                    [sentinel, "0x"]
                )
            })
            await smartClient.waitForUserOperationReceipt({
                hash: uninstallHash,
                timeout: 100000
            })

            expect(
                await smartClient.getInstalledModules({
                    account,
                    type: "executor"
                })
            ).toEqual({ modules: [], nextCursor: undefined })
        })

        // Safe is only missing the functions until it is deployed.
        testWithRpc.skipIf(!getErc7579SmartAccountClient || isNexus)(
            "throws when the account does not have the functions",
            async ({ rpc }) => {
                const smartClient = await getClient(rpc)

                await expect(
                    smartClient.getInstalledModules({
                        account: smartClient.account as any,
                        type: "validator"
                    })
                ).rejects.toThrow(GetInstalledModulesNotSupportedError)
            }
        )
    }
)
