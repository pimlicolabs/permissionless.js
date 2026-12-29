import { Signature } from "ox"
import {
    type Hash,
    type Hex,
    type LocalAccount,
    type Prettify,
    type SignMessageReturnType,
    type SignableMessage,
    encodeAbiParameters,
    hashMessage
} from "viem"
import type { WebAuthnAccount } from "viem/account-abstraction"
import { signMessage as _signMessage } from "viem/actions"
import { isWebAuthnAccount } from "./isWebAuthnAccount.js"
import {
    type WrapMessageHashParams,
    wrapMessageHash
} from "./wrapMessageHash.js"

// Uses `hash` unchanged as the passkey challenge: only for digests that are
// already domain separated (a UserOperation hash or a Kernel-wrapped hash).
export async function signHashWithWebAuthn({
    owner,
    hash
}: {
    owner: WebAuthnAccount
    hash: Hash
}): Promise<Hex> {
    const { signature: signatureData, webauthn } = await owner.sign({ hash })
    const signature = Signature.fromHex(signatureData)

    return encodeAbiParameters(
        [
            { name: "authenticatorData", type: "bytes" },
            { name: "clientDataJSON", type: "string" },
            { name: "responseTypeLocation", type: "uint256" },
            { name: "r", type: "uint256" },
            { name: "s", type: "uint256" },
            { name: "usePrecompiled", type: "bool" }
        ],
        [
            webauthn.authenticatorData,
            webauthn.clientDataJSON,
            BigInt(webauthn.typeIndex ?? 0),
            BigInt(signature.r),
            BigInt(signature.s),
            false // TODO: check if it is a RIP 7212 supported network
        ]
    )
}

export async function signMessage({
    message,
    owner,
    address: accountAddress,
    version: accountVersion,
    chainId,
    eip7702 = false
}: Prettify<
    {
        message: SignableMessage
        owner: LocalAccount | WebAuthnAccount
        eip7702?: boolean
    } & WrapMessageHashParams
>): Promise<SignMessageReturnType> {
    if (isWebAuthnAccount(owner)) {
        return signHashWithWebAuthn({
            owner,
            hash: wrapMessageHash({
                hash: hashMessage(message),
                version: accountVersion,
                address: accountAddress,
                chainId
            })
        })
    }

    if (eip7702) {
        return owner.signTypedData({
            message: { hash: hashMessage(message) },
            primaryType: "Kernel",
            types: {
                Kernel: [{ name: "hash", type: "bytes32" }]
            },
            domain: {
                name: "Kernel",
                version: accountVersion,
                chainId: chainId,
                verifyingContract: accountAddress
            }
        })
    }

    if (accountVersion === "0.2.1" || accountVersion === "0.2.2") {
        // No on-chain message wrapper: sign the EIP-191 hash of the message hash,
        // so a message signature is never `personal_sign(userOpHash)`.
        return owner.signMessage({
            message: { raw: hashMessage(message) }
        })
    }

    const wrappedMessageHash = wrapMessageHash({
        hash: hashMessage(message),
        version: accountVersion,
        address: accountAddress,
        chainId
        // chainId: client.chain
        //     ? client.chain.id
        //     : await client.extend(publicActions).getChainId()
    })

    return owner.signMessage({
        message: { raw: wrappedMessageHash }
    })
}
