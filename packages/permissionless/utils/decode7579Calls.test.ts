import { describe, expect, test } from "vitest"
import { decode7579Calls } from "./decode7579Calls"
import { encode7579Calls } from "./encode7579Calls"

describe("decode7579Calls", () => {
    test("round-trips a single call with a non-zero mode selector and context", () => {
        const mode = {
            type: "call",
            revertOnError: false,
            // 4-byte modeSelector and 22-byte modePayload per ERC-7579
            selector: "0x12345678",
            context: "0xaabbccddeeff00112233445566778899aabbccddeeff"
        } as const
        const call = {
            to: "0x1234567890123456789012345678901234567890",
            value: 12345n,
            data: "0xdeadbeef"
        } as const

        const decoded = decode7579Calls(
            encode7579Calls({ mode, callData: [call] })
        )

        // selector and context live at bytes [6:10] and [10:32] of the ModeCode;
        // reading them from the wrong offset corrupts both.
        expect(decoded.mode.type).toBe("call")
        expect(decoded.mode.selector).toBe(mode.selector)
        expect(decoded.mode.context).toBe(mode.context)

        expect(decoded.callData).toHaveLength(1)
        expect(decoded.callData[0].to.toLowerCase()).toBe(call.to)
        expect(decoded.callData[0].value).toBe(call.value)
        expect(decoded.callData[0].data).toBe(call.data)
    })
})
