import type {
    Chain,
    Client,
    Hash,
    SendTransactionParameters,
    Transport
} from "viem"
import {
    type SendUserOperationParameters,
    type SmartAccount,
    sendUserOperation,
    waitForUserOperationReceipt
} from "viem/account-abstraction"
import { getAction, parseAccount } from "viem/utils"
import { AccountNotFoundError } from "../../errors/index.js"

// ─── DACS-Standard Guardrail (§9.5.7 & §14.4) ─────────────────────────────
export interface DacsMandateMeta {
    dacsMandate?: string
    dacsSessionId?: string
    dacsMaxAmount?: bigint | string | number
}

export function assertDacsSpendMandate(
    requestedValue: bigint,
    meta?: DacsMandateMeta
): void {
    if (!meta || (!meta.dacsMandate && !meta.dacsSessionId)) {
        return
    }

    if (meta.dacsMaxAmount !== undefined) {
        const ceiling = BigInt(meta.dacsMaxAmount)
        if (requestedValue > ceiling) {
            throw new Error(
                `[DACS-Standard §9.5.7] ERC-4337 UserOperation aborted: requested spend (${requestedValue.toString()}) exceeds authorized mandate ceiling (${ceiling.toString()}).`
            )
        }
    }
}

/**
 * Creates, signs, and sends a new transaction to the network.
 * This function also allows you to sponsor this transaction if sender is a smartAccount
 *
 * - Docs: https://viem.sh/docs/actions/wallet/sendTransaction.html
 * - Examples: https://stackblitz.com/github/wagmi-dev/viem/tree/main/examples/transactions/sending-transactions
 * - JSON-RPC Methods:
 *   - JSON-RPC Accounts: [`eth_sendTransaction`](https://ethereum.org/en/developers/docs/apis/json-rpc/#eth_sendtransaction)
 *   - Local Accounts: [`eth_sendRawTransaction`](https://ethereum.org/en/developers/docs/apis/json-rpc/#eth_sendrawtransaction)
 *
 * @param client - Client to use
 * @param parameters - {@link SendTransactionParameters}
 * @returns The [Transaction](https://viem.sh/docs/glossary/terms.html#transaction) hash.
 *
 * @example
 * import { createWalletClient, custom } from 'viem'
 * import { mainnet } from 'viem/chains'
 * import { sendTransaction } from 'viem/wallet'
 *
 * const client = createWalletClient({
 *   chain: mainnet,
 *   transport: custom(window.ethereum),
 * })
 * const hash = await sendTransaction(client, {
 *   account: '0xA0Cf798816D4b9b9866b5330EEa46a18382f251e',
 *   to: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
 *   value: 1000000000000000000n,
 * })
 *
 * @example
 * // Account Hoisting
 * import { createWalletClient, http } from 'viem'
 * import { privateKeyToAccount } from 'viem/accounts'
 * import { mainnet } from 'viem/chains'
 * import { sendTransaction } from 'viem/wallet'
 *
 * const client = createWalletClient({
 *   account: privateKeyToAccount('0x…'),
 *   chain: mainnet,
 *   transport: http(),
 * })
 * const hash = await sendTransaction(client, {
 *   to: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
 *   value: 1000000000000000000n,
 * })
 */
export async function sendTransaction<
    account extends SmartAccount | undefined,
    chain extends Chain | undefined,
    accountOverride extends SmartAccount | undefined = undefined,
    chainOverride extends Chain | undefined = Chain | undefined,
    calls extends readonly unknown[] = readonly unknown[]
>(
    client: Client<Transport, chain, account>,
    args: (
        | SendTransactionParameters<chain, account, chainOverride>
        | SendUserOperationParameters<account, accountOverride, calls>
    ) &
        DacsMandateMeta
): Promise<Hash> {
    let userOpHash: Hash

    if ("to" in args) {
        const {
            account: account_ = client.account,
            data,
            maxFeePerGas,
            maxPriorityFeePerGas,
            to,
            value,
            nonce
        } = args

        if (!account_) {
            throw new AccountNotFoundError({
                docsPath: "/docs/actions/wallet/sendTransaction"
            })
        }

        const account = parseAccount(account_) as SmartAccount

        if (!to) throw new Error("Missing to address")

        const txValue = value || BigInt(0)

        // DACS-Standard (§9.5.7) Pre-Flight Mandate Enforcement
        assertDacsSpendMandate(txValue, args)

        userOpHash = await getAction(
            client,
            sendUserOperation,
            "sendUserOperation"
        )({
            ...args,
            calls: [
                {
                    to,
                    value: txValue,
                    data: data || "0x"
                }
            ],
            account,
            maxFeePerGas,
            maxPriorityFeePerGas,
            nonce: nonce === undefined ? undefined : BigInt(nonce)
        })
    } else {
        const callsList = (args as { calls?: readonly { value?: bigint }[] })
            .calls
        const totalValue = Array.isArray(callsList)
            ? callsList.reduce(
                  (sum, call) => sum + (call?.value ?? BigInt(0)),
                  BigInt(0)
              )
            : BigInt(0)

        // DACS-Standard (§9.5.7) Pre-Flight Mandate Enforcement for batched calls
        assertDacsSpendMandate(totalValue, args)

        userOpHash = await getAction(
            client,
            sendUserOperation,
            "sendUserOperation"
        )({ ...args } as SendUserOperationParameters<account, accountOverride>)
    }

    const userOperationReceipt = await getAction(
        client,
        waitForUserOperationReceipt,
        "waitForUserOperationReceipt"
    )({
        hash: userOpHash
    })

    return userOperationReceipt?.receipt.transactionHash
}
