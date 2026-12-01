import { createConfig, fallback, http } from 'wagmi'
import { sepolia } from 'wagmi/chains'
import { injected, mock } from 'wagmi/connectors'

// Dev-only helpers, ignored in production builds:
//   ?preview                 view the dashboard as the vault owner, no extension needed
//   ?preview=0xAddress       view it as any address (for example the guardian)
//   ?rpc=http://127.0.0.1:8545  read and send through a local fork (anvil)
// The preview wallet holds no keys. On real Sepolia it cannot send anything; on an
// anvil fork started with --auto-impersonate its transactions go through.
const PREVIEW_OWNER = '0x5886B4CC06Bf32A8F51927552c7404467a8C8F19'

const params = import.meta.env.DEV
  ? new URLSearchParams(window.location.search)
  : new URLSearchParams()

const previewParam = params.get('preview')
export const isPreview = params.has('preview')
const previewAccount = (
  previewParam && /^0x[0-9a-fA-F]{40}$/.test(previewParam)
    ? previewParam
    : PREVIEW_OWNER
) as `0x${string}`

const rpcOverride = params.get('rpc') ?? undefined

// The mock connector sends transactions to the chain's default RPC URL, so the
// override has to replace that URL too, not only the read transport.
const chain = rpcOverride
  ? { ...sepolia, rpcUrls: { default: { http: [rpcOverride] } } }
  : sepolia

export const config = createConfig({
  chains: [chain],
  connectors: isPreview
    ? [mock({ accounts: [previewAccount], features: { defaultConnected: true } })]
    : [injected()],
  transports: {
    // One public RPC is not enough: viem's default Sepolia endpoint rate-limits
    // shared traffic, and when reads fail every wallet shows up as Visitor.
    // fallback() moves on to the next endpoint whenever one errors.
    [sepolia.id]: rpcOverride
      ? http(rpcOverride)
      : fallback([
          http('https://ethereum-sepolia-rpc.publicnode.com'),
          http('https://sepolia.gateway.tenderly.co'),
          http(),
        ]),
  },
})
