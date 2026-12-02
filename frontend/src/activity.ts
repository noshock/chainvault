import type { PublicClient } from 'viem'

import { CHAINVAULT_ADDRESS, CHAINVAULT_ABI } from './contracts'

// Activity history comes from the backend first (Etherscan, cached). If the
// backend is asleep or down, the same events are read straight from the chain,
// so the Activity panel never hangs on one service.

const DEPLOY_BLOCK = 12248982n
const LOG_CHUNK = 10_000n
const API_TIMEOUT_MS = 10_000

const SHOWN_EVENTS = new Set([
  'ETHDeposited',
  'ETHWithdrawn',
  'TokenAllowlistUpdated',
  'TokenDeposited',
  'TokenWithdrawn',
  'WithdrawalRequested',
  'WithdrawalCancelled',
  'WithdrawalExecuted',
  'Paused',
  'Unpaused',
])

export type ActivityItem = {
  eventName: string
  args: Record<string, any>
  blockNumber: number
  timestamp: number
  transactionHash: string
}

async function fromBackend(apiUrl: string): Promise<ActivityItem[]> {
  const response = await fetch(`${apiUrl}/api/transactions`, {
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`API error: ${response.status}`)
  const data = await response.json()
  if (!Array.isArray(data.transactions)) throw new Error('Unexpected API response')
  return data.transactions
}

// Rename event arguments to the shape the backend returns.
function toBackendArgs(eventName: string, a: Record<string, any>) {
  const s = (v: unknown) => (typeof v === 'bigint' ? v.toString() : v)
  switch (eventName) {
    case 'ETHDeposited':
      return { account: a.depositor, amount: s(a.amount) }
    case 'ETHWithdrawn':
      return { account: a.owner, amount: s(a.amount) }
    case 'TokenDeposited':
      return { token: a.token, account: a.depositor, amount: s(a.amount) }
    case 'TokenWithdrawn':
      return { token: a.token, account: a.owner, amount: s(a.amount) }
    default:
      return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, s(v)]))
  }
}

async function fromChain(client: PublicClient): Promise<ActivityItem[]> {
  const latest = await client.getBlockNumber()
  const logs = []
  for (let from = DEPLOY_BLOCK; from <= latest; from += LOG_CHUNK) {
    const to = from + LOG_CHUNK - 1n < latest ? from + LOG_CHUNK - 1n : latest
    logs.push(
      ...(await client.getContractEvents({
        address: CHAINVAULT_ADDRESS,
        abi: CHAINVAULT_ABI,
        fromBlock: from,
        toBlock: to,
      })),
    )
  }

  const shown = logs.filter((log) => SHOWN_EVENTS.has(log.eventName))
  const blockNumbers = [...new Set(shown.map((log) => log.blockNumber))]
  const times = new Map<bigint, number>()
  await Promise.all(
    blockNumbers.map(async (blockNumber) => {
      const block = await client.getBlock({ blockNumber })
      times.set(blockNumber, Number(block.timestamp))
    }),
  )

  return shown.map((log) => ({
    eventName: log.eventName,
    args: toBackendArgs(log.eventName, log.args as Record<string, any>),
    blockNumber: Number(log.blockNumber),
    timestamp: times.get(log.blockNumber) ?? 0,
    transactionHash: log.transactionHash,
  }))
}

export async function loadActivity(
  apiUrl: string,
  client: PublicClient | undefined,
): Promise<ActivityItem[]> {
  let items: ActivityItem[]
  try {
    items = await fromBackend(apiUrl)
  } catch (error) {
    if (!client) throw error
    console.warn('Activity API unavailable, reading events from chain:', error)
    items = await fromChain(client)
  }
  return [...items].sort((a, b) => b.blockNumber - a.blockNumber)
}
