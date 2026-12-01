// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title CVTFaucet
/// @notice Test token for the ChainVault demo. Anyone can claim a fixed amount
/// once per cooldown period, so visitors can try token deposits without
/// asking the deployer for tokens. It has no owner and no admin functions.
contract CVTFaucet is ERC20 {
    uint256 public constant FAUCET_AMOUNT = 100 * 10 ** 18;
    uint256 public constant FAUCET_COOLDOWN = 24 hours;

    /// @notice Timestamp of each address's last claim, zero if it never claimed.
    mapping(address account => uint256 timestamp) public lastClaimedAt;

    event FaucetClaimed(address indexed account, uint256 amount);

    error FaucetCooldown(uint256 availableAt);

    constructor() ERC20("ChainVault Test Token", "CVT") {}

    /// @notice Mint FAUCET_AMOUNT to the caller. Reverts if the caller claimed
    /// within the last FAUCET_COOLDOWN.
    function faucet() external {
        uint256 availableAt = nextClaimAt(msg.sender);
        if (block.timestamp < availableAt) revert FaucetCooldown(availableAt);

        lastClaimedAt[msg.sender] = block.timestamp;
        _mint(msg.sender, FAUCET_AMOUNT);

        emit FaucetClaimed(msg.sender, FAUCET_AMOUNT);
    }

    /// @notice Earliest timestamp at which `account` can claim again.
    /// Returns 0 for an address that has never claimed.
    function nextClaimAt(address account) public view returns (uint256) {
        uint256 last = lastClaimedAt[account];
        return last == 0 ? 0 : last + FAUCET_COOLDOWN;
    }
}
