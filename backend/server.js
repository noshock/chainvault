
require('dotenv').config();

const express = require('express');
const cors = require('cors');

const app = express();

app.use(cors({
  origin: [
    'http://localhost:5173',
    'http://localhost:5174'
  ]
}));
app.use(express.json());

const CONTRACT_ADDRESS = '0x8da05B941Fb8c895137F778bFDa177Be5bBd33C7';
const ETHERSCAN_API = 'https://api.etherscan.io/v2/api';


function decodeLog(log) {
  const events = {
    '0x6c703791f399558807424f489ccd811c72b4ff0b74af547264fad7c646776df0': 'ETHDeposited',
    '0x94b2de810873337ed265c5f8cf98c9cffefa06b8607f9a2f1fbaebdfbcfbef1c': 'ETHWithdrawn',
    '0x1da521c13439ac6ab125c52e0da7dd7de929f09e58aa0f89ebe3dbb12e63a52b': 'TokenAllowlistUpdated',
    '0xf1444b5cad7ce70cb018d1b8edc8618fe303f3c7f034d8d572a6e27facbf2bef': 'TokenDeposited',
    '0x8210728e7c071f615b840ee026032693858fbcd5e5359e67e438c890f59e5620': 'TokenWithdrawn',
  };

  const eventName = events[log.topics[0].toLowerCase()];

  if (!eventName) return null;

  const address = (topic) => '0x' + topic.slice(-40);
  const amount = () => BigInt(log.data).toString();

  let args = {};

  if (eventName === 'ETHDeposited' || eventName === 'ETHWithdrawn') {
    args = {
      account: address(log.topics[1]),
      amount: amount(),
    };
  } else if (eventName === 'TokenAllowlistUpdated') {
    args = {
      token: address(log.topics[1]),
      allowed: BigInt(log.data) === 1n,
    };
  } else {
    args = {
      token: address(log.topics[1]),
      account: address(log.topics[2]),
      amount: amount(),
    };
  }

  return {
    eventName,
    args,
    blockNumber: parseInt(log.blockNumber, 16),
    timestamp: parseInt(log.timeStamp, 16),
    transactionHash: log.transactionHash,
  };
}



app.get('/api/transactions', async (req, res) => {
  try {
    if (!process.env.ETHERSCAN_API_KEY) {
      return res.status(500).json({
        error: 'Etherscan API key is missing',
      });
    }

    const params = new URLSearchParams({
      chainid: '11155111',
      module: 'logs',
      action: 'getLogs',
      address: CONTRACT_ADDRESS,
      fromBlock: '12105000',
      toBlock: 'latest',
      page: '1',
      offset: '1000',
      sort: 'desc',
      apikey: process.env.ETHERSCAN_API_KEY,
    });

    const response = await fetch(`${ETHERSCAN_API}?${params}`, {
      signal: AbortSignal.timeout(15000),
    });

    const data = await response.json();

    if (data.status === '0') {
      if (data.message === 'No records found') {
        return res.json({ transactions: [] });
      }

      throw new Error(data.result || data.message);
    }

    if (!Array.isArray(data.result)) {
      throw new Error('Unexpected Etherscan response');
    }

    const decodedTransactions = data.result
      .map(decodeLog)
      .filter(Boolean);

    res.json({ transactions: decodedTransactions });
  } catch (error) {
    console.error('Transaction history error:', error.message);

    res.status(500).json({
      error: 'Could not fetch transaction history',
    });
  }
});


const PORT = process.env.PORT || 4000;

app.listen(PORT, () => {
  console.log(`ChainVault API running on http://localhost:${PORT}`);
});
