import { http, createClient, getAddress } from "viem"
import { entryPoint07Address } from "viem/account-abstraction"
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { foundry } from "viem/chains"
import { describe, expect, test } from "vitest"
import { toSafeSmartAccount } from "./toSafeSmartAccount"

describe("toSafeSmartAccount", () => {
    test("decodeCalls round-trips a batch encoded via MultiSend", async () => {
        const account = await toSafeSmartAccount({
            client: createClient({
                chain: foundry,
                transport: http()
            }),
            owners: [privateKeyToAccount(generatePrivateKey())],
            address: getAddress("0x0000000000000000000000000000000000000001"),
            version: "1.4.1",
            entryPoint: {
                address: entryPoint07Address,
                version: "0.7"
            }
        })

        const calls = [
            {
                to: getAddress("0x1111111111111111111111111111111111111111"),
                value: 1n,
                data: "0x"
            },
            {
                to: getAddress("0x2222222222222222222222222222222222222222"),
                value: 2n,
                data: "0xdeadbeef"
            },
            {
                to: getAddress("0x3333333333333333333333333333333333333333"),
                value: 0n,
                data: "0xc0ffee"
            }
        ] as const

        const encoded = await account.encodeCalls(calls)
        const decoded = await account.decodeCalls(encoded)

        expect(decoded).toStrictEqual(
            calls.map((call) => ({
                to: call.to,
                value: call.value,
                data: call.data
            }))
        )
    })
})
