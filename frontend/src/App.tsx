import {
  useState,
  useEffect,
  useCallback,
  type ReactNode,
  type ButtonHTMLAttributes,
} from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import {
  useAccount,
  useBalance,
  useBlock,
  useReadContract,
  useReadContracts,
  useConnect,
  useDisconnect,
  useSwitchChain,
  useWriteContract,
  useWaitForTransactionReceipt,
} from 'wagmi'

import { formatEther, parseEther, parseUnits, formatUnits } from 'viem'

import {
  CHAINVAULT_ADDRESS,
  CVT_TOKEN_ADDRESS,
  CHAINVAULT_ABI,
  CVT_FAUCET_ABI,
  ERC20_ABI,
} from './contracts'

const SEPOLIA_ID = 11155111
// Backend that serves the activity history. Set VITE_API_URL when deploying.
const API_URL = (
  import.meta.env.VITE_API_URL ?? 'http://localhost:4000'
).replace(/\/+$/, '')
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
const WITHDRAWAL_DELAY = 24 * 60 * 60

type Asset = 'ETH' | 'CVT'
type Mode = 'deposit' | 'withdraw'

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const amountFormat = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 5,
})

function formatAmount(value: string | number) {
  return amountFormat.format(Number(value))
}

const dateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function formatDate(seconds: number | bigint) {
  return dateFormat.format(new Date(Number(seconds) * 1000))
}

function formatRemaining(seconds: number) {
  if (seconds <= 0) return 'Ready'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  return `${m}m ${String(s).padStart(2, '0')}s`
}

function shortHex(value?: string, head = 6, tail = 4) {
  if (!value) return ''
  return `${value.slice(0, head)}…${value.slice(-tail)}`
}

function errorText(error: unknown) {
  const e = error as { shortMessage?: string; message?: string }
  return e?.shortMessage ?? e?.message ?? 'Transaction failed'
}

// ---------------------------------------------------------------------------
// Event helpers (unchanged logic)
// ---------------------------------------------------------------------------

function getWithdrawalStatus(
  tx: any,
  transactions: any[],
): 'Pending' | 'Executed' | 'Cancelled' {
  const matchingEvents = transactions
    .filter((event) => {
      const sameAsset =
        event.args?.asset?.toLowerCase() === tx.args?.asset?.toLowerCase()

      const sameOwner =
        event.args?.owner?.toLowerCase() === tx.args?.owner?.toLowerCase()

      const isLaterEvent = event.blockNumber > tx.blockNumber

      const isFinalEvent =
        event.eventName === 'WithdrawalExecuted' ||
        event.eventName === 'WithdrawalCancelled'

      return sameAsset && sameOwner && isLaterEvent && isFinalEvent
    })
    .sort((a, b) => a.blockNumber - b.blockNumber)

  const finalEvent = matchingEvents[0]

  if (finalEvent?.eventName === 'WithdrawalExecuted') {
    return 'Executed'
  }

  if (finalEvent?.eventName === 'WithdrawalCancelled') {
    return 'Cancelled'
  }

  return 'Pending'
}

function isTimelockEventName(eventName: string) {
  return [
    'WithdrawalRequested',
    'WithdrawalCancelled',
    'WithdrawalExecuted',
  ].includes(eventName)
}

// ---------------------------------------------------------------------------
// Icons (lucide paths, 16px, 1.5 stroke)
// ---------------------------------------------------------------------------

function Icon({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {children}
    </svg>
  )
}

const RefreshIcon = () => (
  <Icon>
    <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
    <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
    <path d="M16 16h5v5" />
  </Icon>
)

const ExternalIcon = () => (
  <Icon>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </Icon>
)

const LogOutIcon = () => (
  <Icon>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <path d="m16 17 5-5-5-5" />
    <path d="M21 12H9" />
  </Icon>
)

const InfoIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </Icon>
)

// ---------------------------------------------------------------------------
// Timelock dial: 24 notches, one per hour of the withdrawal delay
// ---------------------------------------------------------------------------

