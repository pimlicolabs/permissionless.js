import { Hex as OxHex, P256, PublicKey, Signature } from "ox"
import { Authentication } from "ox/webauthn"
import {
    type Hex,
    concatHex,
    hexToBytes,
    sliceHex,
    stringToHex,
    zeroAddress
} from "viem"
import {
    type SmartAccount,
    type UserOperation,
    type WebAuthnAccount,
    createBundlerClient,
    entryPoint06Address,
    getUserOperationHash
} from "viem/account-abstraction"
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { foundry } from "viem/chains"
import { describe, expect } from "vitest"
import { testWithRpc } from "../../permissionless-test/src/testWithRpc"
import { createAutoBundleTransport } from "../../permissionless-test/src/testWithRpc"
import {
    getBundlerClient,
    getPublicClient
} from "../../permissionless-test/src/utils"
import { toBiconomySmartAccount } from "./biconomy/toBiconomySmartAccount"
import { toEtherspotSmartAccount } from "./etherspot/toEtherspotSmartAccount"
import { toKernelSmartAccount } from "./kernel/toKernelSmartAccount"

const P256_N =
    0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n

// Software passkey: signs `hash` as the WebAuthn challenge, like a real authenticator.
const toSoftwareWebAuthnAccount = (): WebAuthnAccount => {
    const privateKey = P256.randomPrivateKey()
    const publicKey = PublicKey.toHex(P256.getPublicKey({ privateKey }))

    return {
        id: "c29mdHdhcmUtcGFzc2tleQ",
        publicKey,
        type: "webAuthn",
        async sign({ hash }) {
            const { metadata, payload } = Authentication.getSignPayload({
                challenge: hash,
                origin: "http://localhost",
                rpId: "localhost"
            })
            const { r, s } = P256.sign({ payload, privateKey, hash: true })
            const sValue = BigInt(s)
            const signature = Signature.toHex({
                r,
                s: OxHex.fromNumber(
                    sValue > P256_N / 2n ? P256_N - sValue : sValue,
                    { size: 32 }
                ),
                yParity: 0
            })
            return { signature, webauthn: metadata, raw: undefined as never }
        },
        signMessage() {
            throw new Error("not implemented")
        },
        signTypedData() {
            throw new Error("not implemented")
        }
    }
}

type OracleCase = {
    name: string
    entryPointVersion: "0.6" | "0.7"
    getAccount: (anvilRpc: string) => Promise<SmartAccount>
    // turns an ERC-1271 signature into the UserOperation signature layout
    toUserOperationSignature: (signature: Hex) => Hex
}

const cases: OracleCase[] = [
    {
        name: "Kernel 0.3.1 WebAuthn",
        entryPointVersion: "0.7",
        getAccount: (anvilRpc) =>
            toKernelSmartAccount({
                client: getPublicClient(anvilRpc),
                owners: [toSoftwareWebAuthnAccount()],
                version: "0.3.1"
            }),
        // drop the 0x01 || validator root identifier
        toUserOperationSignature: (signature) => sliceHex(signature, 21)
    },
    ...(["0.2.1", "0.2.2"] as const).map(
        (version): OracleCase => ({
            name: `Kernel ${version} ECDSA`,
            entryPointVersion: "0.6",
            getAccount: (anvilRpc) =>
                toKernelSmartAccount({
                    client: getPublicClient(anvilRpc),
                    owners: [privateKeyToAccount(generatePrivateKey())],
                    entryPoint: {
                        address: entryPoint06Address,
                        version: "0.6"
                    },
                    version
                }),
            // sudo mode prefix
            toUserOperationSignature: (signature) =>
                concatHex(["0x00000000", signature])
        })
    ),
    {
        name: "Etherspot",
        entryPointVersion: "0.7",
        getAccount: (anvilRpc) =>
            toEtherspotSmartAccount({
                client: getPublicClient(anvilRpc),
                owners: [privateKeyToAccount(generatePrivateKey())]
            }),
        // drop the validator address
        toUserOperationSignature: (signature) => sliceHex(signature, 20)
    },
    {
        name: "Biconomy",
        entryPointVersion: "0.6",
        getAccount: (anvilRpc) =>
            toBiconomySmartAccount({
                client: getPublicClient(anvilRpc),
                owners: [privateKeyToAccount(generatePrivateKey())],
                entryPoint: { address: entryPoint06Address, version: "0.6" }
            }),
        // same abi.encode(signature, module) layout as a UserOperation
        toUserOperationSignature: (signature) => signature
    }
]

