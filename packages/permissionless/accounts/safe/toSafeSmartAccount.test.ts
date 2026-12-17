import { P256, PublicKey } from "ox"
import { createPublicClient, custom, zeroAddress } from "viem"
import { toWebAuthnAccount } from "viem/account-abstraction"
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { foundry } from "viem/chains"
import { describe, expect, test } from "vitest"
import { toSafeSmartAccount } from "./toSafeSmartAccount"

const client = createPublicClient({
    chain: foundry,
    transport: custom({
        request: async ({ method }) => {
            if (method === "eth_getCode") return "0x"
            throw new Error(`unexpected RPC call: ${method}`)
        }
    })
})

const erc7579 = {
    safe4337ModuleAddress: "0x7579EE8307284F293B1927136486880611F20002",
    erc7579LaunchpadAddress: "0x7579011aB74c46090561ea277Ba79D510c6C00ff",
    attesters: ["0x000000333034E9f539ce08819E12c1b8Cb29084d"],
    attestersThreshold: 1
} as const

const passkey = () =>
    toWebAuthnAccount({
        credential: {
            id: "passkey",
            publicKey: PublicKey.toHex(
                P256.getPublicKey({ privateKey: P256.randomPrivateKey() })
            )
        }
    })

describe("toSafeSmartAccount", () => {
    test("rejects a WebAuthn owner with erc7579LaunchpadAddress", async () => {
        await expect(
            toSafeSmartAccount({
                client,
                version: "1.4.1",
                // @ts-expect-error WebAuthn owners are not supported in ERC-7579 mode
                owners: [passkey()],
                ...erc7579
            })
        ).rejects.toThrow(
            "WebAuthn owners are not supported with erc7579LaunchpadAddress"
        )
    })

    test("rejects a WebAuthn owner next to an EOA with erc7579LaunchpadAddress", async () => {
        await expect(
            toSafeSmartAccount({
                client,
                version: "1.4.1",
                threshold: 1n,
                // @ts-expect-error WebAuthn owners are not supported in ERC-7579 mode
                owners: [privateKeyToAccount(generatePrivateKey()), passkey()],
                ...erc7579
            })
        ).rejects.toThrow(
            "WebAuthn owners are not supported with erc7579LaunchpadAddress"
        )
    })

    test("binds the WebAuthn public key into the factory data without erc7579LaunchpadAddress", async () => {
        const [a, b] = await Promise.all(
            [passkey(), passkey()].map(async (owner) =>
                (
                    await toSafeSmartAccount({
                        client,
                        version: "1.4.1",
                        owners: [owner],
                        address: zeroAddress
                    })
                ).getFactoryArgs()
            )
        )

        expect(a?.factoryData).not.toEqual(b?.factoryData)
    })
})
