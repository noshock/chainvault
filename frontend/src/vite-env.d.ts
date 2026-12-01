/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the ChainVault backend, for example https://chainvault-api.onrender.com */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