describe.each(cases)(
    "signMessage is not a UserOperation signature: $name",
    ({ entryPointVersion, getAccount, toUserOperationSignature }) => {
        testWithRpc(
            "raw userOpHash signed as a message is rejected as a UserOperation signature",
            async ({ rpc }) => {
                const { anvilRpc, altoRpc } = rpc
                const account = await getAccount(anvilRpc)
                const smartClient = getBundlerClient({
                    ...rpc,
                    account,
                    entryPoint: { version: entryPointVersion }
                })

                // the account and its passkey work for legit UserOperations
                await smartClient.sendTransaction({
                    calls: [{ to: zeroAddress, value: 0n }]
                })

                const userOperation = await smartClient.prepareUserOperation({
                    calls: [{ to: zeroAddress, value: 0n }]
                })
                const userOpHash = getUserOperationHash({
                    userOperation: {
                        ...userOperation,
                        signature: "0x"
                    } as UserOperation,
                    entryPointAddress: account.entryPoint.address,
                    entryPointVersion,
                    chainId: foundry.id
                })

                const forgedSignature = toUserOperationSignature(
                    await account.signMessage({
                        message: { raw: userOpHash }
                    })
                )

                const bundlerClient = createBundlerClient({
                    chain: foundry,
                    transport: createAutoBundleTransport(altoRpc, anvilRpc)
                })

                await expect(
                    bundlerClient.sendUserOperation({
                        ...userOperation,
                        signature: forgedSignature,
                        entryPointAddress: account.entryPoint.address
                    } as any)
                ).rejects.toThrow(
                    /AA24 signature error|Invalid UserOperation signature/
                )
            }
        )
    }
)

describe("Kernel 0.3.1 WebAuthn ERC-1271", () => {
    testWithRpc(
        "string, raw and typed data signatures verify on-chain",
        async ({ rpc }) => {
            const { anvilRpc } = rpc
            const account = await toKernelSmartAccount({
                client: getPublicClient(anvilRpc),
                owners: [toSoftwareWebAuthnAccount()],
                version: "0.3.1"
            })
            const smartClient = getBundlerClient({
                ...rpc,
                account,
                entryPoint: { version: "0.7" }
            })
            await smartClient.sendTransaction({
                calls: [{ to: zeroAddress, value: 0n }]
            })

            const publicClient = getPublicClient(anvilRpc)
            const rawHex = OxHex.random(32)

            for (const message of [
                "slowly and steadily burning the private keys",
                { raw: rawHex },
                { raw: hexToBytes(rawHex) },
                { raw: stringToHex("not 32 bytes") }
            ]) {
                expect(
                    await publicClient.verifyMessage({
                        address: account.address,
                        message,
                        signature: await account.signMessage({ message })
                    })
                ).toBe(true)
            }

            const typedData = {
                domain: {
                    name: "Ether Mail",
                    version: "1",
                    chainId: foundry.id,
                    verifyingContract: zeroAddress
                },
                types: {
                    Mail: [{ name: "contents", type: "string" }]
                },
                primaryType: "Mail",
                message: { contents: "Hello, Bob!" }
            } as const

            expect(
                await publicClient.verifyTypedData({
                    ...typedData,
                    address: account.address,
                    signature: await account.signTypedData(typedData)
                })
            ).toBe(true)
        }
    )
})
