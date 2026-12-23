import {
    http,
    type Hash,
    RpcRequestError,
    createTestClient,
    custom,
    parseEther,
    zeroAddress
} from "viem"
import { foundry } from "viem/chains"
import { describe, expect } from "vitest"
import { testWithRpc } from "../../../permissionless-test/src/testWithRpc"
import {
    getBundlerClient,
    getPublicClient,
    getSimpleAccountClient
} from "../../../permissionless-test/src/utils"
import { createSmartAccountClient } from "../../clients/createSmartAccountClient"
import { pimlicoActions } from "../../clients/decorators/pimlico"
import { createPimlicoClient } from "../../clients/pimlico"
import {
    SendUserOperationSyncError,
    sendUserOperationSync
} from "./sendUserOperationSync"

describe.each(["0.7", "0.8"] as const)(
    "sendUserOperationSync %s",
    (version) => {
        testWithRpc("returns the receipt", async ({ rpc }) => {
            const smartAccountClient = getBundlerClient({
                account: await getSimpleAccountClient({
                    ...rpc,
                    entryPoint: { version }
                }),
                entryPoint: { version },
                ...rpc
            })

            const receipt = await sendUserOperationSync(smartAccountClient, {
                calls: [{ to: zeroAddress, data: "0x", value: 0n }]
            })

            expect(receipt.success).toBe(true)
            expect(receipt.sender).toBe(smartAccountClient.account.address)

            const fetched = await smartAccountClient.getUserOperationReceipt({
                hash: receipt.userOpHash
            })
            expect(fetched.receipt.transactionHash).toBe(
                receipt.receipt.transactionHash
            )
        })

        testWithRpc(
            "returns the receipt through pimlicoActions",
            async ({ rpc }) => {
                const bundlerClient = getBundlerClient({
                    account: await getSimpleAccountClient({
                        ...rpc,
                        entryPoint: { version }
                    }),
                    entryPoint: { version },
                    ...rpc
                })
                const smartAccountClient = bundlerClient.extend(
                    pimlicoActions({
                        entryPoint: bundlerClient.account.entryPoint
                    })
                )

                const receipt = await smartAccountClient.sendUserOperationSync({
                    calls: [{ to: zeroAddress, data: "0x", value: 0n }]
                })

                expect(receipt.success).toBe(true)
                expect(receipt.sender).toBe(smartAccountClient.account.address)
            }
        )

        testWithRpc("throws rejected on an invalid nonce", async ({ rpc }) => {
            const smartAccountClient = getBundlerClient({
                account: await getSimpleAccountClient({
                    ...rpc,
                    entryPoint: { version }
                }),
                entryPoint: { version },
                ...rpc
            })

            const error = await sendUserOperationSync(smartAccountClient, {
                calls: [{ to: zeroAddress, data: "0x", value: 0n }],
                nonce: 5n,
                // Skip estimation so the bundler, not the estimator, rejects it.
                callGasLimit: 100_000n,
                verificationGasLimit: 500_000n,
                preVerificationGas: 100_000n
            }).catch((e) => e)

            expect(error).toBeInstanceOf(SendUserOperationSyncError)
            expect(error.kind).toBe("rejected")
            expect(error.canResend).toBe(false)
        })

        testWithRpc(
            "returns the receipt when the call reverts",
            async ({ rpc }) => {
                const smartAccountClient = getBundlerClient({
                    account: await getSimpleAccountClient({
                        ...rpc,
                        entryPoint: { version }
                    }),
                    entryPoint: { version },
                    ...rpc
                })
                const receipt = await sendUserOperationSync(
                    smartAccountClient,
                    {
                        // The EntryPoint has no fallback, so unknown selectors revert.
                        calls: [
                            {
                                to: smartAccountClient.account.entryPoint
                                    .address,
                                data: "0xdeadbeef",
                                value: 0n
                            }
                        ],
                        // Skip estimation, which would fail on the revert.
                        callGasLimit: 100_000n,
                        verificationGasLimit: 1_000_000n,
                        preVerificationGas: 100_000n
                    }
                )

                expect(receipt.success).toBe(false)
            }
        )

        testWithRpc("throws pending past the deadline", async ({ rpc }) => {
            const smartAccountClient = getBundlerClient({
                account: await getSimpleAccountClient({
                    ...rpc,
                    entryPoint: { version }
                }),
                entryPoint: { version },
                ...rpc
            })

            const error = await sendUserOperationSync(smartAccountClient, {
                calls: [{ to: zeroAddress, data: "0x", value: 0n }],
                timeout: 1
            }).catch((e) => e)

            expect(error).toBeInstanceOf(SendUserOperationSyncError)
            expect(error.kind).toBe("pending")
            expect(error.canResend).toBe(false)
        })

        testWithRpc(
            "returns the receipt when the bundler queues the user operation",
            async ({ rpc }) => {
                const alto = http(rpc.altoRpc)({ chain: foundry })
                const testClient = createTestClient({
                    mode: "anvil",
                    chain: foundry,
                    transport: http(rpc.anvilRpc)
                })
                const account = await getSimpleAccountClient({
                    ...rpc,
                    entryPoint: { version }
                })
                await testClient.setBalance({
                    address: account.address,
                    value: parseEther("1")
                })
                const pimlicoClient = createPimlicoClient({
                    transport: http(rpc.altoRpc),
                    entryPoint: account.entryPoint
                })
                const smartAccountClient = createSmartAccountClient({
                    client: getPublicClient(rpc.anvilRpc),
                    chain: foundry,
                    account,
                    pollingInterval: 100,
                    userOperation: {
                        estimateFeesPerGas: async () =>
                            (await pimlicoClient.getUserOperationGasPrice())
                                .fast
                    },
                    bundlerTransport: custom({
                        async request({ method, params }) {
                            if (method !== "pimlico_sendUserOperationNow") {
                                return alto.request({ method, params } as never)
                            }
                            // What Alto does when no executor is free, or
                            // with --skip-instant-bundling: add the userOp to
                            // the mempool and answer -32602 with its hash.
                            const userOpHash = (await alto.request({
                                method: "eth_sendUserOperation",
                                params
                            } as never)) as Hash
                            // The mempool bundles it after the answer. The
                            // test bundler may already have, so ignore errors.
                            setTimeout(() => {
                                alto.request({
                                    method: "debug_bundler_sendBundleNow",
                                    params: []
                                } as never)
                                    .catch(() => {})
                                    .then(() => testClient.mine({ blocks: 1 }))
                            }, 300)
                            throw new RpcRequestError({
                                body: {},
                                url: rpc.altoRpc,
                                error: {
                                    code: -32602,
                                    message:
                                        "userOperation was added to the mempool. Track it with eth_getUserOperationReceipt",
                                    data: { userOpHash }
                                }
                            })
                        }
                    })
                })

                const receipt = await sendUserOperationSync(
                    smartAccountClient,
                    {
                        calls: [{ to: zeroAddress, data: "0x", value: 0n }],
                        timeout: 10_000
                    }
                )

                expect(receipt.success).toBe(true)
                expect(receipt.sender).toBe(smartAccountClient.account.address)
            }
        )

        // Responses the local bundler can't produce on demand.
        testWithRpc.for([
            {
                error: {
                    code: -32521,
                    message: "bundle transaction 0xabc reverted onchain",
                    data: { transactionHash: `0x${"ab".repeat(32)}` }
                },
                kind: "bundle_reverted",
                canResend: true,
                message: "bundle transaction 0xabc reverted onchain"
            },
            {
                error: {
                    code: -32602,
                    message:
                        "userOperation was submitted but is not yet included",
                    data: { transactionHash: `0x${"ab".repeat(32)}` }
                },
                kind: "pending",
                canResend: false
            },
            {
                // Alto added it to its mempool instead of bundling it now.
                error: {
                    code: -32602,
                    message:
                        "userOperation was added to the mempool. Track it with eth_getUserOperationReceipt",
                    data: { userOpHash: `0x${"cd".repeat(32)}` }
                },
                kind: "pending",
                canResend: false
            },
            {
                // Same, from a bundler that drops the error data.
                error: {
                    code: -32602,
                    message:
                        "userOperation was added to the mempool. Track it with eth_getUserOperationReceipt"
                },
                kind: "pending",
                canResend: false
            },
            {
                error: { code: -32603, message: "internal error" },
                kind: "not_found",
                canResend: true
            }
        ])(
            "maps $error.code to $kind",
            async ({ error, kind, canResend, message }, { rpc }) => {
                const alto = http(rpc.altoRpc)({ chain: foundry })
                const smartAccountClient = createSmartAccountClient({
                    client: getPublicClient(rpc.anvilRpc),
                    chain: foundry,
                    account: await getSimpleAccountClient({
                        ...rpc,
                        entryPoint: { version }
                    }),
                    pollingInterval: 100,
                    bundlerTransport: custom({
                        async request({ method, params }) {
                            if (method === "pimlico_sendUserOperationNow") {
                                throw new RpcRequestError({
                                    body: {},
                                    error,
                                    url: rpc.altoRpc
                                })
                            }
                            return alto.request({ method, params } as never)
                        }
                    })
                })

                const thrown = await sendUserOperationSync(smartAccountClient, {
                    calls: [{ to: zeroAddress, data: "0x", value: 0n }],
                    // The send is mocked, so skip estimation.
                    callGasLimit: 100_000n,
                    verificationGasLimit: 1_000_000n,
                    preVerificationGas: 100_000n,
                    maxFeePerGas: 0n,
                    maxPriorityFeePerGas: 0n,
                    timeout: 500
                }).catch((e) => e)

                expect(thrown).toBeInstanceOf(SendUserOperationSyncError)
                expect(thrown.kind).toBe(kind)
                expect(thrown.canResend).toBe(canResend)
                if (message) expect(thrown.shortMessage).toBe(message)
            }
        )
    }
)
