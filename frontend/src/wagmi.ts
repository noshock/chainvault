import { createConfig, http } from 'wagmi'
import { sepolia } from 'wagmi/chains'
import { injected, mock } from 'wagmi/connectors'

// Dev-only: open http://localhost:5173/?preview to view the dashboard as the
// vault owner without a wallet extension. Read-only; it cannot sign anything.
const PREVIEW_OWNER = '0x5886B4CC06Bf32A8F51927552c7404467a8C8F19'
export const isPreview =
  import.meta.env.DEV && new URLSearchParams(window.location.search).has('preview')

export const config = createConfig({
  chains: [sepolia],
  connectors: isPreview
    ? [mock({ accounts: [PREVIEW_OWNER], features: { defaultConnected: true } })]
    : [injected()],
  transports: {
    [sepolia.id]: http(),
  },
})
