import { type Hex, concat, slice } from "viem"
import { describe, expect, test } from "vitest"
import { encodeCallData as encodeKernelCallData } from "../accounts/kernel/utils/encodeCallData"
import { encodeExecutionMode } from "../actions/erc7579/supportsExecutionMode"
import { decode7579Calls } from "./decode7579Calls"
import { encode7579Calls } from "./encode7579Calls"

// ERC-7579 ExecType: 0x00 = default (revert on failure), 0x01 = try
const EXECTYPE_DEFAULT = "0x00" as const
const EXECTYPE_TRY = "0x01" as const

const call = {
    to: "0x1234567890123456789012345678901234567890",
    value: 1n,
    data: "0x1234"
} as const

// mode is the first argument of execute(bytes32,bytes): byte 1 is the exec type
const execTypeOfCallData = (callData: Hex) => slice(callData, 4 + 1, 4 + 2)

describe.each(["call", "batchcall", "delegatecall"] as const)(
    "ERC-7579 exec type (%s)",
    (type) => {
        const calls = type === "batchcall" ? [call, call] : [call]

        test.each([
            [true, EXECTYPE_DEFAULT],
            [undefined, EXECTYPE_DEFAULT],
            [false, EXECTYPE_TRY]
        ])("revertOnError: %s encodes exec type %s", (revertOnError, byte) => {
            expect(
                slice(encodeExecutionMode({ type, revertOnError }), 1, 2)
            ).toBe(byte)
            expect(
                execTypeOfCallData(
                    encode7579Calls({
                        mode: { type, revertOnError },
                        callData: calls
                    })
                )
            ).toBe(byte)
        })

        test.each([
            [EXECTYPE_DEFAULT, true],
            [EXECTYPE_TRY, false]
        ])("decodes exec type %s as revertOnError: %s", (byte, expected) => {
            const encoded = encode7579Calls({
                mode: { type },
                callData: calls
            })
            // set the exec type byte directly so the decoder is checked against the spec, not the encoder
            const callData = concat([
                slice(encoded, 0, 5),
                byte,
                slice(encoded, 6)
            ])

            expect(execTypeOfCallData(callData)).toBe(byte)
            expect(decode7579Calls(callData).mode.revertOnError).toBe(expected)
        })
    }
)

describe("account encodeCalls use the default (reverting) exec type", () => {
    test.each([[[call]], [[call, call]]])("kernel v3", (calls) => {
        expect(
            execTypeOfCallData(
                encodeKernelCallData({ kernelVersion: "0.3.1", calls })
            )
        ).toBe(EXECTYPE_DEFAULT)
    })
})
