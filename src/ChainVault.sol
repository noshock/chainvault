// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

contract ChainVault is Ownable2Step, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    mapping(address => bool) public allowedTokens;

    uint256 public constant WITHDRAWAL_DELAY = 24 hours;

    struct PendingWithdrawal {
        uint256 amount;
        uint256 executableAt;
    }

    mapping(address => PendingWithdrawal) public pendingWithdrawals;

    error ZeroDeposit();
    error ZeroWithdrawal();
    error InsufficientBalance();
    error ETHTransferFailed();
    error InvalidTokenAddress();
    error TokenNotAllowed();
    error ZeroTokenDeposit();
    error TokenAmountMismatch();
    error TokenTransferMismatch();
    error OwnershipRenunciationDisabled();
    error WithdrawalAlreadyPending();
    error NoPendingWithdrawal();
    error TimelockNotExpired();

    event ETHDeposited(address indexed depositor, uint256 amount);

    event ETHWithdrawn(address indexed owner, uint256 amount);

    event TokenAllowlistUpdated(address indexed token, bool allowed);

    event TokenDeposited(address indexed token, address indexed depositor, uint256 amount);

    event TokenWithdrawn(address indexed token, address indexed owner, uint256 amount);

    event WithdrawalRequested(address indexed asset, address indexed owner, uint256 amount, uint256 executableAt);

    event WithdrawalCancelled(address indexed asset, address indexed owner);

    event WithdrawalExecuted(address indexed asset, address indexed owner, uint256 amount);

    constructor(address initialOwner) Ownable(initialOwner) {}

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function depositETH() external payable whenNotPaused {
        if (msg.value == 0) {
            revert ZeroDeposit();
        }

        emit ETHDeposited(msg.sender, msg.value);
    }

    receive() external payable whenNotPaused {
        if (msg.value == 0) {
            revert ZeroDeposit();
        }

        emit ETHDeposited(msg.sender, msg.value);
    }

    function ethBalance() external view returns (uint256) {
        return address(this).balance;
    }

    function requestETHWithdrawal(uint256 amount) external onlyOwner {
        if (amount == 0) {
            revert ZeroWithdrawal();
        }

        if (amount > address(this).balance) {
            revert InsufficientBalance();
        }

        if (pendingWithdrawals[address(0)].executableAt != 0) {
            revert WithdrawalAlreadyPending();
        }

        uint256 executableAt = block.timestamp + WITHDRAWAL_DELAY;

        pendingWithdrawals[address(0)] = PendingWithdrawal({amount: amount, executableAt: executableAt});

        emit WithdrawalRequested(address(0), owner(), amount, executableAt);
    }

    function executeETHWithdrawal() external nonReentrant onlyOwner whenNotPaused {
        PendingWithdrawal memory request = pendingWithdrawals[address(0)];

        if (request.executableAt == 0) {
            revert NoPendingWithdrawal();
        }

        if (block.timestamp < request.executableAt) {
            revert TimelockNotExpired();
        }

        if (request.amount > address(this).balance) {
            revert InsufficientBalance();
        }

        delete pendingWithdrawals[address(0)];

        address payable recipient = payable(owner());

        emit WithdrawalExecuted(address(0), recipient, request.amount);
        emit ETHWithdrawn(recipient, request.amount);

        (bool success,) = recipient.call{value: request.amount}("");

        if (!success) {
            revert ETHTransferFailed();
        }
    }

    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        if (token == address(0) || token.code.length == 0) {
            revert InvalidTokenAddress();
        }

        allowedTokens[token] = allowed;

        emit TokenAllowlistUpdated(token, allowed);
    }

    function depositToken(address token, uint256 amount) external nonReentrant whenNotPaused {
        if (token == address(0) || token.code.length == 0) {
            revert InvalidTokenAddress();
        }

        if (!allowedTokens[token]) {
            revert TokenNotAllowed();
        }

        if (amount == 0) {
            revert ZeroTokenDeposit();
        }

        IERC20 tokenContract = IERC20(token);

        uint256 balanceBefore = tokenContract.balanceOf(address(this));

        tokenContract.safeTransferFrom(msg.sender, address(this), amount);

        uint256 balanceAfter = tokenContract.balanceOf(address(this));

        if (balanceAfter < balanceBefore || balanceAfter - balanceBefore != amount) {
            revert TokenAmountMismatch();
        }

        emit TokenDeposited(token, msg.sender, amount);
    }

    function tokenBalance(address token) external view returns (uint256) {
        return IERC20(token).balanceOf(address(this));
    }

    function requestTokenWithdrawal(address token, uint256 amount) external onlyOwner {
        if (token == address(0) || token.code.length == 0) {
            revert InvalidTokenAddress();
        }

        if (amount == 0) {
            revert ZeroWithdrawal();
        }

        if (pendingWithdrawals[token].executableAt != 0) {
            revert WithdrawalAlreadyPending();
        }

        IERC20 tokenContract = IERC20(token);

        if (amount > tokenContract.balanceOf(address(this))) {
            revert InsufficientBalance();
        }

        uint256 executableAt = block.timestamp + WITHDRAWAL_DELAY;

        pendingWithdrawals[token] = PendingWithdrawal({amount: amount, executableAt: executableAt});

        emit WithdrawalRequested(token, owner(), amount, executableAt);
    }

    function executeTokenWithdrawal(address token) external nonReentrant onlyOwner whenNotPaused {
        if (token == address(0) || token.code.length == 0) {
            revert InvalidTokenAddress();
        }

        PendingWithdrawal memory request = pendingWithdrawals[token];

        if (request.executableAt == 0) {
            revert NoPendingWithdrawal();
        }

        if (block.timestamp < request.executableAt) {
            revert TimelockNotExpired();
        }

        IERC20 tokenContract = IERC20(token);

        uint256 vaultBalanceBefore = tokenContract.balanceOf(address(this));

        if (request.amount > vaultBalanceBefore) {
            revert InsufficientBalance();
        }

        address recipient = owner();
        uint256 ownerBalanceBefore = tokenContract.balanceOf(recipient);

        delete pendingWithdrawals[token];

        emit WithdrawalExecuted(token, recipient, request.amount);
        emit TokenWithdrawn(token, recipient, request.amount);

        tokenContract.safeTransfer(recipient, request.amount);

        uint256 vaultBalanceAfter = tokenContract.balanceOf(address(this));
        uint256 ownerBalanceAfter = tokenContract.balanceOf(recipient);

        if (
            vaultBalanceAfter > vaultBalanceBefore || vaultBalanceBefore - vaultBalanceAfter != request.amount
                || ownerBalanceAfter < ownerBalanceBefore || ownerBalanceAfter - ownerBalanceBefore != request.amount
        ) {
            revert TokenTransferMismatch();
        }
    }

    function cancelETHWithdrawal() external onlyOwner {
        if (pendingWithdrawals[address(0)].executableAt == 0) {
            revert NoPendingWithdrawal();
        }

        delete pendingWithdrawals[address(0)];

        emit WithdrawalCancelled(address(0), owner());
    }

    function cancelTokenWithdrawal(address token) external onlyOwner {
        if (token == address(0) || token.code.length == 0) {
            revert InvalidTokenAddress();
        }

        if (pendingWithdrawals[token].executableAt == 0) {
            revert NoPendingWithdrawal();
        }

        delete pendingWithdrawals[token];

        emit WithdrawalCancelled(token, owner());
    }

    function renounceOwnership() public view override onlyOwner {
        revert OwnershipRenunciationDisabled();
    }
}
