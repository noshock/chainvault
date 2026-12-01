// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ChainVault} from "../src/ChainVault.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice End-to-end tests against the vault deployed on Sepolia, run on a local fork.
/// @dev Skipped unless SEPOLIA_RPC_URL is set:
///      SEPOLIA_RPC_URL=<url> forge test --match-contract ChainVaultForkTest
contract ChainVaultForkTest is Test {
    ChainVault constant VAULT = ChainVault(payable(0xDA9ea05F220810C5Eea38E382C663c8FcE0a4fF7));
    IERC20 constant CVT = IERC20(0x1B07f2CD675e1a4704adfCb5059c65792F40a7e8);

    address constant EXPECTED_OWNER = 0x5886B4CC06Bf32A8F51927552c7404467a8C8F19;
    address constant EXPECTED_GUARDIAN = 0x80177937C42A366F50CaD4123B83c02328E5aDfF;

    address owner;
    address guardian;
    address depositor = makeAddr("depositor");
    address stranger = makeAddr("stranger");

    function setUp() public {
        string memory rpc = vm.envOr("SEPOLIA_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }

        vm.createSelectFork(rpc);

        owner = VAULT.owner();
        guardian = VAULT.guardian();
    }

    function test_Fork_DeployedConfiguration() public view {
        assertEq(owner, EXPECTED_OWNER, "owner");
        assertEq(guardian, EXPECTED_GUARDIAN, "guardian");
        assertTrue(VAULT.allowedTokens(address(CVT)), "CVT allowlisted");
        assertFalse(VAULT.paused(), "not paused");
        assertEq(VAULT.WITHDRAWAL_DELAY(), 24 hours);
        assertEq(VAULT.OWNERSHIP_TRANSFER_DELAY(), 24 hours);
        assertEq(VAULT.GUARDIAN_CHANGE_DELAY(), 24 hours);
    }

    function test_Fork_ETHDepositAndTimelockedWithdrawal() public {
        vm.deal(depositor, 1 ether);
        uint256 vaultBefore = address(VAULT).balance;

        vm.prank(depositor);
        VAULT.depositETH{value: 1 ether}();
        assertEq(address(VAULT).balance, vaultBefore + 1 ether);

        // A stranger cannot request a withdrawal
        vm.prank(stranger);
        vm.expectRevert();
        VAULT.requestETHWithdrawal(1 ether);

        vm.prank(owner);
        VAULT.requestETHWithdrawal(0.4 ether);

        // One second early is rejected
        vm.warp(block.timestamp + VAULT.WITHDRAWAL_DELAY() - 1);
        vm.prank(owner);
        vm.expectRevert(ChainVault.TimelockNotExpired.selector);
        VAULT.executeETHWithdrawal();

        vm.warp(block.timestamp + 1);
        uint256 ownerBefore = owner.balance;
        vm.prank(owner);
        VAULT.executeETHWithdrawal();

        assertEq(owner.balance, ownerBefore + 0.4 ether);
        assertEq(address(VAULT).balance, vaultBefore + 0.6 ether);
    }

    function test_Fork_CVTApproveDepositAndWithdraw() public {
        deal(address(CVT), depositor, 100 ether);
        uint256 vaultBefore = CVT.balanceOf(address(VAULT));

        vm.startPrank(depositor);
        CVT.approve(address(VAULT), 40 ether);
        VAULT.depositToken(address(CVT), 40 ether);
        vm.stopPrank();

        assertEq(CVT.balanceOf(address(VAULT)), vaultBefore + 40 ether);
        assertEq(CVT.balanceOf(depositor), 60 ether);

        vm.prank(owner);
        VAULT.requestTokenWithdrawal(address(CVT), 25 ether);

        vm.warp(block.timestamp + VAULT.WITHDRAWAL_DELAY());
        uint256 ownerBefore = CVT.balanceOf(owner);
        vm.prank(owner);
        VAULT.executeTokenWithdrawal(address(CVT));

        assertEq(CVT.balanceOf(owner), ownerBefore + 25 ether);
        assertEq(CVT.balanceOf(address(VAULT)), vaultBefore + 15 ether);
    }

    function test_Fork_GuardianCancelsWithdrawal() public {
        vm.deal(address(VAULT), address(VAULT).balance + 1 ether);

        vm.prank(owner);
        VAULT.requestETHWithdrawal(1 ether);

        vm.prank(guardian);
        VAULT.cancelETHWithdrawal();

        vm.warp(block.timestamp + VAULT.WITHDRAWAL_DELAY());
        vm.prank(owner);
        vm.expectRevert(ChainVault.NoPendingWithdrawal.selector);
        VAULT.executeETHWithdrawal();
    }

    function test_Fork_PauseStopsDepositsAndOnlyOwnerUnpauses() public {
        vm.prank(guardian);
        VAULT.pause();

        vm.deal(depositor, 1 ether);
        vm.prank(depositor);
        vm.expectRevert();
        VAULT.depositETH{value: 1 ether}();

        vm.prank(guardian);
        vm.expectRevert();
        VAULT.unpause();

        vm.prank(owner);
        VAULT.unpause();
        assertFalse(VAULT.paused());
    }

    function test_Fork_GuardianBlocksStolenOwnerKey() public {
        vm.deal(address(VAULT), address(VAULT).balance + 5 ether);
        uint256 vaultBalance = address(VAULT).balance;
        address thief = makeAddr("thief");

        vm.startPrank(owner);
        VAULT.requestETHWithdrawal(vaultBalance);
        VAULT.proposeGuardian(thief);
        VAULT.transferOwnership(thief);
        vm.stopPrank();

        vm.startPrank(guardian);
        VAULT.cancelETHWithdrawal();
        VAULT.cancelGuardianChange();
        VAULT.cancelOwnershipTransfer();
        vm.stopPrank();

        vm.warp(block.timestamp + 24 hours);

        vm.prank(thief);
        vm.expectRevert(ChainVault.NoPendingOwnershipTransfer.selector);
        VAULT.acceptOwnership();

        assertEq(address(VAULT).balance, vaultBalance);
        assertEq(VAULT.owner(), EXPECTED_OWNER);
        assertEq(VAULT.guardian(), EXPECTED_GUARDIAN);
    }
}
