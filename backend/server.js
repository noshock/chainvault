require('dotenv').config()

const express = require('express')
const cors = require('cors')

const app = express()

// Websites allowed to call this API. Comma-separated, for example:
// CORS_ORIGIN=https://chainvault.vercel.app,http://localhost:5173
const allowedOrigins = (
  process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:5174'
)
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean)

app.use(cors({ origin: allowedOrigins }))
app.use(express.json())

// Etherscan's free tier allows about 5 requests per second. Cache the decoded
// history briefly so a busy public site does not hit that limit.
const CACHE_MS = 15_000
let cache = { at: 0, body: null }

const CONTRACT_ADDRESS = '0xDA9ea05F220810C5Eea38E382C663c8FcE0a4fF7'
const ETHERSCAN_API = 'https://api.etherscan.io/v2/api'

function decodeLog(log) {
  if (
    !log ||
    !Array.isArray(log.topics) ||
    typeof log.topics[0] !== 'string' ||
    typeof log.data !== 'string' ||
    !/^0x([0-9a-fA-F]{2})*$/.test(log.data)
  ) {
    throw new Error('Malformed event log')
  }

  const events = {
    '0x6c703791f399558807424f489ccd811c72b4ff0b74af547264fad7c646776df0':
      'ETHDeposited',
    '0x94b2de810873337ed265c5f8cf98c9cffefa06b8607f9a2f1fbaebdfbcfbef1c':
      'ETHWithdrawn',
    '0x1da521c13439ac6ab125c52e0da7dd7de929f09e58aa0f89ebe3dbb12e63a52b':
      'TokenAllowlistUpdated',
    '0xf1444b5cad7ce70cb018d1b8edc8618fe303f3c7f034d8d572a6e27facbf2bef':
      'TokenDeposited',
    '0x8210728e7c071f615b840ee026032693858fbcd5e5359e67e438c890f59e5620':
      'TokenWithdrawn',
    '0x196e6601eb68141737e4636af773e3013089d698090efd395ba859863e1f2f9c':
      'WithdrawalRequested',
    '0x06788d6037cfde4c7d6701eaa3ddf0875dfe514ed5d6ea4ca14e36c24b107841':
      'WithdrawalCancelled',
    '0x121eb3d5e027dba2c931e672efb7d244364546af71aef554f4c26e802c143c9b':
      'WithdrawalExecuted',
    '0x62e78cea01bee320cd4e420270b5ea74000d11b0c9f74754ebdbfc544b05a258':
      'Paused',
    '0x5db9ee0a495bf2e6ff9c91a7834c1ba4fdd244a5e8aa4e537bd38aeae4b073aa':
      'Unpaused',
  }

  const eventName = events[log.topics[0].toLowerCase()]
  if (!eventName) return null

  let args = {}

  const address = (topic) => {
    if (typeof topic !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(topic)) {
      throw new Error(`Invalid indexed address topic: ${eventName}`)
    }

    return '0x' + topic.slice(-40)
  }
  const dataWord = (index) => {
    const start = 2 + index * 64
    const word = log.data.slice(start, start + 64)

    if (!/^[0-9a-fA-F]{64}$/.test(word)) {
      throw new Error(`Invalid event data: ${eventName}`)
    }

    return BigInt('0x' + word).toString()
  }

  if (eventName === 'ETHDeposited' || eventName === 'ETHWithdrawn') {
    args = {
      account: address(log.topics[1]),
      amount: dataWord(0),
    }
  } else if (eventName === 'TokenAllowlistUpdated') {
    args = {
      token: address(log.topics[1]),
      allowed: BigInt(dataWord(0)) === 1n,
    }
  } else if (eventName === 'TokenDeposited' || eventName === 'TokenWithdrawn') {
    args = {
      token: address(log.topics[1]),
      account: address(log.topics[2]),
      amount: dataWord(0),
    }
  } else if (eventName === 'WithdrawalRequested') {
    args = {
      asset: address(log.topics[1]),
      owner: address(log.topics[2]),
      amount: dataWord(0),
      executableAt: dataWord(1),
    }
  } else if (eventName === 'WithdrawalCancelled') {
    args = {
      asset: address(log.topics[1]),
      owner: address(log.topics[2]),
    }
  } else if (eventName === 'WithdrawalExecuted') {
    args = {
      asset: address(log.topics[1]),
      owner: address(log.topics[2]),
      amount: dataWord(0),
    }
  } else if (eventName === 'Paused' || eventName === 'Unpaused') {
    args = {
      account: '0x' + log.data.slice(-40),
    }
  }

  return {
    eventName,
    args,
    blockNumber: parseInt(log.blockNumber, 16),
    timestamp: parseInt(log.timeStamp, 16),
    transactionHash: log.transactionHash,
  }
}

app.get('/health', (req, res) => {
  res.json({ ok: true })
})

app.get('/api/transactions', async (req, res) => {
  try {
    if (cache.body && Date.now() - cache.at < CACHE_MS) {
      return res.json(cache.body)
    }

    if (!process.env.ETHERSCAN_API_KEY) {
      return res.status(500).json({
        error: 'Etherscan API key is missing',
      })
    }

    const params = new URLSearchParams({
      chainid: '11155111',
      module: 'logs',
      action: 'getLogs',
      address: CONTRACT_ADDRESS,
      fromBlock: '12248982',
      toBlock: 'latest',
      page: '1',
      offset: '1000',
      sort: 'desc',
      apikey: process.env.ETHERSCAN_API_KEY,
    })

    const response = await fetch(`${ETHERSCAN_API}?${params}`, {
      signal: AbortSignal.timeout(15000),
    })

    const data = await response.json()

    if (data.status === '0') {
      if (data.message === 'No records found') {
        cache = { at: Date.now(), body: { transactions: [] } }
        return res.json(cache.body)
      }

      throw new Error(data.result || data.message)
    }

    if (!Array.isArray(data.result)) {
      throw new Error('Unexpected Etherscan response')
    }

    const decodedTransactions = data.result.map(decodeLog).filter(Boolean)

    cache = { at: Date.now(), body: { transactions: decodedTransactions } }
    res.json(cache.body)
  } catch (error) {
    console.error('Transaction history error:', error.message)

    res.status(500).json({
      error: 'Could not fetch transaction history',
    })
  }
})

const PORT = process.env.PORT || 4000

app.listen(PORT, () => {
  console.log(`ChainVault API listening on port ${PORT}`)
  console.log(`Allowed origins: ${allowedOrigins.join(', ')}`)
})
