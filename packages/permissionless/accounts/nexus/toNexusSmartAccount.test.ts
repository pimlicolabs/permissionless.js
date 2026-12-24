import {
    type Hex,
    concat,
    createClient,
    custom,
    decodeFunctionData,
    encodeFunctionResult,
    parseAbi,
    toHex
} from "viem"
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { foundry } from "viem/chains"
import { describe, expect, test } from "vitest"
import { toNexusSmartAccount } from "./toNexusSmartAccount"

const getNonceAbi = parseAbi([
    "function getNonce(address sender, uint192 key) view returns (uint256)"
])

const validatorAddress = "0x00000004171351c442B202678c48D8AB5B321E8f"

// The EntryPoint returns `sequence | (key << 64)`, so the 3-byte lane can be
// read back from the top bits of the nonce.
const client = createClient({
    chain: foundry,
    transport: custom({
        async request({ method, params }) {
            if (method !== "eth_call") throw new Error(`unexpected ${method}`)
            const { args } = decodeFunctionData({
                abi: getNonceAbi,
                data: (params as [{ data: Hex }])[0].data
            })
            return encodeFunctionResult({
                abi: getNonceAbi,
                functionName: "getNonce",
                result: args[1] << 64n
            })
        }
    })
})

const nonceKey = (lane: number) =>
    BigInt(concat([toHex(lane, { size: 3 }), "0x00", validatorAddress]))

describe("toNexusSmartAccount", () => {
    test("getNonce masks the nonce key to 3 bytes", async () => {
        const account = await toNexusSmartAccount({
            client,
            owners: [privateKeyToAccount(generatePrivateKey())],
            version: "1.0.0",
            address: "0x1111111111111111111111111111111111111111"
        })

        const keyOf = async (key: bigint) =>
            (await account.getNonce({ key })) >> 64n

        expect(await keyOf(0n)).toBe(nonceKey(0))
        expect(await keyOf(5n)).toBe(nonceKey(5))
        expect(await keyOf(0xfffffen)).toBe(nonceKey(0xfffffe))
        expect(await keyOf(0xffffffn)).toBe(nonceKey(0xffffff))
        expect(await keyOf(0x1000000n)).toBe(nonceKey(0))
        expect(await keyOf(0x1000005n)).toBe(nonceKey(5))
    })
})
