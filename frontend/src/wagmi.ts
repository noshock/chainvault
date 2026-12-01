import { createConfig, http } from 'wagmi'
import { sepolia } from 'wagmi/chains'
import { injected, mock } from 'wagmi/connectors'

// Dev-only: open http://localhost:5173/?preview to view the dashboard as the
// vault owner without a wallet extension. Read-only; it cannot sign anything.
const PREVIEW_OWNER = '0x6CcC55Aa5Bb37DCF3f4e99D638E5707FD1B6c933'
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
