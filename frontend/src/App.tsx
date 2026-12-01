import { useState, useEffect, useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import {
  useAccount,
  useBalance,
  useReadContract,
  useReadContracts,
  useConnect,
  useWriteContract,
  useWaitForTransactionReceipt,
} from 'wagmi'

import { formatEther, parseEther, parseUnits, formatUnits } from 'viem'

import {
  CHAINVAULT_ADDRESS,
  CVT_TOKEN_ADDRESS,
  CHAINVAULT_ABI,
  ERC20_ABI,
} from './contracts'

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

function App() {
  const queryClient = useQueryClient()

  const refreshBalances = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: ['readContract'],
    })
  }, [queryClient])

  const { address, isConnected, chain } = useAccount()
  const [ethAmount, setEthAmount] = useState('')
  const [cvtApprovalAmount, setCvtApprovalAmount] = useState('')
  const [cvtDepositAmount, setCvtDepositAmount] = useState('')
  const [cvtWithdrawAmount, setCvtWithdrawAmount] = useState('')
  const { connect, connectors, isPending, error } = useConnect()
  const {
    data: transactions = [],
    isFetching: isFetchingTransactions,
    error: transactionQueryError,
    refetch: fetchTransactions,
  } = useQuery({
    queryKey: ['transactions'],
    queryFn: async () => {
      const response = await fetch('http://localhost:4000/api/transactions')

      if (!response.ok) {
        throw new Error(`API error: ${response.status}`)
      }

      const data = await response.json()

      return [...(data.transactions || [])].sort(
        (a, b) => Number(b.blockNumber) - Number(a.blockNumber),
      )
    },
  })

  const transactionError = transactionQueryError
    ? 'Unable to load transactions. Please check your backend server.'
    : ''

  const tokenAddresses = Array.from(
    new Set(
      transactions.flatMap((tx) => {
        const token =
          tx.args?.token ??
          (isTimelockEventName(tx.eventName) ? tx.args?.asset : undefined)

        return typeof token === 'string' &&
          token.toLowerCase() !== '0x0000000000000000000000000000000000000000'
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

  const [withdrawalType, setWithdrawalType] = useState<'ETH' | 'CVT' | null>(
    null,
  )

  const [currentTime, setCurrentTime] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(Math.floor(Date.now() / 1000))
    }, 1000)

    return () => clearInterval(timer)
  }, [])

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
    }
  }, [depositSuccess, withdrawalSuccess, tokenDepositSuccess, refreshBalances])

  function handleEthDeposit() {
    if (!ethAmount || Number(ethAmount) <= 0) {
      return
    }

    if (chain?.id !== 11155111) {
      alert('Please switch to Sepolia network')
      return
    }

    writeContract({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: 'depositETH',
      value: parseEther(ethAmount),
    })
  }

  function handleCvtApproval() {
    if (!cvtApprovalAmount || Number(cvtApprovalAmount) <= 0) {
      return
    }

    if (chain?.id !== 11155111) {
      alert('Please switch to Sepolia network')
      return
    }

    approveToken({
      address: CVT_TOKEN_ADDRESS,
      abi: ERC20_ABI,
      functionName: 'approve',
      args: [CHAINVAULT_ADDRESS, parseUnits(cvtDepositAmount, 18)],
    })
  }

  function handleCvtDeposit() {
    if (!cvtDepositAmount || Number(cvtDepositAmount) <= 0) {
      return
    }

    if (chain?.id !== 11155111) {
      alert('Please switch to Sepolia network')
      return
    }

    depositToken({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: 'depositToken',
      args: [CVT_TOKEN_ADDRESS, parseUnits(cvtDepositAmount, 18)],
    })
  }

  const handleEthWithdraw = () => {
    if (!withdrawAmount || Number(withdrawAmount) <= 0) return
    if (chain?.id !== 11155111 || !isOwner) return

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
    if (chain?.id !== 11155111 || !isOwner) return

    setWithdrawalType('CVT')

    writeWithdrawal({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: 'requestTokenWithdrawal',
      args: [CVT_TOKEN_ADDRESS, parseUnits(cvtWithdrawAmount, 18)],
    })
  }

  const handleExecuteEthWithdrawal = () => {
    if (chain?.id !== 11155111 || !isOwner) return

    setWithdrawalType('ETH')

    writeWithdrawal({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: 'executeETHWithdrawal',
    })
  }

  const handleCancelEthWithdrawal = () => {
    if (chain?.id !== 11155111 || !isOwner) return

    setWithdrawalType('ETH')

    writeWithdrawal({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: 'cancelETHWithdrawal',
    })
  }

  const handleExecuteCvtWithdrawal = () => {
    if (chain?.id !== 11155111 || !isOwner) return

    setWithdrawalType('CVT')

    writeWithdrawal({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: 'executeTokenWithdrawal',
      args: [CVT_TOKEN_ADDRESS],
    })
  }

  const handleCancelCvtWithdrawal = () => {
    if (chain?.id !== 11155111 || !isOwner) return

    setWithdrawalType('CVT')

    writeWithdrawal({
      address: CHAINVAULT_ADDRESS,
      abi: CHAINVAULT_ABI,
      functionName: 'cancelTokenWithdrawal',
      args: [CVT_TOKEN_ADDRESS],
    })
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
    args: ['0x0000000000000000000000000000000000000000'],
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

  if (!isConnected) {
    return (
      <main className="min-h-screen bg-slate-950 text-white flex items-center justify-center">
        <div className="rounded-2xl bg-slate-900 p-8 text-center">
          <h1 className="text-3xl font-bold">ChainVault</h1>

          <p className="mt-3 text-slate-400">
            Connect your wallet to view your vault.
          </p>

          <button
            onClick={() => connect({ connector: connectors[0] })}
            disabled={isPending || !connectors[0]}
            className="mt-6 rounded-lg bg-blue-600 px-6 py-3 font-semibold hover:bg-blue-500 disabled:opacity-50"
          >
            {isPending ? 'Connecting...' : 'Connect MetaMask'}
          </button>

          {error && (
            <p className="mt-4 text-sm text-red-400">{error.message}</p>
          )}
        </div>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-slate-950 p-6 text-white">
      <div className="mx-auto max-w-5xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold">ChainVault</h1>
            <p className="mt-1 text-slate-400">
              Personal crypto vault · Sepolia
            </p>
          </div>

          <div className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm">
            {address?.slice(0, 6)}...{address?.slice(-4)}
          </div>
        </header>

        {chain?.id !== 11155111 && (
          <div className="mt-6 rounded-xl border border-amber-700 bg-amber-950 p-4 text-amber-300">
            Please switch MetaMask to the Sepolia network.
          </div>
        )}

        <section className="mt-8 grid gap-5 md:grid-cols-2">
          <BalanceCard
            title="Wallet ETH"
            value={
              walletEth
                ? `${Number(formatEther(walletEth.value)).toFixed(5)} ETH`
                : 'Loading...'
            }
          />

          <BalanceCard
            title="Vault ETH"
            value={
              vaultEth !== undefined
                ? `${Number(formatEther(vaultEth)).toFixed(5)} ETH`
                : 'Loading...'
            }
          />

          <BalanceCard
            title="Wallet CVT"
            value={
              walletCvt !== undefined
                ? `${Number(formatUnits(walletCvt, 18)).toFixed(2)} CVT`
                : 'Loading...'
            }
          />

          <BalanceCard
            title="Vault CVT"
            value={
              vaultCvt !== undefined
                ? `${Number(formatUnits(vaultCvt, 18)).toFixed(2)} CVT`
                : 'Loading...'
            }
          />
        </section>

        <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">Recent Transactions</h2>

            <button
              type="button"
              onClick={() => void fetchTransactions()}
              disabled={isFetchingTransactions}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold hover:bg-blue-700 disabled:opacity-50"
            >
              {isFetchingTransactions ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>

          {isFetchingTransactions ? (
            <p className="mt-4 text-slate-400">Loading transactions...</p>
          ) : transactionError ? (
            <div className="mt-4 rounded-lg border border-red-800 bg-red-950 p-4">
              <p className="text-red-300">{transactionError}</p>
              <button
                onClick={() => void fetchTransactions()}
                className="mt-3 rounded-lg bg-red-700 px-4 py-2 text-sm hover:bg-red-600"
              >
                Retry
              </button>
            </div>
          ) : transactions.length === 0 ? (
            <p className="mt-4 text-slate-400">No transactions found.</p>
          ) : (
            <div className="mt-5 space-y-4">
              {transactions
                .filter((tx) => {
                  const isWithdrawalEvent =
                    tx.eventName === 'TokenWithdrawn' ||
                    tx.eventName === 'ETHWithdrawn'

                  if (!isWithdrawalEvent) return true

                  return !transactions.some((event) => {
                    if (event.eventName !== 'WithdrawalExecuted') return false

                    if (
                      event.transactionHash?.toLowerCase() !==
                      tx.transactionHash?.toLowerCase()
                    ) {
                      return false
                    }

                    const asset = event.args?.asset?.toLowerCase()

                    if (tx.eventName === 'ETHWithdrawn') {
                      return (
                        asset === '0x0000000000000000000000000000000000000000'
                      )
                    }

                    return asset === tx.args?.token?.toLowerCase()
                  })
                })
                .map((tx, index) => {
                  const isWithdrawalRequested =
                    tx.eventName === 'WithdrawalRequested'

                  const withdrawalStatus = isWithdrawalRequested
                    ? getWithdrawalStatus(tx, transactions)
                    : null

                  const isWithdrawalCancelled =
                    tx.eventName === 'WithdrawalCancelled'

                  const isWithdrawalExecuted =
                    tx.eventName === 'WithdrawalExecuted'

                  const isTimelockEvent =
                    isWithdrawalRequested ||
                    isWithdrawalCancelled ||
                    isWithdrawalExecuted

                  const isETH =
                    tx.eventName === 'ETHDeposited' ||
                    tx.eventName === 'ETHWithdrawn' ||
                    (isTimelockEvent &&
                      tx.args.asset?.toLowerCase() ===
                        '0x0000000000000000000000000000000000000000')

                  const isDeposit =
                    tx.eventName === 'ETHDeposited' ||
                    tx.eventName === 'TokenDeposited'

                  const isAllowlistUpdate =
                    tx.eventName === 'TokenAllowlistUpdated'

                  const isVaultStatusEvent =
                    tx.eventName === 'Paused' || tx.eventName === 'Unpaused'

                  const tokenAddress =
                    tx.args.token ??
                    (isTimelockEvent ? tx.args.asset : undefined)

                  const tokenIndex = tokenAddress
                    ? tokenAddresses.findIndex(
                        (token) =>
                          token.toLowerCase() === tokenAddress.toLowerCase(),
                      )
                    : -1

                  const tokenSymbol =
                    tokenIndex >= 0
                      ? (tokenMetadata?.[tokenIndex * 2]?.result as
                          string | undefined)
                      : undefined

                  const tokenDecimals =
                    tokenIndex >= 0
                      ? (tokenMetadata?.[tokenIndex * 2 + 1]?.result as
                          number | undefined)
                      : undefined

                  const assetName = isETH
                    ? 'ETH'
                    : (tokenSymbol ??
                      (tokenAddress
                        ? `${tokenAddress.slice(0, 6)}...${tokenAddress.slice(-4)}`
                        : 'Token'))

                  const amount =
                    isAllowlistUpdate ||
                    isWithdrawalCancelled ||
                    isVaultStatusEvent
                      ? null
                      : isETH
                        ? formatEther(BigInt(tx.args.amount))
                        : formatUnits(
                            BigInt(tx.args.amount),
                            tokenDecimals ?? 18,
                          )

                  const title =
                    tx.eventName === 'Paused'
                      ? 'Vault Paused'
                      : tx.eventName === 'Unpaused'
                        ? 'Vault Unpaused'
                        : tx.eventName === 'ETHDeposited'
                          ? 'ETH Deposit'
                          : tx.eventName === 'ETHWithdrawn'
                            ? 'ETH Withdrawal'
                            : tx.eventName === 'TokenDeposited'
                              ? `${assetName} Deposit`
                              : tx.eventName === 'TokenWithdrawn'
                                ? `${assetName} Withdrawal`
                                : isWithdrawalRequested
                                  ? `${assetName} Withdrawal Requested`
                                  : isWithdrawalCancelled
                                    ? `${assetName} Withdrawal Cancelled`
                                    : isWithdrawalExecuted
                                      ? `${assetName} Withdrawal Executed`
                                      : 'Token Allowlist Updated'

                  return (
                    <div
                      key={`${tx.transactionHash}-${index}`}
                      className="rounded-xl border border-slate-800 p-4"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-semibold">{title}</span>

                        <span
                          className={
                            isAllowlistUpdate ||
                            isWithdrawalCancelled ||
                            isVaultStatusEvent
                              ? 'text-blue-400'
                              : isWithdrawalRequested
                                ? 'text-amber-400'
                                : isDeposit
                                  ? 'text-green-400'
                                  : 'text-red-400'
                          }
                        >
                          {tx.eventName === 'Paused'
                            ? 'Emergency Pause Activated'
                            : tx.eventName === 'Unpaused'
                              ? 'Normal Operation Restored'
                              : isAllowlistUpdate
                                ? tx.args.allowed
                                  ? 'CVT Allowed'
                                  : 'CVT Removed'
                                : isWithdrawalCancelled
                                  ? 'Request Cancelled'
                                  : isWithdrawalRequested
                                    ? `${withdrawalStatus}: ${amount} ${assetName}`
                                    : `${isDeposit ? '+' : '-'}${amount} ${assetName}`}
                        </span>
                      </div>

                      <div className="mt-2 space-y-1 text-sm text-slate-400">
                        <p>Block: {tx.blockNumber?.toString()}</p>

                        <p>
                          Date: {new Date(tx.timestamp * 1000).toLocaleString()}
                        </p>

                        {(tx.args.account || tx.args.owner) && (
                          <p className="break-all">
                            Wallet: {tx.args.account || tx.args.owner}
                          </p>
                        )}

                        <p className="break-all">
                          Hash: {tx.transactionHash?.slice(0, 10)}...
                          {tx.transactionHash?.slice(-8)}
                        </p>
                      </div>

                      <a
                        href={`https://sepolia.etherscan.io/tx/${tx.transactionHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 block break-all text-sm text-blue-400 hover:underline"
                      >
                        View transaction on Etherscan
                      </a>
                    </div>
                  )
                })}
            </div>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <h2 className="text-xl font-semibold">Deposit ETH</h2>

          <input
            type="number"
            min="0"
            step="0.001"
            placeholder="Enter ETH amount"
            value={ethAmount}
            onChange={(e) => setEthAmount(e.target.value)}
            className="mt-4 w-full rounded-xl border border-slate-700 bg-slate-800 p-3 text-white"
          />

          <button
            onClick={handleEthDeposit}
            disabled={isDepositing || isConfirming || chain?.id !== 11155111}
            className="mt-4 w-full rounded-xl bg-blue-600 p-3 font-semibold hover:bg-blue-700 disabled:opacity-50"
          >
            {isDepositing
              ? 'Confirm in wallet...'
              : isConfirming
                ? 'Confirming transaction...'
                : 'Deposit ETH'}
          </button>

          {depositSuccess && (
            <p className="mt-3 text-green-400">ETH deposit successful!</p>
          )}

          {depositError && (
            <p className="mt-3 break-words text-red-400">
              {depositError.message}
            </p>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <h2 className="text-xl font-semibold">Withdraw ETH</h2>

          <input
            type="number"
            min="0"
            step="0.001"
            placeholder="Enter ETH amount"
            value={withdrawAmount}
            onChange={(e) => setWithdrawAmount(e.target.value)}
            disabled={!isOwner}
            className="mt-4 w-full rounded-xl border border-slate-700 bg-slate-800 p-3 text-white disabled:opacity-50"
          />

          <button
            onClick={handleEthWithdraw}
            disabled={
              !isOwner ||
              isWithdrawalPending ||
              isWithdrawalConfirming ||
              chain?.id !== 11155111
            }
            className="mt-4 w-full rounded-xl bg-red-600 p-3 font-semibold hover:bg-red-700 disabled:opacity-50"
          >
            {isWithdrawalPending
              ? 'Requesting...'
              : isWithdrawalConfirming
                ? 'Confirming...'
                : 'Request ETH Withdrawal'}
          </button>

          {pendingEthWithdrawal && pendingEthWithdrawal[0] > 0n && (
            <div>
              <p>
                Pending ETH withdrawal: {formatEther(pendingEthWithdrawal[0])}{' '}
                ETH
              </p>

              <p>
                Executable at:{' '}
                {new Date(
                  Number(pendingEthWithdrawal[1]) * 1000,
                ).toLocaleString()}
              </p>

              <button
                onClick={handleExecuteEthWithdrawal}
                disabled={
                  !isOwner ||
                  isWithdrawalPending ||
                  isWithdrawalConfirming ||
                  chain?.id !== 11155111 ||
                  BigInt(currentTime) < pendingEthWithdrawal[1]
                }
              >
                Execute ETH Withdrawal
              </button>

              <button
                onClick={handleCancelEthWithdrawal}
                disabled={
                  !isOwner ||
                  isWithdrawalPending ||
                  isWithdrawalConfirming ||
                  chain?.id !== 11155111
                }
              >
                Cancel ETH Withdrawal
              </button>
            </div>
          )}

          {!isOwner && (
            <p className="mt-3 text-amber-400">
              Only the vault owner can withdraw ETH.
            </p>
          )}

          {withdrawalSuccess && withdrawalType === 'ETH' && (
            <p className="mt-3 text-green-400">ETH withdrawal successful!</p>
          )}

          {withdrawalError && withdrawalType === 'ETH' && (
            <p className="mt-3 break-words text-red-400">
              {withdrawalError.message}
            </p>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <h2 className="text-xl font-semibold">CVT Token Approval</h2>

          <input
            type="number"
            min="0"
            step="1"
            placeholder="Enter CVT amount"
            value={cvtApprovalAmount}
            onChange={(e) => setCvtApprovalAmount(e.target.value)}
            className="mt-4 w-full rounded-xl border border-slate-700 bg-slate-800 p-3 text-white"
          />

          <button
            onClick={handleCvtApproval}
            disabled={
              isApproving || isApprovalConfirming || chain?.id !== 11155111
            }
            className="mt-4 w-full rounded-xl bg-indigo-600 p-3 font-semibold hover:bg-indigo-700 disabled:opacity-50"
          >
            {isApproving
              ? 'Confirm in wallet...'
              : isApprovalConfirming
                ? 'Confirming approval...'
                : 'Approve CVT'}
          </button>

          {approvalSuccess && (
            <p className="mt-3 text-green-400">CVT approval successful!</p>
          )}

          {approvalError && (
            <p className="mt-3 break-words text-red-400">
              {approvalError.message}
            </p>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <h2 className="text-xl font-semibold">Deposit CVT</h2>

          <p className="mt-2 text-sm text-slate-400">
            Approve CVT first, then deposit your tokens.
          </p>

          <input
            type="number"
            min="0"
            step="any"
            placeholder="Enter CVT amount to deposit"
            value={cvtDepositAmount}
            onChange={(e) => setCvtDepositAmount(e.target.value)}
            className="w-full rounded-xl border border-slate-600 bg-slate-800 p-3 text-white"
          />

          <button
            onClick={handleCvtDeposit}
            disabled={
              isTokenDepositing ||
              isTokenDepositConfirming ||
              chain?.id !== 11155111
            }
            className="mt-4 w-full rounded-xl bg-indigo-600 p-3 font-semibold hover:bg-indigo-700 disabled:opacity-50"
          >
            {isTokenDepositing
              ? 'Confirm in wallet...'
              : isTokenDepositConfirming
                ? 'Confirming deposit...'
                : 'Deposit CVT'}
          </button>

          {tokenDepositSuccess && (
            <p className="mt-3 text-green-400">CVT deposit successful!</p>
          )}

          {tokenDepositError && (
            <p className="mt-3 break-words text-red-400">
              {tokenDepositError.message}
            </p>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <h2 className="text-xl font-semibold">Withdraw CVT</h2>

          <input
            type="number"
            min="0"
            step="1"
            placeholder="Enter CVT amount"
            value={cvtWithdrawAmount}
            onChange={(e) => setCvtWithdrawAmount(e.target.value)}
            disabled={!isOwner}
            className="mt-4 w-full rounded-xl border border-slate-700 bg-slate-800 p-3 text-white disabled:opacity-50"
          />

          <button
            onClick={handleCvtWithdraw}
            disabled={
              !isOwner ||
              isWithdrawalPending ||
              isWithdrawalConfirming ||
              chain?.id !== 11155111
            }
            className="mt-4 w-full rounded-xl bg-red-600 p-3 font-semibold hover:bg-red-700 disabled:opacity-50"
          >
            {isWithdrawalPending
              ? 'Requesting...'
              : isWithdrawalConfirming
                ? 'Confirming...'
                : 'Request CVT Withdrawal'}
          </button>

          {pendingCvtWithdrawal && pendingCvtWithdrawal[0] > 0n && (
            <div>
              <p>
                Pending CVT withdrawal:{' '}
                {formatUnits(pendingCvtWithdrawal[0], 18)} CVT
              </p>

              <p>
                Executable at:{' '}
                {new Date(
                  Number(pendingCvtWithdrawal[1]) * 1000,
                ).toLocaleString()}
              </p>

              <button
                onClick={handleExecuteCvtWithdrawal}
                disabled={
                  !isOwner ||
                  isWithdrawalPending ||
                  isWithdrawalConfirming ||
                  chain?.id !== 11155111 ||
                  BigInt(currentTime) < pendingCvtWithdrawal[1]
                }
              >
                Execute CVT Withdrawal
              </button>

              <button
                onClick={handleCancelCvtWithdrawal}
                disabled={
                  !isOwner ||
                  isWithdrawalPending ||
                  isWithdrawalConfirming ||
                  chain?.id !== 11155111
                }
              >
                Cancel CVT Withdrawal
              </button>
            </div>
          )}

          {!isOwner && (
            <p className="mt-3 text-amber-400">
              Only the vault owner can withdraw CVT.
            </p>
          )}

          {withdrawalSuccess && withdrawalType === 'CVT' && (
            <p className="mt-3 text-green-400">CVT withdrawal successful!</p>
          )}

          {withdrawalError && withdrawalType === 'CVT' && (
            <p className="mt-3 break-words text-red-400">
              {withdrawalError.message}
            </p>
          )}
        </section>

        <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <h2 className="text-xl font-semibold">Vault information</h2>

          <div className="mt-5 space-y-3 text-sm">
            <p>
              <span className="text-slate-400">Network:</span> Sepolia
            </p>
            <p>
              <span className="text-slate-400">Token:</span> ChainVault Test
              Token (CVT)
            </p>
            <p>
              <span className="text-slate-400">CVT allowlisted:</span>{' '}
              {tokenAllowed === undefined
                ? 'Loading...'
                : tokenAllowed
                  ? 'Yes'
                  : 'No'}
            </p>
            <p>
              <span className="text-slate-400">Connected wallet role:</span>{' '}
              {isOwner ? 'Vault Owner' : 'Visitor'}
            </p>
            <p className="break-all">
              <span className="text-slate-400">Vault address:</span>{' '}
              {CHAINVAULT_ADDRESS}
            </p>
          </div>
        </section>

        <div className="mt-6 rounded-xl border border-amber-800 bg-amber-950 p-4 text-sm text-amber-200">
          <strong>Important:</strong> Deposits are controlled by the vault
          owner. Individual depositors cannot independently withdraw or recover
          their deposits. Only the current owner can withdraw funds. Use testnet
          assets only.
        </div>
      </div>
    </main>
  )
}

function BalanceCard({ title, value }: { title: string; value: string }) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
      <p className="text-sm text-slate-400">{title}</p>
      <p className="mt-3 text-2xl font-bold">{value}</p>
    </div>
  )
}

export default App
