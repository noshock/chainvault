# ChainVault

ChainVault is a security-focused, owner-controlled Ethereum vault built with Solidity and React. It allows anyone to deposit ETH and approved ERC-20 tokens while restricting withdrawals to the vault owner through a 24-hour timelock.

The project is deployed and tested on the Ethereum Sepolia testnet.

**Live app: [chainvault-olive.vercel.app](https://chainvault-olive.vercel.app)**

To try it, connect MetaMask on Sepolia (the app offers a one-click network switch), get Sepolia ETH for gas from any Sepolia faucet, then click **Get 100 test CVT** and deposit ETH or CVT. The activity API runs on Render's free tier, so the first load after a quiet period can take up to a minute.

## Features

- Anyone can deposit ETH.
- Anyone can deposit allowlisted ERC-20 tokens.
- Anyone can claim 100 test CVT once every 24 hours from the built-in faucet.
- Only the owner can request withdrawals.
- Withdrawals have a 24-hour execution delay.
- The owner can cancel pending withdrawals.
- A separate guardian can cancel withdrawals, ownership transfers and guardian changes, and pause the vault.
- Emergency pause and unpause functionality.
- Two-step ownership transfer with a 24-hour delay.
- Ownership renunciation is disabled.
- Reentrancy protection.
- Safe ERC-20 transfers using OpenZeppelin SafeERC20.
- Transaction history through the backend API.
- React dashboard with wallet connection, vault balances and a one-click switch to Sepolia.

## Architecture

ChainVault consists of three main components:

1. **Smart Contracts** — Manage deposits, token allowlisting, ownership, pausing, and timelocked withdrawals.
2. **Frontend** — React dashboard for connecting a wallet and interacting with the vault.
3. **Backend** — Express API that retrieves and decodes Sepolia transaction events.

## Technology Stack

### Smart Contracts
- Solidity 0.8.26
- Foundry
- OpenZeppelin Contracts 5.6.1

### Frontend
- React 19
- TypeScript
- Vite
- Wagmi
- Viem
- TanStack Query
- Tailwind CSS

### Backend
- Node.js
- Express 5
- CORS
- dotenv

### Network
- Ethereum Sepolia Testnet

## Sepolia Deployments

| Contract | Address |
|---|---|
| ChainVault | `0xDA9ea05F220810C5Eea38E382C663c8FcE0a4fF7` |
| CVT Faucet Token | `0xF4fcaC16344EFb513527a27CcFD4c20B1D08f1eE` |
| Old CVT Token (retired) | `0x1B07f2CD675e1a4704adfCb5059c65792F40a7e8` |

Explorer links:

- [ChainVault on Sepolia Etherscan](https://sepolia.etherscan.io/address/0xDA9ea05F220810C5Eea38E382C663c8FcE0a4fF7)
- [CVT Faucet Token on Sepolia Etherscan](https://sepolia.etherscan.io/address/0xF4fcaC16344EFb513527a27CcFD4c20B1D08f1eE)

### Current vault configuration

| Setting | Value |
|---|---|
| Owner | [`0x5886B4CC06Bf32A8F51927552c7404467a8C8F19`](https://sepolia.etherscan.io/address/0x5886B4CC06Bf32A8F51927552c7404467a8C8F19) |
| Guardian | [`0x80177937C42A366F50CaD4123B83c02328E5aDfF`](https://sepolia.etherscan.io/address/0x80177937C42A366F50CaD4123B83c02328E5aDfF) |
| Deployment block | `12248982` |
| Deployment transaction | [`0x42d7…e13e`](https://sepolia.etherscan.io/tx/0x42d7594da75f92d37ef87e5e01adb9413b262ff879102f4eebacc7dbf069e13e) |
| CVT faucet token | [`0xF4fc…f1eE`](https://sepolia.etherscan.io/address/0xF4fcaC16344EFb513527a27CcFD4c20B1D08f1eE), deployed in block `12250253` ([`0xe3b3…3320`](https://sepolia.etherscan.io/tx/0xe3b3d1db4de50b12f4de194dc25899e300a7a9248a0a0d16c80e4f9c15433320)) |
| CVT faucet allowlisted | Yes, in block `12250270` ([`0xda69…12be`](https://sepolia.etherscan.io/tx/0xda69bdb9c90834899e7ffad29776850510ce777985698f905c656c24b41a12be)) |
| Old CVT allowlisted | Yes, in block `12248996` ([`0xf3d7…56ea`](https://sepolia.etherscan.io/tx/0xf3d7867361a8ae87f30ed4dc9fc6df0309e3051d80bc2ac715a92e33852456ea)) |
| Withdrawal delay | 24 hours |
| Ownership transfer delay | 24 hours |
| Guardian change delay | 24 hours |

### Test token faucet

The original CVT token (`0x1B07…a7e8`, `src/MockERC20.sol`) minted its whole supply to the retired owner wallet and cannot mint more, so visitors have no way to get it. `src/CVTFaucet.sol`, deployed at `0xF4fcaC16344EFb513527a27CcFD4c20B1D08f1eE`, replaces it: anyone can call `faucet()` to receive 100 CVT, at most once every 24 hours per address. It has no owner and no admin functions.

The dashboard shows a **Get 100 test CVT** button under the CVT balance whenever the configured token has a faucet, and hides it otherwise.

### Previous deployment (retired)

The first vault, [`0xe16d19cA12CFC8E8F191cB1018F9CeBB1C69E8f8`](https://sepolia.etherscan.io/address/0xe16d19cA12CFC8E8F191cB1018F9CeBB1C69E8f8), had a single owner and no guardian. Access to its owner key was lost, so its remaining 0.0009 test ETH can never be withdrawn and ownership can never be transferred. That is the contract working as designed, and it is the reason the guardian role and the ownership transfer timelock were added. The current vault replaces it, and the app no longer reads from it.

## Getting Started

### Prerequisites

- Git
- Foundry
- Node.js and npm
- MetaMask or another compatible wallet
- Sepolia test ETH for testing transactions

### Clone the Repository

```bash
git clone --recurse-submodules https://github.com/noshock/chainvault.git
cd chainvault
```

### Install Dependencies

```bash
forge install
cd frontend && npm install
cd ../backend && npm install
```

### Build Smart Contracts

```bash
forge build
```

### Run Tests

```bash
forge test
```

### Format Solidity

```bash
forge fmt
```

## Environment Configuration

Create a root `.env` file:

```env
SEPOLIA_RPC_URL=your_sepolia_rpc_url
INITIAL_OWNER=your_owner_wallet_address
INITIAL_GUARDIAN=your_guardian_wallet_address
```

The guardian must be a different wallet from the owner, ideally a separate key or hardware wallet.

Create a `backend/.env` file (see `backend/.env.example`):

```env
ETHERSCAN_API_KEY=your_etherscan_api_key
PORT=4000
CORS_ORIGIN=http://localhost:5173
```

The frontend reads the backend address from `VITE_API_URL` and falls back to `http://localhost:4000`, so no frontend env file is needed for local development. See `frontend/.env.example`.

> **Never commit or share actual secret values, private keys, or passwords.**

## Deploying the Smart Contract

After configuring your environment and Foundry keystore:

```bash
forge script script/DeployChainVault.s.sol:DeployChainVault \
  --rpc-url sepolia \
  --account chainvault-owner \
  --broadcast \
  --gas-estimate-multiplier 800
```

Sepolia currently charges about 13M gas to deploy ChainVault, while Foundry's local simulation estimates about 1.9M. Without the multiplier the deployment runs out of gas and fails. You only pay for the gas actually used.

Then allowlist the CVT test token on the new vault:

```bash
cast send <VAULT_ADDRESS> "setTokenAllowed(address,bool)" \
  0xF4fcaC16344EFb513527a27CcFD4c20B1D08f1eE true \
  --rpc-url sepolia \
  --account chainvault-owner
```

After deploying, update the vault address in `frontend/src/contracts.ts` and `backend/server.js`, and set `fromBlock` in `backend/server.js` to the deployment block.

### Deploy the CVT faucet token

```bash
forge script script/DeployCVTFaucet.s.sol:DeployCVTFaucet \
  --rpc-url sepolia \
  --account chainvault-owner \
  --broadcast \
  --gas-estimate-multiplier 800
```

Allowlist it on the vault, then set `DEPLOYED_CVT_ADDRESS` in `frontend/src/contracts.ts` to the new address:

```bash
cast send 0xDA9ea05F220810C5Eea38E382C663c8FcE0a4fF7 "setTokenAllowed(address,bool)" \
  0xF4fcaC16344EFb513527a27CcFD4c20B1D08f1eE true \
  --rpc-url sepolia \
  --account chainvault-owner
```

Verify the faucet token on Etherscan (it has no constructor arguments):

```bash
forge verify-contract 0xF4fcaC16344EFb513527a27CcFD4c20B1D08f1eE \
  src/CVTFaucet.sol:CVTFaucet \
  --chain sepolia \
  --etherscan-api-key $ETHERSCAN_API_KEY \
  --watch
```

### Verify the contract on Etherscan

Verification publishes the source code on Etherscan so anyone can read it and confirm it matches the deployed bytecode:

```bash
forge verify-contract 0xDA9ea05F220810C5Eea38E382C663c8FcE0a4fF7 \
  src/ChainVault.sol:ChainVault \
  --chain sepolia \
  --constructor-args $(cast abi-encode "constructor(address,address)" \
    0x5886B4CC06Bf32A8F51927552c7404467a8C8F19 \
    0x80177937C42A366F50CaD4123B83c02328E5aDfF) \
  --etherscan-api-key $ETHERSCAN_API_KEY \
  --watch
```

## Running the Frontend

```bash
cd frontend
npm run dev
```

Build the frontend:

```bash
npm run build
```

## Running the Backend

Open another terminal from the repository root:

```bash
cd backend
npm start
```

Backend API endpoints:

```http
GET /api/transactions
GET /health
```

The backend retrieves and decodes Sepolia transaction logs using the Etherscan API and caches the result for 15 seconds to stay within Etherscan's free rate limit.

## Publishing the App

The frontend and backend are hosted separately. Both have free tiers.

### 1. Backend on Render

1. In Render, choose **New > Blueprint** and select this repository. Render reads `render.yaml`.
2. Enter the two secret values when asked:
   - `ETHERSCAN_API_KEY`: your Etherscan key
   - `CORS_ORIGIN`: your frontend URL, for example `https://chainvault.vercel.app` (you can update it after step 2)
3. After the deploy, open `https://<your-service>.onrender.com/health`. It should return `{"ok":true}`.

Free Render services sleep when idle, so the first request after a while can take up to a minute.

### 2. Frontend on Vercel

1. In Vercel, choose **Add New > Project** and import this repository.
2. Set **Root Directory** to `frontend`. Vercel detects Vite automatically.
3. Add the environment variable `VITE_API_URL` with your Render URL, for example `https://chainvault-api.onrender.com`.
4. Deploy. Every push to `main` redeploys automatically.

### 3. Connect the two

Set `CORS_ORIGIN` on Render to your exact Vercel URL, without a trailing slash, and redeploy the backend. To allow several sites, separate them with commas.

## Security Design

- OpenZeppelin `Ownable2Step` for ownership transfers.
- `ReentrancyGuard` for reentrancy protection.
- `SafeERC20` for ERC-20 interactions.
- `Pausable` for emergency controls.
- 24-hour withdrawal timelock.
- Withdrawal cancellation.
- Token balance-delta checks.
- Ownership renunciation disabled.

### Guardian

The 24-hour timelock only helps if someone other than the owner can act during the delay. The guardian is that second key.

| Action | Owner | Guardian |
|---|---|---|
| Request / execute withdrawals | ✅ | ❌ |
| Cancel pending withdrawals | ✅ | ✅ |
| Pause | ✅ | ✅ |
| Unpause | ✅ | ❌ |
| Start ownership transfer (accepted after 24h) | ✅ | ❌ |
| Cancel pending ownership transfer | ✅ (`transferOwnership(address(0))`) | ✅ |
| Propose new guardian (executed after 24h) | ✅ | ❌ |
| Cancel pending guardian change | ✅ | ✅ |
| Hand guardian role to a new key immediately | ❌ | ✅ |

If the owner key is stolen, every route to the funds (withdrawal, ownership transfer, guardian swap) is delayed 24 hours and can be cancelled by the guardian. The guardian can never move funds.

## Important Limitations

- ChainVault is owner-controlled. Depositors do not have individual balances or automatic refund rights.
- Only allowlisted ERC-20 tokens are supported.
- Fee-on-transfer and rebasing tokens are unsupported.
- The current owner receives withdrawals.
- The guardian can block withdrawals indefinitely. A compromised or lost guardian key can freeze the vault, but cannot steal from it.
- The guardian only helps if someone watches the vault's events during the 24-hour window.
- Forced ETH transfers may not generate deposit events.
- The project has not undergone a professional security audit.
- Sepolia is a test network. Do not deposit real funds.

## Testing

Run the complete Foundry test suite:

```bash
forge test
```

Run the end-to-end fork tests against the deployed Sepolia vault (skipped when `SEPOLIA_RPC_URL` is not set):

```bash
SEPOLIA_RPC_URL=your_sepolia_rpc_url forge test --match-contract ChainVaultForkTest
```
The suite has 106 tests: unit, fuzz, invariant and Sepolia fork tests. `ChainVault.sol` coverage is 96.6% of lines and 86.1% of branches:

```bash
forge coverage --no-match-coverage "(test|script)"
```

Check formatting:

```bash
forge fmt --check
```

## Future Improvements

- Professional smart contract security audit.
- Expanded automated security testing.
- Improved monitoring and observability.
- Frontend accessibility improvements.

## License

MIT