function Dial({
  progress,
  size = 168,
  children,
}: {
  progress: number
  size?: number
  children?: ReactNode
}) {
  const filled = progress * 24
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 200 200" className="h-full w-full" aria-hidden="true">
        <circle cx="100" cy="100" r="74" fill="none" stroke="rgb(237 237 237 / 0.06)" />
        {Array.from({ length: 24 }, (_, i) => {
          const lit = i < Math.floor(filled)
          const current = !lit && i < filled
          return (
            <line
              key={i}
              x1="100"
              y1="8"
              x2="100"
              y2={i % 6 === 0 ? 24 : 20}
              transform={`rotate(${i * 15} 100 100)`}
              strokeWidth="5"
              strokeLinecap="round"
              className="transition-[stroke] duration-300 ease-out"
              stroke={
                lit
                  ? 'var(--color-brass)'
                  : current
                    ? 'rgb(201 164 92 / 0.45)'
                    : 'rgb(237 237 237 / 0.10)'
              }
            />
          )
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {children}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

function Panel({
  title,
  meta,
  children,
  className = '',
}: {
  title?: ReactNode
  meta?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={`rounded-2xl border border-line bg-card ${className}`}
    >
      {title && (
        <header className="flex h-14 items-center justify-between gap-3 border-b border-line px-5">
          <h2 className="text-[15px] font-medium">{title}</h2>
          {meta}
        </header>
      )}
      {children}
    </section>
  )
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  size?: 'md' | 'sm'
}) {
  return (
    <div
      role="tablist"
      className={`grid rounded-[10px] bg-deep p-1 ${size === 'md' ? 'h-10' : 'h-8'}`}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={`rounded-md text-[13px] font-medium transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-brass ${
              active
                ? 'bg-raised text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                : 'text-ink-3 hover:text-ink-2'
            }`}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

function Button({
  variant = 'primary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost'
}) {
  const styles = {
    primary:
      'bg-ink text-deep hover:bg-white shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]',
    secondary:
      'bg-raised text-ink border border-line hover:border-line-strong shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]',
    ghost: 'text-ink-2 hover:text-ink hover:bg-raised',
  }[variant]
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-10 items-center justify-center gap-2 rounded-[10px] px-4 text-sm font-medium transition-[background-color,color,border-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass disabled:pointer-events-none disabled:opacity-40 ${styles} ${className}`}
    />
  )
}

function StatusLine({
  success,
  error,
  successText,
}: {
  success?: boolean
  error?: unknown
  successText: string
}) {
  if (error) {
    return (
      <p className="mt-3 line-clamp-3 break-words text-[13px] leading-5 text-neg">
        {errorText(error)}
      </p>
    )
  }
  if (success) {
    return <p className="mt-3 text-[13px] leading-5 text-pos">{successText}</p>
  }
  return null
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

function App() {
  const queryClient = useQueryClient()

  const refreshBalances = useCallback(() => {
    // Contract reads (vault balances, pending withdrawals) and the wallet's
    // own ETH balance, which wagmi caches under a separate key.
    void queryClient.invalidateQueries({ queryKey: ['readContract'] })
    void queryClient.invalidateQueries({ queryKey: ['balance'] })
  }, [queryClient])

  const { address, isConnected, chain } = useAccount()
  const [ethAmount, setEthAmount] = useState('')
  const [cvtDepositAmount, setCvtDepositAmount] = useState('')
  const [cvtWithdrawAmount, setCvtWithdrawAmount] = useState('')
  const [mode, setMode] = useState<Mode>('deposit')
  const [asset, setAsset] = useState<Asset>('ETH')
  const { connect, connectors, isPending, error } = useConnect()
  const { disconnect, isPending: isDisconnecting } = useDisconnect()
  const {
    data: transactions = [],
    isFetching: isFetchingTransactions,
    error: transactionQueryError,
    refetch: fetchTransactions,
  } = useQuery({
    queryKey: ['transactions'],
    queryFn: async () => {
      const response = await fetch(`${API_URL}/api/transactions`)

      if (!response.ok) {
        throw new Error(`API error: ${response.status}`)
      }

      const data = await response.json()

      return [...(data.transactions || [])].sort(
        (a, b) => Number(b.blockNumber) - Number(a.blockNumber),
      )
    },
  })

  const tokenAddresses = Array.from(
    new Set(
      transactions.flatMap((tx) => {
        const token =
          tx.args?.token ??
          (isTimelockEventName(tx.eventName) ? tx.args?.asset : undefined)

        return typeof token === 'string' &&
          token.toLowerCase() !== ZERO_ADDRESS
          ? [token as `0x${string}`]
          : []
      }),
    ),
  )

  const { data: tokenMetadata } = useReadContracts({
    contracts: tokenAddresses.flatMap((tokenAddress) => [
      {
        address: tokenAddress,
        abi: ERC20_ABI,
        functionName: 'symbol',
      },
      {
        address: tokenAddress,
        abi: ERC20_ABI,
        functionName: 'decimals',
      },
    ]),
    query: {
      enabled: tokenAddresses.length > 0,
    },
  })

  const {
    writeContract: writeWithdrawal,
    data: withdrawalHash,
    isPending: isWithdrawalPending,
    error: withdrawalError,
  } = useWriteContract()

  const { isLoading: isWithdrawalConfirming, isSuccess: withdrawalSuccess } =
    useWaitForTransactionReceipt({
      hash: withdrawalHash,
    })

  const {
    writeContract: approveToken,
    data: approvalHash,
    isPending: isApproving,
    error: approvalError,
  } = useWriteContract()

  const {
    writeContract: depositToken,
    data: tokenDepositHash,
    isPending: isTokenDepositing,
    error: tokenDepositError,
  } = useWriteContract()

  const {
    isLoading: isTokenDepositConfirming,
    isSuccess: tokenDepositSuccess,
  } = useWaitForTransactionReceipt({
    hash: tokenDepositHash,
  })

  const { isLoading: isApprovalConfirming, isSuccess: approvalSuccess } =
    useWaitForTransactionReceipt({
      hash: approvalHash,
    })
  const [withdrawAmount, setWithdrawAmount] = useState('')

  const [withdrawalType, setWithdrawalType] = useState<Asset | null>(null)

  const [currentTime, setCurrentTime] = useState(() =>
    Math.floor(Date.now() / 1000),
  )

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(Math.floor(Date.now() / 1000))
    }, 1000)

    return () => clearInterval(timer)
  }, [])

  // The contract checks block.timestamp, so never treat a withdrawal as
  // unlocked before the chain does. Use whichever clock is further ahead.
  const { data: latestBlock } = useBlock({ watch: true })
  const now = Math.max(currentTime, Number(latestBlock?.timestamp ?? 0n))

  const {
    writeContract,
    data: depositHash,
    isPending: isDepositing,
    error: depositError,
  } = useWriteContract()

  const { isLoading: isConfirming, isSuccess: depositSuccess } =
    useWaitForTransactionReceipt({
      hash: depositHash,
    })

  useEffect(() => {
    if (depositSuccess || withdrawalSuccess || tokenDepositSuccess) {
      refreshBalances()
      void fetchTransactions()
    }
  }, [
    depositSuccess,
    withdrawalSuccess,
    tokenDepositSuccess,
    refreshBalances,
    fetchTransactions,
  ])

  const wrongNetwork = chain?.id !== SEPOLIA_ID
  const {
    switchChain,
    isPending: isSwitching,
    error: switchError,
  } = useSwitchChain()

  function handleEthDeposit() {
    if (!ethAmount || Number(ethAmount) <= 0 || wrongNetwork) return

    writeContract({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: 'depositETH',
      value: parseEther(ethAmount),
    })
  }

  function handleCvtApproval() {
    if (!cvtDepositAmount || Number(cvtDepositAmount) <= 0 || wrongNetwork)
      return

    approveToken({
      address: CVT_TOKEN_ADDRESS,
      abi: ERC20_ABI,
      functionName: 'approve',
      args: [CHAINVAULT_ADDRESS, parseUnits(cvtDepositAmount, 18)],
    })
  }

  function handleCvtDeposit() {
    if (!cvtDepositAmount || Number(cvtDepositAmount) <= 0 || wrongNetwork)
      return

    depositToken({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: 'depositToken',
      args: [CVT_TOKEN_ADDRESS, parseUnits(cvtDepositAmount, 18)],
    })
  }

  const handleEthWithdraw = () => {
    if (!withdrawAmount || Number(withdrawAmount) <= 0) return
    if (wrongNetwork || !isOwner) return

    setWithdrawalType('ETH')

    writeWithdrawal({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: 'requestETHWithdrawal',
      args: [parseEther(withdrawAmount)],
    })
  }

  const handleCvtWithdraw = () => {
    if (!cvtWithdrawAmount || Number(cvtWithdrawAmount) <= 0) return
    if (wrongNetwork || !isOwner) return

    setWithdrawalType('CVT')

    writeWithdrawal({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: 'requestTokenWithdrawal',
      args: [CVT_TOKEN_ADDRESS, parseUnits(cvtWithdrawAmount, 18)],
    })
  }

  const handleExecuteWithdrawal = (which: Asset) => {
    if (wrongNetwork || !isOwner) return

    setWithdrawalType(which)

    if (which === 'ETH') {
      writeWithdrawal({
        address: CHAINVAULT_ADDRESS,
        abi: CHAINVAULT_ABI,
        functionName: 'executeETHWithdrawal',
      })
    } else {
      writeWithdrawal({
        address: CHAINVAULT_ADDRESS,
        abi: CHAINVAULT_ABI,
        functionName: 'executeTokenWithdrawal',
        args: [CVT_TOKEN_ADDRESS],
      })
    }
  }

  const handleCancelWithdrawal = (which: Asset) => {
    if (wrongNetwork || !(isOwner || isGuardian)) return

    setWithdrawalType(which)

    if (which === 'ETH') {
      writeWithdrawal({
        address: CHAINVAULT_ADDRESS,
        abi: CHAINVAULT_ABI,
        functionName: 'cancelETHWithdrawal',
      })
    } else {
      writeWithdrawal({
        address: CHAINVAULT_ADDRESS,
        abi: CHAINVAULT_ABI,
        functionName: 'cancelTokenWithdrawal',
        args: [CVT_TOKEN_ADDRESS],
      })
    }
  }

  const { data: walletEth } = useBalance({
    address,
    query: { enabled: !!address },
  })

  const { data: vaultOwner } = useReadContract({
    address: CHAINVAULT_ADDRESS,
    abi: CHAINVAULT_ABI,
    functionName: 'owner',
  })

  // Guardian and pause state. guardian() is undefined on vaults deployed
  // before the guardian role existed; the UI then simply hides guardian bits.
  const { data: vaultGuardian } = useReadContract({
    address: CHAINVAULT_ADDRESS,
    abi: CHAINVAULT_ABI,
    functionName: 'guardian',
  })

  const { data: isPaused } = useReadContract({
    address: CHAINVAULT_ADDRESS,
    abi: CHAINVAULT_ABI,
    functionName: 'paused',
  })

  const {
    writeContract: writeAdmin,
    data: adminHash,
    isPending: isAdminPending,
    error: adminError,
    variables: adminVariables,
  } = useWriteContract()

  const { isLoading: isAdminConfirming, isSuccess: adminSuccess } =
    useWaitForTransactionReceipt({ hash: adminHash })

  useEffect(() => {
    if (adminSuccess) {
      refreshBalances()
      void fetchTransactions()
    }
  }, [adminSuccess, refreshBalances, fetchTransactions])

  const handleSetPaused = (pause: boolean) => {
    if (wrongNetwork) return
    writeAdmin({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: pause ? 'pause' : 'unpause',
    })
  }

  const { data: vaultEth } = useReadContract({
    address: CHAINVAULT_ADDRESS,
    abi: CHAINVAULT_ABI,
    functionName: 'ethBalance',
  })

  const { data: walletCvt } = useReadContract({
    address: CVT_TOKEN_ADDRESS,
    abi: ERC20_ABI,
    functionName: 'balanceOf',
    args: [address!],
    query: { enabled: !!address },
  })

  // Faucet. If the CVT token has no faucet (an older deployment), this read
  // fails, nextClaimAt stays undefined and the faucet button is hidden.
  const { data: nextClaimAt } = useReadContract({
    address: CVT_TOKEN_ADDRESS,
    abi: CVT_FAUCET_ABI,
    functionName: 'nextClaimAt',
    args: [address!],
    query: { enabled: !!address, retry: false },
  })

  const {
    writeContract: writeFaucet,
    data: faucetHash,
    isPending: isFaucetPending,
    error: faucetError,
  } = useWriteContract()

  const { isLoading: isFaucetConfirming, isSuccess: faucetSuccess } =
    useWaitForTransactionReceipt({ hash: faucetHash })

  useEffect(() => {
    if (faucetSuccess) refreshBalances()
  }, [faucetSuccess, refreshBalances])

  const hasFaucet = nextClaimAt !== undefined
  const faucetWait = hasFaucet ? Math.max(0, Number(nextClaimAt) - now) : 0

  const handleFaucet = () => {
    if (wrongNetwork) return
    writeFaucet({
      address: CVT_TOKEN_ADDRESS,
      abi: CVT_FAUCET_ABI,
      functionName: 'faucet',
    })
  }

  const { data: vaultCvt } = useReadContract({
    address: CHAINVAULT_ADDRESS,
    abi: CHAINVAULT_ABI,
    functionName: 'tokenBalance',
    args: [CVT_TOKEN_ADDRESS],
  })

  const { data: tokenAllowed } = useReadContract({
    address: CHAINVAULT_ADDRESS,
    abi: CHAINVAULT_ABI,
    functionName: 'allowedTokens',
    args: [CVT_TOKEN_ADDRESS],
  })

  const { data: pendingEthWithdrawal } = useReadContract({
    address: CHAINVAULT_ADDRESS,
    abi: CHAINVAULT_ABI,
    functionName: 'pendingWithdrawals',
    args: [ZERO_ADDRESS],
  })

  const { data: pendingCvtWithdrawal } = useReadContract({
    address: CHAINVAULT_ADDRESS,
    abi: CHAINVAULT_ABI,
    functionName: 'pendingWithdrawals',
    args: [CVT_TOKEN_ADDRESS],
  })

  const isOwner =
    !!address &&
    !!vaultOwner &&
    address.toLowerCase() === vaultOwner.toLowerCase()

  const isGuardian =
    !!address &&
    !!vaultGuardian &&
    address.toLowerCase() === vaultGuardian.toLowerCase()

  const roleLabel = isOwner ? 'Owner' : isGuardian ? 'Guardian' : 'Visitor'

  // -------------------------------------------------------------------------
  // Connect screen
  // -------------------------------------------------------------------------

  if (!isConnected) {
    return (
      <main className="flex min-h-screen flex-col bg-page text-ink">
        <header className="flex h-16 items-center px-6 md:px-8">
          <Wordmark />
        </header>

        <div className="mx-auto grid w-full max-w-5xl flex-1 items-center gap-12 px-6 pb-16 md:grid-cols-[1fr_auto] md:gap-16 md:px-8">
          <div className="rise max-w-md">
            <h1 className="text-4xl leading-[1.1] font-medium tracking-[-0.02em] md:text-5xl">
              A timelocked vault on Sepolia
            </h1>
            <p className="mt-4 text-lg leading-7 text-ink-2">
              Anyone can deposit ETH and CVT. Only the owner can withdraw, and
              every withdrawal waits 24 hours before it can be executed
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Button
                onClick={() => connect({ connector: connectors[0] })}
                disabled={isPending || !connectors[0]}
                className="h-12 px-5"
              >
                {isPending ? 'Connecting…' : 'Connect MetaMask'}
              </Button>
              <span className="text-[13px] text-ink-3">
                Testnet assets only
              </span>
            </div>

            {error && (
              <p className="mt-4 text-[13px] leading-5 text-neg">
                {errorText(error)}
              </p>
            )}
          </div>

          <div className="rise hidden justify-self-center md:block" style={{ animationDelay: '60ms' }}>
            <Dial progress={17 / 24} size={280}>
              <span className="font-mono text-[13px] text-ink-3">unlocks in</span>
              <span className="mt-1 font-mono text-3xl font-medium tabular-nums">
                7h 00m
              </span>
            </Dial>
          </div>
        </div>
      </main>
    )
  }

  // -------------------------------------------------------------------------
  // Derived view data
  // -------------------------------------------------------------------------

  const pending = [
    {
      asset: 'ETH' as Asset,
      data: pendingEthWithdrawal,
      amount:
        pendingEthWithdrawal && pendingEthWithdrawal[0] > 0n
          ? formatEther(pendingEthWithdrawal[0])
          : null,
    },
    {
      asset: 'CVT' as Asset,
      data: pendingCvtWithdrawal,
      amount:
        pendingCvtWithdrawal && pendingCvtWithdrawal[0] > 0n
          ? formatUnits(pendingCvtWithdrawal[0], 18)
          : null,
    },
  ].filter((p) => p.amount !== null && p.data)

  const ledger = transactions
    .filter((tx) => {
      const isWithdrawalEvent =
        tx.eventName === 'TokenWithdrawn' || tx.eventName === 'ETHWithdrawn'

      if (!isWithdrawalEvent) return true

      return !transactions.some((event) => {
        if (event.eventName !== 'WithdrawalExecuted') return false

        if (
          event.transactionHash?.toLowerCase() !==
          tx.transactionHash?.toLowerCase()
        ) {
          return false
        }

        const eventAsset = event.args?.asset?.toLowerCase()

        if (tx.eventName === 'ETHWithdrawn') {
          return eventAsset === ZERO_ADDRESS
        }

        return eventAsset === tx.args?.token?.toLowerCase()
      })
    })
    .map((tx) => describeEvent(tx))

  function describeEvent(tx: any) {
    const isWithdrawalRequested = tx.eventName === 'WithdrawalRequested'
    const isWithdrawalCancelled = tx.eventName === 'WithdrawalCancelled'
    const isWithdrawalExecuted = tx.eventName === 'WithdrawalExecuted'
    const isTimelockEvent =
      isWithdrawalRequested || isWithdrawalCancelled || isWithdrawalExecuted

    const isETH =
      tx.eventName === 'ETHDeposited' ||
      tx.eventName === 'ETHWithdrawn' ||
      (isTimelockEvent && tx.args.asset?.toLowerCase() === ZERO_ADDRESS)

    const isDeposit =
      tx.eventName === 'ETHDeposited' || tx.eventName === 'TokenDeposited'
    const isAllowlistUpdate = tx.eventName === 'TokenAllowlistUpdated'
    const isVaultStatusEvent =
      tx.eventName === 'Paused' || tx.eventName === 'Unpaused'

    const tokenAddress =
      tx.args.token ?? (isTimelockEvent ? tx.args.asset : undefined)
    const tokenIndex = tokenAddress
      ? tokenAddresses.findIndex(
          (token) => token.toLowerCase() === tokenAddress.toLowerCase(),
        )
      : -1
    const tokenSymbol =
      tokenIndex >= 0
        ? (tokenMetadata?.[tokenIndex * 2]?.result as string | undefined)
        : undefined
    const tokenDecimals =
      tokenIndex >= 0
        ? (tokenMetadata?.[tokenIndex * 2 + 1]?.result as number | undefined)
        : undefined

    const assetName = isETH
      ? 'ETH'
      : (tokenSymbol ?? (tokenAddress ? shortHex(tokenAddress) : 'Token'))

    const amount =
      isAllowlistUpdate || isWithdrawalCancelled || isVaultStatusEvent
        ? null
        : isETH
          ? formatEther(BigInt(tx.args.amount))
          : formatUnits(BigInt(tx.args.amount), tokenDecimals ?? 18)

    const status = isWithdrawalRequested
      ? getWithdrawalStatus(tx, transactions)
      : null

    const title =
      tx.eventName === 'Paused'
        ? 'Vault paused'
        : tx.eventName === 'Unpaused'
          ? 'Vault unpaused'
          : isDeposit
            ? 'Deposit'
            : tx.eventName === 'ETHWithdrawn' || tx.eventName === 'TokenWithdrawn'
              ? 'Withdrawal'
              : isWithdrawalRequested
                ? 'Withdrawal requested'
                : isWithdrawalCancelled
                  ? 'Withdrawal cancelled'
                  : isWithdrawalExecuted
                    ? 'Withdrawal executed'
                    : tx.args.allowed
                      ? `${assetName} allowlisted`
                      : `${assetName} removed from allowlist`

    let figure: ReactNode
    if (amount === null) {
      figure = <span className="text-ink-3">—</span>
    } else if (isWithdrawalRequested) {
      figure = (
        <span className="text-ink-2">
          {formatAmount(amount)} {assetName}
        </span>
      )
    } else if (isDeposit) {
      figure = (
        <span className="text-pos">
          +{formatAmount(amount)} {assetName}
        </span>
      )
    } else {
      figure = (
        <span className="text-ink">
          −{formatAmount(amount)} {assetName}
        </span>
      )
    }

    return {
      key: `${tx.transactionHash}-${tx.logIndex ?? tx.eventName}`,
      title,
      assetLabel:
        isVaultStatusEvent || isAllowlistUpdate ? null : assetName,
      status,
      figure,
      timestamp: tx.timestamp as number,
      block: tx.blockNumber?.toString() as string,
      wallet: (tx.args.account || tx.args.owner) as string | undefined,
      hash: tx.transactionHash as string,
    }
  }

  const assetPending = pending.find((p) => p.asset === asset)

  // -------------------------------------------------------------------------
  // Dashboard
  // -------------------------------------------------------------------------

  return (
    <main className="min-h-screen bg-page text-ink">
      <header className="sticky top-0 z-10 border-b border-line bg-page/90 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-4 px-4 md:px-8">
          <Wordmark />

          <div className="flex items-center gap-3 text-[13px]">
            <span className="hidden items-center gap-2 text-ink-2 sm:flex">
              <span
                className={`size-1.5 rounded-full ${wrongNetwork ? 'bg-neg' : 'bg-pos'}`}
              />
              {wrongNetwork ? 'Wrong network' : 'Sepolia'}
            </span>
            <span className="hidden h-4 w-px bg-line-strong sm:block" />
            <span className="text-ink-2">{roleLabel}</span>
            <span
              className="rounded-lg border border-line bg-card px-3 py-1.5 font-mono text-ink"
              title={address}
            >
              {shortHex(address)}
            </span>
            <Button
              variant="ghost"
              className="-mr-2 h-8 px-2 text-[13px]"
              onClick={() => disconnect()}
              disabled={isDisconnecting}
              aria-label="Disconnect wallet"
              title="Disconnect wallet"
            >
              <span className="text-ink-3">
                <LogOutIcon />
              </span>
              <span className="hidden md:inline">Disconnect</span>
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1280px] px-4 py-8 md:px-8">
        {wrongNetwork && (
          <div className="mb-6 rounded-xl border border-neg/30 bg-neg/10 px-4 py-3 text-sm text-ink">
            <div className="flex flex-wrap items-center gap-3">
              <span className="size-1.5 rounded-full bg-neg" />
              <span className="flex-1">
                Your wallet is on another network. ChainVault runs on Sepolia
              </span>
              <Button
                variant="secondary"
                className="h-8 px-3 text-[13px]"
                onClick={() => switchChain({ chainId: SEPOLIA_ID })}
                disabled={isSwitching}
              >
                {isSwitching ? 'Check your wallet…' : 'Switch to Sepolia'}
              </Button>
            </div>
            {switchError && (
              <p className="mt-2 text-[13px] leading-5 text-neg">
                {errorText(switchError)}
              </p>
            )}
          </div>
        )}

        {isPaused && (
          <div className="mb-6 flex items-center gap-3 rounded-xl border border-line-strong bg-raised px-4 py-3 text-sm text-ink">
            <span className="size-1.5 rounded-full bg-neg" />
            The vault is paused. Deposits and withdrawal execution are stopped
            until the owner unpauses it
          </div>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          {/* ---------------- Left column ---------------- */}
          <div className="rise flex min-w-0 flex-col gap-6">
            {/* Holdings */}
            <Panel>
              <div className="grid divide-line sm:grid-cols-2 sm:divide-x max-sm:divide-y">
                <Holding
                  label="Vault ETH"
                  value={vaultEth !== undefined ? formatEther(vaultEth) : undefined}
                  unit="ETH"
                  wallet={walletEth ? formatEther(walletEth.value) : undefined}
                />
                <Holding
                  label="Vault CVT"
                  value={vaultCvt !== undefined ? formatUnits(vaultCvt, 18) : undefined}
                  unit="CVT"
                  wallet={walletCvt !== undefined ? formatUnits(walletCvt, 18) : undefined}
                  action={
                    hasFaucet && (
                      <div className="mt-4">
                        <Button
                          variant="secondary"
                          className="h-8 px-3 text-[13px]"
                          onClick={handleFaucet}
                          disabled={
                            faucetWait > 0 ||
                            isFaucetPending ||
                            isFaucetConfirming ||
                            wrongNetwork
                          }
                        >
                          {isFaucetPending
                            ? 'Confirm in wallet…'
                            : isFaucetConfirming
                              ? 'Minting…'
                              : faucetWait > 0
                                ? `Next claim in ${formatRemaining(faucetWait)}`
                                : 'Get 100 test CVT'}
                        </Button>
                        {faucetError ? (
                          <p className="mt-2 line-clamp-2 text-[13px] leading-5 text-neg">
                            {errorText(faucetError)}
                          </p>
                        ) : faucetSuccess ? (
                          <p className="mt-2 text-[13px] leading-5 text-pos">
                            100 CVT added to your wallet
                          </p>
                        ) : null}
                      </div>
                    )
                  }
                />
              </div>
            </Panel>

            {/* Timelock */}
            <Panel
              title="Timelock"
              meta={
                <span className="text-[13px] text-ink-3">24 hour delay</span>
              }
            >
              {pending.length === 0 ? (
                <div className="flex flex-col items-center gap-6 px-5 py-8 sm:flex-row sm:gap-8">
                  <Dial progress={0} size={136}>
                    <span className="font-mono text-xl font-medium text-ink-3 tabular-nums">
                      24h
                    </span>
                  </Dial>
                  <div className="text-center sm:text-left">
                    <p className="text-[15px] font-medium">
                      No withdrawals waiting
                    </p>
                    <p className="mt-1 max-w-sm text-sm leading-5 text-ink-2">
                      A withdrawal request locks for 24 hours. The owner can
                      execute it once the dial is full, or cancel it at any time
                    </p>
                  </div>
                </div>
              ) : (
                <ul className="divide-y divide-line">
                  {pending.map(({ asset: which, data, amount }) => {
                    const executableAt = Number(data![1])
                    const remaining = executableAt - now
                    const progress = Math.min(
                      1,
                      Math.max(
                        0,
                        (now - (executableAt - WITHDRAWAL_DELAY)) /
                          WITHDRAWAL_DELAY,
                      ),
                    )
                    const ready = remaining <= 0
                    const busy =
                      withdrawalType === which &&
                      (isWithdrawalPending || isWithdrawalConfirming)
                    return (
                      <li
                        key={which}
                        className="flex flex-col items-center gap-6 px-5 py-6 sm:flex-row sm:gap-8"
                      >
                        <Dial progress={progress} size={160}>
                          <span className="font-mono text-[12px] text-ink-3">
                            {ready ? 'unlocked' : 'unlocks in'}
                          </span>
                          <span
                            className={`mt-1 font-mono text-2xl font-medium tabular-nums ${ready ? 'text-brass' : ''}`}
                          >
                            {formatRemaining(remaining)}
                          </span>
                        </Dial>

                        <div className="w-full min-w-0 flex-1">
                          <p className="text-[13px] text-ink-3">
                            {which} withdrawal
                          </p>
                          <p className="mt-1 text-[28px] leading-8 font-medium tabular-nums">
                            {formatAmount(amount!)}{' '}
                            <span className="text-ink-3">{which}</span>
                          </p>
                          <p className="mt-2 font-mono text-[13px] text-ink-2 tabular-nums">
                            Executable {formatDate(executableAt)}
                          </p>

                          <div className="mt-5 flex flex-wrap gap-2">
                            <Button
                              onClick={() => handleExecuteWithdrawal(which)}
                              disabled={
                                !isOwner ||
                                busy ||
                                wrongNetwork ||
                                !ready ||
                                !!isPaused
                              }
                            >
                              {busy && isWithdrawalPending
                                ? 'Confirm in wallet…'
                                : busy && isWithdrawalConfirming
                                  ? 'Confirming…'
                                  : 'Execute'}
                            </Button>
                            <Button
                              variant="secondary"
                              onClick={() => handleCancelWithdrawal(which)}
                              disabled={
                                !(isOwner || isGuardian) || busy || wrongNetwork
                              }
                            >
                              Cancel
                            </Button>
                          </div>
                          {withdrawalType === which && withdrawalError && (
                            <StatusLine
                              error={withdrawalError}
                              successText=""
                            />
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Panel>

            {/* Ledger */}
            <Panel
              title={
                <>
                  Activity
                  {ledger.length > 0 && (
                    <span className="ml-2 font-mono text-[12px] font-normal text-ink-3 tabular-nums">
                      {ledger.length}
                    </span>
                  )}
                </>
              }
              meta={
                <Button
                  variant="ghost"
                  className="-mr-2 h-8 px-2 text-[13px]"
                  onClick={() => void fetchTransactions()}
                  disabled={isFetchingTransactions}
                  aria-label="Refresh activity"
                >
                  <span className={isFetchingTransactions ? 'animate-spin' : ''}>
                    <RefreshIcon />
                  </span>
                  {isFetchingTransactions ? 'Refreshing' : 'Refresh'}
                </Button>
              }
            >
              {transactionQueryError ? (
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-6">
                  <p className="text-sm text-ink-2">
                    Unable to load activity. The history service may be
                    offline
                  </p>
                  <Button
                    variant="secondary"
                    onClick={() => void fetchTransactions()}
                  >
                    Retry
                  </Button>
                </div>
              ) : ledger.length === 0 ? (
                <p className="px-5 py-6 text-sm text-ink-3">
                  {isFetchingTransactions ? 'Loading activity' : 'No activity yet'}
                </p>
              ) : (
                <div
                  className="ledger-scroll max-h-[424px] overflow-y-auto overscroll-contain rounded-b-2xl"
                  tabIndex={0}
                  aria-label="Activity, scrollable"
                >
                  <div className="sticky top-0 z-[1] hidden grid-cols-[96px_minmax(0,1fr)_minmax(0,auto)_96px_120px] gap-4 border-b border-line bg-card px-5 py-2 text-[12px] text-ink-3 md:grid">
                    <span>Date</span>
                    <span>Event</span>
                    <span className="text-right">Amount</span>
                    <span className="text-right">Block</span>
                    <span className="text-right">Transaction</span>
                  </div>
                  <ul className="divide-y divide-line">
                    {ledger.map((row) => (
                      <li
                        key={row.key}
                        className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 px-5 py-3 transition-colors duration-150 ease-out hover:bg-raised/40 md:grid-cols-[96px_minmax(0,1fr)_minmax(0,auto)_96px_120px] md:items-center md:py-0 md:h-12"
                      >
                        <span className="order-3 font-mono text-[12px] text-ink-3 tabular-nums md:order-none">
                          {formatDate(row.timestamp)}
                        </span>
                        <span className="order-1 flex min-w-0 items-center gap-2 text-sm md:order-none">
                          <span className="truncate">{row.title}</span>
                          {row.assetLabel && (
                            <span className="shrink-0 font-mono text-[12px] text-ink-3">
                              {row.assetLabel}
                            </span>
                          )}
                          {row.status && (
                            <span
                              className={`shrink-0 text-[12px] ${
                                row.status === 'Pending'
                                  ? 'text-brass'
                                  : 'text-ink-3'
                              }`}
                            >
                              · {row.status.toLowerCase()}
                            </span>
                          )}
                        </span>
                        <span className="order-2 text-right font-mono text-[13px] whitespace-nowrap tabular-nums md:order-none">
                          {row.figure}
                        </span>
                        <span className="hidden text-right font-mono text-[12px] text-ink-3 tabular-nums md:block">
                          {row.block}
                        </span>
                        <a
                          href={`https://sepolia.etherscan.io/tx/${row.hash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={row.wallet ? `From ${row.wallet}` : undefined}
                          className="order-4 inline-flex items-center justify-end gap-1.5 font-mono text-[12px] text-ink-2 transition-colors duration-150 ease-out hover:text-ink md:order-none"
                        >
                          {shortHex(row.hash, 6, 4)}
                          <span className="text-ink-3">
                            <ExternalIcon />
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Panel>
          </div>

          {/* ---------------- Right column ---------------- */}
          <div
            className="rise flex flex-col gap-6 lg:sticky lg:top-24"
            style={{ animationDelay: '60ms' }}
          >
            <Panel>
              <div className="flex flex-col gap-3 p-5">
                <Segmented<Mode>
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: 'deposit', label: 'Deposit' },
                    { value: 'withdraw', label: 'Withdraw' },
                  ]}
                />
                <Segmented<Asset>
                  size="sm"
                  value={asset}
                  onChange={setAsset}
                  options={[
                    { value: 'ETH', label: 'ETH' },
                    { value: 'CVT', label: 'CVT' },
                  ]}
                />
              </div>

              <div className="border-t border-line p-5">
                <AmountField
                  asset={asset}
                  value={
                    mode === 'deposit'
                      ? asset === 'ETH'
                        ? ethAmount
                        : cvtDepositAmount
                      : asset === 'ETH'
                        ? withdrawAmount
                        : cvtWithdrawAmount
                  }
                  onChange={
                    mode === 'deposit'
                      ? asset === 'ETH'
                        ? setEthAmount
                        : setCvtDepositAmount
                      : asset === 'ETH'
                        ? setWithdrawAmount
                        : setCvtWithdrawAmount
                  }
                  disabled={mode === 'withdraw' && !isOwner}
                  hint={
                    mode === 'deposit'
                      ? `In wallet ${
                          asset === 'ETH'
                            ? walletEth
                              ? formatAmount(formatEther(walletEth.value))
                              : '…'
                            : walletCvt !== undefined
                              ? formatAmount(formatUnits(walletCvt, 18))
                              : '…'
                        }`
                      : `In vault ${
                          asset === 'ETH'
                            ? vaultEth !== undefined
                              ? formatAmount(formatEther(vaultEth))
                              : '…'
                            : vaultCvt !== undefined
                              ? formatAmount(formatUnits(vaultCvt, 18))
                              : '…'
                        }`
                  }
                />

                {mode === 'deposit' && asset === 'ETH' && (
                  <>
                    <Button
                      className="mt-4 w-full"
                      onClick={handleEthDeposit}
                      disabled={
                        isDepositing || isConfirming || wrongNetwork || !!isPaused
                      }
                    >
                      {isDepositing
                        ? 'Confirm in wallet…'
                        : isConfirming
                          ? 'Confirming…'
                          : 'Deposit ETH'}
                    </Button>
                    <StatusLine
                      success={depositSuccess}
                      error={depositError}
                      successText="Deposit confirmed"
                    />
                  </>
                )}

                {mode === 'deposit' && asset === 'CVT' && (
                  <>
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <Button
                        variant="secondary"
                        onClick={handleCvtApproval}
                        disabled={
                          isApproving || isApprovalConfirming || wrongNetwork
                        }
                      >
                        <span className="font-mono text-ink-3">1</span>
                        {isApproving
                          ? 'Confirm…'
                          : isApprovalConfirming
                            ? 'Confirming…'
                            : approvalSuccess
                              ? 'Approved'
                              : 'Approve'}
                      </Button>
                      <Button
                        onClick={handleCvtDeposit}
                        disabled={
                          isTokenDepositing ||
                          isTokenDepositConfirming ||
                          wrongNetwork ||
                          !!isPaused
                        }
                      >
                        <span className="font-mono opacity-50">2</span>
                        {isTokenDepositing
                          ? 'Confirm…'
                          : isTokenDepositConfirming
                            ? 'Confirming…'
                            : 'Deposit'}
                      </Button>
                    </div>
                    <p className="mt-3 text-[13px] leading-5 text-ink-3">
                      {walletCvt === 0n && hasFaucet
                        ? 'You have no CVT yet. Get 100 free test CVT from the button under Vault CVT'
                        : 'Approve the amount for the vault, then deposit it'}
                    </p>
                    <StatusLine
                      success={approvalSuccess && !tokenDepositSuccess}
                      error={approvalError}
                      successText="Approval confirmed. You can deposit now"
                    />
                    <StatusLine
                      success={tokenDepositSuccess}
                      error={tokenDepositError}
                      successText="Deposit confirmed"
                    />
                  </>
                )}

                {mode === 'deposit' && isPaused && (
                  <p className="mt-3 text-[13px] leading-5 text-ink-3">
                    Deposits are stopped while the vault is paused
                  </p>
                )}

                {mode === 'withdraw' && (
                  <>
                    <Button
                      className="mt-4 w-full"
                      onClick={asset === 'ETH' ? handleEthWithdraw : handleCvtWithdraw}
                      disabled={
                        !isOwner ||
                        !!assetPending ||
                        isWithdrawalPending ||
                        isWithdrawalConfirming ||
                        wrongNetwork
                      }
                    >
                      {withdrawalType === asset && isWithdrawalPending
                        ? 'Confirm in wallet…'
                        : withdrawalType === asset && isWithdrawalConfirming
                          ? 'Confirming…'
                          : 'Request withdrawal'}
                    </Button>
                    <p className="mt-3 text-[13px] leading-5 text-ink-3">
                      {!isOwner
                        ? `Only the vault owner can withdraw ${asset}`
                        : assetPending
                          ? `A ${asset} withdrawal is already waiting in the timelock`
                          : 'The request unlocks after 24 hours. Execute it from the timelock'}
                    </p>
                    {withdrawalType === asset && (
                      <StatusLine
                        success={withdrawalSuccess}
                        error={withdrawalError}
                        successText="Transaction confirmed"
                      />
                    )}
                  </>
                )}
              </div>
            </Panel>

            <Panel title="Vault">
              <dl className="divide-y divide-line text-sm">
                <InfoRow label="Network" value="Sepolia" />
                <InfoRow label="Token" value="ChainVault Test Token (CVT)" />
                <InfoRow
                  label="CVT allowlisted"
                  value={
                    tokenAllowed === undefined ? '…' : tokenAllowed ? 'Yes' : 'No'
                  }
                />
                <InfoRow
                  label="Status"
                  value={
                    isPaused === undefined ? (
                      '…'
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        <span
                          className={`size-1.5 rounded-full ${isPaused ? 'bg-neg' : 'bg-pos'}`}
                        />
                        {isPaused ? 'Paused' : 'Active'}
                      </span>
                    )
                  }
                />
                <InfoRow label="Your role" value={roleLabel} />
                {vaultGuardian && (
                  <InfoRow
                    label="Guardian"
                    value={
                      <span className="font-mono text-[13px]" title={vaultGuardian}>
                        {shortHex(vaultGuardian)}
                      </span>
                    }
                  />
                )}
                <InfoRow
                  label="Contract"
                  value={
                    <a
                      href={`https://sepolia.etherscan.io/address/${CHAINVAULT_ADDRESS}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={CHAINVAULT_ADDRESS}
                      className="inline-flex items-center gap-1.5 font-mono text-[13px] text-ink transition-colors duration-150 ease-out hover:text-brass"
                    >
                      {shortHex(CHAINVAULT_ADDRESS)}
                      <span className="text-ink-3">
                        <ExternalIcon />
                      </span>
                    </a>
                  }
                />
              </dl>
              {(isOwner || isGuardian) && isPaused !== undefined && (
                <div className="border-t border-line px-5 py-4">
                  {isPaused && !isOwner ? (
                    <p className="text-[13px] leading-5 text-ink-3">
                      Only the owner can unpause the vault
                    </p>
                  ) : (
                    <Button
                      variant="secondary"
                      className="w-full"
                      onClick={() => handleSetPaused(!isPaused)}
                      disabled={isAdminPending || isAdminConfirming || wrongNetwork}
                    >
                      {isAdminPending
                        ? 'Confirm in wallet…'
                        : isAdminConfirming
                          ? 'Confirming…'
                          : isPaused
                            ? 'Unpause vault'
                            : 'Pause vault'}
                    </Button>
                  )}
                  {!isPaused && (
                    <p className="mt-2 text-[13px] leading-5 text-ink-3">
                      Pausing stops deposits and withdrawal execution
                    </p>
                  )}
                  <StatusLine
                    success={adminSuccess}
                    error={adminError}
                    successText={
                      adminVariables?.functionName === 'pause'
                        ? 'Vault paused'
                        : 'Vault unpaused'
                    }
                  />
                </div>
              )}
              <div className="flex gap-3 border-t border-line px-5 py-4 text-[13px] leading-5 text-ink-2">
                <span className="mt-0.5 text-ink-3">
                  <InfoIcon />
                </span>
                <p>
                  Deposits are controlled by the vault owner. Depositors cannot
                  withdraw or recover their deposits. Use testnet assets only
                </p>
              </div>
            </Panel>
          </div>
        </div>
      </div>
    </main>
  )
}

// ---------------------------------------------------------------------------
// Pieces used by App
// ---------------------------------------------------------------------------

function Wordmark() {
  return (
    <span className="flex items-center gap-2.5 text-[17px] font-medium">
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="8.25" fill="none" stroke="var(--color-ink)" strokeWidth="1.5" />
        <line x1="10" y1="10" x2="10" y2="4.5" stroke="var(--color-brass)" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      ChainVault
    </span>
  )
}

function Holding({
  label,
  value,
  unit,
  wallet,
  action,
}: {
  label: string
  value?: string
  unit: string
  wallet?: string
  action?: ReactNode
}) {
  return (
    <div className="p-5 md:p-6">
      <p className="text-[13px] text-ink-3">{label}</p>
      <p className="mt-3 text-[32px] leading-none font-medium tracking-[-0.01em] tabular-nums">
        {value !== undefined ? formatAmount(value) : '…'}{' '}
        <span className="text-xl text-ink-3">{unit}</span>
      </p>
      <p className="mt-3 font-mono text-[12px] text-ink-3 tabular-nums">
        Wallet {wallet !== undefined ? formatAmount(wallet) : '…'} {unit}
      </p>
      {action}
    </div>
  )
}

function AmountField({
  asset,
  value,
  onChange,
  disabled,
  hint,
}: {
  asset: Asset
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  hint: string
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between text-[13px]">
        <span className="text-ink-2">Amount</span>
        <span className="font-mono text-[12px] text-ink-3 tabular-nums">
          {hint} {asset}
        </span>
      </span>
      <span
        className={`mt-2 flex h-12 items-center rounded-[10px] border border-line bg-deep px-3 transition-colors duration-150 ease-out focus-within:border-brass/60 ${disabled ? 'opacity-40' : ''}`}
      >
        <input
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          placeholder="0.0"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className="w-full min-w-0 bg-transparent font-mono text-lg text-ink tabular-nums outline-none placeholder:text-ink-3/60"
        />
        <span className="font-mono text-[13px] text-ink-3">{asset}</span>
      </span>
    </label>
  )
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex h-11 items-center justify-between gap-4 px-5">
      <dt className="text-ink-3">{label}</dt>
      <dd className="truncate text-right text-ink">{value}</dd>
    </div>
  )
}

export default App
