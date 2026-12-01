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

    uint256 public constant OWNERSHIP_TRANSFER_DELAY = 24 hours;
    uint256 public constant GUARDIAN_CHANGE_DELAY = 24 hours;

    /// @notice Can cancel withdrawals, ownership transfers and guardian changes, and pause the vault.
    /// @dev The guardian can never move funds; a compromised guardian can only freeze the vault.
    address public guardian;
    address public pendingGuardian;
    uint256 public guardianChangeExecutableAt;
    uint256 public ownershipTransferExecutableAt;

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
    error NotGuardian();
    error NotOwnerOrGuardian();
    error InvalidGuardian();
    error InvalidNewOwner();
    error GuardianChangeAlreadyPending();
    error NoPendingGuardianChange();
    error NoPendingOwnershipTransfer();

    event ETHDeposited(address indexed depositor, uint256 amount);

    event ETHWithdrawn(address indexed owner, uint256 amount);

    event TokenAllowlistUpdated(address indexed token, bool allowed);

    event TokenDeposited(address indexed token, address indexed depositor, uint256 amount);

    event TokenWithdrawn(address indexed token, address indexed owner, uint256 amount);

    event WithdrawalRequested(address indexed asset, address indexed owner, uint256 amount, uint256 executableAt);

    event WithdrawalCancelled(address indexed asset, address indexed owner);

    event WithdrawalExecuted(address indexed asset, address indexed owner, uint256 amount);

    event GuardianChangeProposed(address indexed currentGuardian, address indexed newGuardian, uint256 executableAt);

    event GuardianChangeCancelled(address indexed cancelledBy);

    event GuardianChanged(address indexed previousGuardian, address indexed newGuardian);

    event OwnershipTransferScheduled(address indexed newOwner, uint256 executableAt);

    event OwnershipTransferCancelled(address indexed cancelledBy);

    modifier onlyGuardian() {
        if (msg.sender != guardian) {
            revert NotGuardian();
        }
        _;
    }

    modifier onlyOwnerOrGuardian() {
        if (msg.sender != owner() && msg.sender != guardian) {
            revert NotOwnerOrGuardian();
        }
        _;
    }

    constructor(address initialOwner, address initialGuardian) Ownable(initialOwner) {
        if (initialGuardian == address(0) || initialGuardian == initialOwner) {
            revert InvalidGuardian();
        }

        guardian = initialGuardian;

        emit GuardianChanged(address(0), initialGuardian);
    }

    function pause() external onlyOwnerOrGuardian {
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

    function cancelETHWithdrawal() external onlyOwnerOrGuardian {
        if (pendingWithdrawals[address(0)].executableAt == 0) {
            revert NoPendingWithdrawal();
        }

        delete pendingWithdrawals[address(0)];

        emit WithdrawalCancelled(address(0), owner());
    }

    function cancelTokenWithdrawal(address token) external onlyOwnerOrGuardian {
        if (token == address(0) || token.code.length == 0) {
            revert InvalidTokenAddress();
        }

        if (pendingWithdrawals[token].executableAt == 0) {
            revert NoPendingWithdrawal();
        }

        delete pendingWithdrawals[token];

        emit WithdrawalCancelled(token, owner());
    }

    /// @notice Starts a timelocked guardian change. The current guardian can veto it.
    function proposeGuardian(address newGuardian) external onlyOwner {
        if (newGuardian == address(0) || newGuardian == owner() || newGuardian == guardian) {
            revert InvalidGuardian();
        }

        if (guardianChangeExecutableAt != 0) {
            revert GuardianChangeAlreadyPending();
        }

        uint256 executableAt = block.timestamp + GUARDIAN_CHANGE_DELAY;

        pendingGuardian = newGuardian;
        guardianChangeExecutableAt = executableAt;

        emit GuardianChangeProposed(guardian, newGuardian, executableAt);
    }

    function executeGuardianChange() external onlyOwner {
        if (guardianChangeExecutableAt == 0) {
            revert NoPendingGuardianChange();
        }

        if (block.timestamp < guardianChangeExecutableAt) {
            revert TimelockNotExpired();
        }

        address newGuardian = pendingGuardian;

        if (newGuardian == owner()) {
            revert InvalidGuardian();
        }

        _clearPendingGuardian();
        _setGuardian(newGuardian);
    }

    function cancelGuardianChange() external onlyOwnerOrGuardian {
        if (guardianChangeExecutableAt == 0) {
            revert NoPendingGuardianChange();
        }

        _clearPendingGuardian();

        emit GuardianChangeCancelled(msg.sender);
    }

    /// @notice Lets the guardian hand its role to a new key immediately, e.g. for key rotation.
    function transferGuardian(address newGuardian) external onlyGuardian {
        if (newGuardian == address(0) || newGuardian == owner() || newGuardian == guardian) {
            revert InvalidGuardian();
        }

        if (guardianChangeExecutableAt != 0) {
            _clearPendingGuardian();

            emit GuardianChangeCancelled(msg.sender);
        }

        _setGuardian(newGuardian);
    }

    /// @notice Starts a two-step ownership transfer that can only be accepted after a delay.
    /// @dev Passing address(0) cancels any pending transfer, as in Ownable2Step.
    function transferOwnership(address newOwner) public override onlyOwner {
        if (newOwner != address(0) && newOwner == guardian) {
            revert InvalidNewOwner();
        }

        super.transferOwnership(newOwner);

        if (newOwner == address(0)) {
            delete ownershipTransferExecutableAt;

            emit OwnershipTransferCancelled(msg.sender);
            return;
        }

        uint256 executableAt = block.timestamp + OWNERSHIP_TRANSFER_DELAY;

        ownershipTransferExecutableAt = executableAt;

        emit OwnershipTransferScheduled(newOwner, executableAt);
    }

    function acceptOwnership() public override {
        if (ownershipTransferExecutableAt == 0) {
            revert NoPendingOwnershipTransfer();
        }

        if (block.timestamp < ownershipTransferExecutableAt) {
            revert TimelockNotExpired();
        }

        if (msg.sender == guardian) {
            revert InvalidNewOwner();
        }

        delete ownershipTransferExecutableAt;

        super.acceptOwnership();
    }

    /// @notice Lets the guardian block a pending ownership transfer. The owner must start a new one.
    function cancelOwnershipTransfer() external onlyGuardian {
        if (ownershipTransferExecutableAt == 0) {
            revert NoPendingOwnershipTransfer();
        }

        delete ownershipTransferExecutableAt;

        emit OwnershipTransferCancelled(msg.sender);
    }

    function _setGuardian(address newGuardian) private {
        address previousGuardian = guardian;

        guardian = newGuardian;

        emit GuardianChanged(previousGuardian, newGuardian);
    }

    function _clearPendingGuardian() private {
        delete pendingGuardian;
        delete guardianChangeExecutableAt;
    }

    function renounceOwnership() public view override onlyOwner {
        revert OwnershipRenunciationDisabled();
    }
}
