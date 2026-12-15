// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ChainVault} from "../src/ChainVault.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ERC20Mock} from "@openzeppelin/contracts/mocks/token/ERC20Mock.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

contract ChainVaultTest is Test {
    ChainVault vault;

    address owner = makeAddr("owner");
    address attacker = makeAddr("attacker");
    address depositor = makeAddr("depositor");
    address guardian = makeAddr("guardian");

    function setUp() public {
        vault = new ChainVault(owner, guardian);
    }

    function test_OwnerCanPauseVault() public {
        vm.prank(owner);
        vault.pause();

        assertTrue(vault.paused());
    }

    function test_NonOwnerCannotPauseVault() public {
        vm.prank(attacker);
        vm.expectRevert();

        vault.pause();
    }

    function test_OwnerCanUnpauseVault() public {
        vm.startPrank(owner);
        vault.pause();
        vault.unpause();
        vm.stopPrank();

        assertFalse(vault.paused());
    }

    function test_ETHDepositRevertsWhenPaused() public {
        vm.prank(owner);
        vault.pause();

        vm.deal(depositor, 1 ether);

        vm.prank(depositor);
        vm.expectRevert();

        vault.depositETH{value: 1 ether}();
    }

    function test_DirectETHTransferRevertsWhenPaused() public {
        vm.prank(owner);
        vault.pause();

        vm.deal(depositor, 1 ether);

        vm.prank(depositor);
        (bool success,) = address(vault).call{value: 1 ether}("");

        assertFalse(success);
        assertEq(address(vault).balance, 0);
    }

    function test_ETHWithdrawalRevertsWhenPaused() public {
        vm.deal(address(vault), 2 ether);

        vm.prank(owner);
        vault.requestETHWithdrawal(1 ether);

        vm.prank(owner);
        vault.pause();

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vm.expectRevert();
        vault.executeETHWithdrawal();
    }

    function test_TokenDepositRevertsWhenPaused() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.prank(owner);
        vault.pause();

        vm.startPrank(depositor);
        token.approve(address(vault), 50 ether);

        vm.expectRevert();
        vault.depositToken(address(token), 50 ether);

        vm.stopPrank();
    }

    // ETH stays locked before 24 hours
    function testFuzz_CannotExecuteETHWithdrawalEarly(uint256 wait) public {
        wait = bound(wait, 0, vault.WITHDRAWAL_DELAY() - 1);
        vm.deal(address(vault), 1 ether);

        vm.prank(owner);
        vault.requestETHWithdrawal(1 ether);

        vm.warp(block.timestamp + wait);

        vm.prank(owner);
        vm.expectRevert(ChainVault.TimelockNotExpired.selector);
        vault.executeETHWithdrawal();

        assertEq(address(vault).balance, 1 ether);
    }

    // you can't cancel something that doesn't exist
    function test_CancelWithNothingPendingReverts() public {
        ERC20Mock token = new ERC20Mock();

        vm.startPrank(guardian);

        vm.expectRevert(ChainVault.NoPendingWithdrawal.selector);
        vault.cancelETHWithdrawal();

        vm.expectRevert(ChainVault.NoPendingWithdrawal.selector);
        vault.cancelTokenWithdrawal(address(token));

        vm.expectRevert(ChainVault.NoPendingGuardianChange.selector);
        vault.cancelGuardianChange();

        vm.expectRevert(ChainVault.NoPendingOwnershipTransfer.selector);
        vault.cancelOwnershipTransfer();

        vm.stopPrank();
    }

    // address(0) is not a real token
    function test_InvalidTokenAddressReverts() public {
        vm.startPrank(owner);

        vm.expectRevert(ChainVault.InvalidTokenAddress.selector);
        vault.requestTokenWithdrawal(address(0), 1 ether);

        vm.expectRevert(ChainVault.InvalidTokenAddress.selector);
        vault.executeTokenWithdrawal(address(0));

        vm.expectRevert(ChainVault.InvalidTokenAddress.selector);
        vault.cancelTokenWithdrawal(address(0));

        vm.stopPrank();
    }

    function testFuzz_CannotExecuteTokenWithdrawalEarly(uint256 wait) public {
        // pick a random wait time, always less than 24 hours
        wait = bound(wait, 0, vault.WITHDRAWAL_DELAY() - 1);

        // create a fake token and put 100 in the vault
        ERC20Mock token = new ERC20Mock();
        token.mint(address(vault), 100 ether);

        // owner asks to withdraw 50
        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), 50 ether);

        // time passes, but not enough
        vm.warp(block.timestamp + wait);

        // owner tries to take the tokens: this must fail
        vm.prank(owner);
        vm.expectRevert(ChainVault.TimelockNotExpired.selector);
        vault.executeTokenWithdrawal(address(token));

        // all 100 tokens are still in the vault
        assertEq(token.balanceOf(address(vault)), 100 ether);
    }

    function test_TokenWithdrawalRevertsWhenPaused() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(address(vault), 100 ether);

        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), 50 ether);

        vm.prank(owner);
        vault.pause();

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vm.expectRevert();
        vault.executeTokenWithdrawal(address(token));
    }

    function test_OwnerCanCancelETHWithdrawalWhilePaused() public {
        vm.deal(address(vault), 1 ether);

        vm.prank(owner);
        vault.requestETHWithdrawal(1 ether);

        vm.prank(owner);
        vault.pause();

        vm.prank(owner);
        vault.cancelETHWithdrawal();

        (uint256 amount, uint256 executableAt) = vault.pendingWithdrawals(address(0));

        assertEq(amount, 0);
        assertEq(executableAt, 0);
    }

    function test_ETHWithdrawalCannotExecuteEarly() public {
        vm.deal(address(vault), 2 ether);

        vm.prank(owner);
        vault.requestETHWithdrawal(1 ether);

        vm.warp(block.timestamp + 23 hours);

        vm.prank(owner);
        vm.expectRevert(ChainVault.TimelockNotExpired.selector);
        vault.executeETHWithdrawal();
    }

    function test_ETHWithdrawalExecutesAtExactTimelockBoundary() public {
        vm.deal(address(vault), 2 ether);

        vm.prank(owner);
        vault.requestETHWithdrawal(1 ether);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vault.executeETHWithdrawal();

        assertEq(address(vault).balance, 1 ether);
        assertEq(owner.balance, 1 ether);
    }

    function test_CannotRequestDuplicateETHWithdrawal() public {
        vm.deal(address(vault), 2 ether);

        vm.startPrank(owner);
        vault.requestETHWithdrawal(1 ether);

        vm.expectRevert(ChainVault.WithdrawalAlreadyPending.selector);
        vault.requestETHWithdrawal(0.5 ether);
        vm.stopPrank();
    }

    function test_OwnerCanCancelETHWithdrawal() public {
        vm.deal(address(vault), 2 ether);

        vm.startPrank(owner);
        vault.requestETHWithdrawal(1 ether);
        vault.cancelETHWithdrawal();
        vm.stopPrank();

        (, uint256 executableAt) = vault.pendingWithdrawals(address(0));
        assertEq(executableAt, 0);
    }

    function test_NonOwnerCannotCancelETHWithdrawal() public {
        vm.deal(address(vault), 2 ether);

        vm.prank(owner);
        vault.requestETHWithdrawal(1 ether);

        vm.prank(attacker);
        vm.expectRevert();
        vault.cancelETHWithdrawal();
    }

    function test_NonOwnerCannotExecuteETHWithdrawal() public {
        vm.deal(address(vault), 1 ether);

        vm.prank(owner);
        vault.requestETHWithdrawal(1 ether);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(attacker);
        vm.expectRevert();
        vault.executeETHWithdrawal();
    }

    function test_TokenWithdrawalCannotExecuteEarly() public {
        ERC20Mock token = new ERC20Mock();
        token.mint(address(vault), 100 ether);

        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), 50 ether);

        vm.warp(block.timestamp + 23 hours);

        vm.prank(owner);
        vm.expectRevert(ChainVault.TimelockNotExpired.selector);
        vault.executeTokenWithdrawal(address(token));
    }

    function test_TokenWithdrawalExecutesAtExactTimelockBoundary() public {
        ERC20Mock token = new ERC20Mock();
        token.mint(address(vault), 100 ether);

        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), 50 ether);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vault.executeTokenWithdrawal(address(token));

        assertEq(token.balanceOf(owner), 50 ether);
        assertEq(token.balanceOf(address(vault)), 50 ether);
    }

    function test_CannotRequestDuplicateTokenWithdrawal() public {
        ERC20Mock token = new ERC20Mock();
        token.mint(address(vault), 100 ether);

        vm.startPrank(owner);
        vault.requestTokenWithdrawal(address(token), 50 ether);

        vm.expectRevert(ChainVault.WithdrawalAlreadyPending.selector);
        vault.requestTokenWithdrawal(address(token), 25 ether);
        vm.stopPrank();
    }

    function test_OwnerCanCancelTokenWithdrawal() public {
        ERC20Mock token = new ERC20Mock();
        token.mint(address(vault), 100 ether);

        vm.startPrank(owner);
        vault.requestTokenWithdrawal(address(token), 50 ether);
        vault.cancelTokenWithdrawal(address(token));
        vm.stopPrank();

        (, uint256 executableAt) = vault.pendingWithdrawals(address(token));
        assertEq(executableAt, 0);
    }

    function test_NonOwnerCannotCancelTokenWithdrawal() public {
        ERC20Mock token = new ERC20Mock();
        token.mint(address(vault), 100 ether);

        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), 50 ether);

        vm.prank(attacker);
        vm.expectRevert();
        vault.cancelTokenWithdrawal(address(token));
    }

    function test_InitialOwnerIsCorrect() public view {
        assertEq(vault.owner(), owner);
    }

    function test_NonOwnerCannotTransferOwnership() public {
        vm.prank(attacker);

        vm.expectRevert();
        vault.transferOwnership(attacker);
    }

    function test_AnyoneCanDepositETH() public {
        vm.deal(depositor, 5 ether);

        vm.prank(depositor);
        vault.depositETH{value: 2 ether}();

        assertEq(vault.ethBalance(), 2 ether);
    }

    function test_ZeroETHDepositReverts() public {
        vm.prank(depositor);

        vm.expectRevert(ChainVault.ZeroDeposit.selector);
        vault.depositETH{value: 0}();
    }

    function test_DirectETHTransfer() public {
        vm.deal(depositor, 3 ether);

        vm.prank(depositor);
        (bool success,) = address(vault).call{value: 1 ether}("");

        assertTrue(success);
        assertEq(vault.ethBalance(), 1 ether);
    }

    function test_OwnerCanWithdrawETH() public {
        vm.deal(address(vault), 5 ether);
        uint256 ownerBalanceBefore = owner.balance;

        vm.prank(owner);
        vault.requestETHWithdrawal(2 ether);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vault.executeETHWithdrawal();

        assertEq(address(vault).balance, 3 ether);
        assertEq(owner.balance, ownerBalanceBefore + 2 ether);
    }

    function test_NonOwnerCannotWithdrawETH() public {
        vm.deal(address(vault), 5 ether);

        vm.prank(attacker);
        vm.expectRevert();
        vault.requestETHWithdrawal(1 ether);
    }

    function test_WithdrawMoreThanBalanceReverts() public {
        vm.deal(address(vault), 1 ether);

        vm.prank(owner);
        vm.expectRevert(ChainVault.InsufficientBalance.selector);
        vault.requestETHWithdrawal(2 ether);
    }

    function test_ZeroWithdrawalReverts() public {
        vm.prank(owner);
        vm.expectRevert(ChainVault.ZeroWithdrawal.selector);

        vault.requestETHWithdrawal(0);
    }

    function test_ReentrancyAttackIsBlocked() public {
        ReentrantOwner maliciousOwner = new ReentrantOwner();
        ChainVault targetVault = new ChainVault(address(maliciousOwner), guardian);

        maliciousOwner.setVault(targetVault);

        vm.deal(address(targetVault), 2 ether);

        maliciousOwner.attack();

        vm.warp(block.timestamp + targetVault.WITHDRAWAL_DELAY());

        maliciousOwner.executeAttack();

        assertEq(address(targetVault).balance, 1 ether);
        assertEq(address(maliciousOwner).balance, 1 ether);
        assertEq(maliciousOwner.attempts(), 1);
        assertTrue(maliciousOwner.reentryBlocked());
    }

    function test_OwnerCanAllowToken() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        assertTrue(vault.allowedTokens(address(token)));
    }

    function test_OwnerCanRevokeToken() public {
        ERC20Mock token = new ERC20Mock();

        vm.startPrank(owner);
        vault.setTokenAllowed(address(token), true);
        vault.setTokenAllowed(address(token), false);
        vm.stopPrank();

        assertFalse(vault.allowedTokens(address(token)));
    }

    function test_NonOwnerCannotAllowToken() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(attacker);
        vm.expectRevert();

        vault.setTokenAllowed(address(token), true);
    }

    function test_ZeroAddressCannotBeAllowed() public {
        vm.prank(owner);
        vm.expectRevert(ChainVault.InvalidTokenAddress.selector);

        vault.setTokenAllowed(address(0), true);
    }

    function test_NonContractAddressCannotBeAllowed() public {
        vm.prank(owner);
        vm.expectRevert(ChainVault.InvalidTokenAddress.selector);

        vault.setTokenAllowed(makeAddr("fakeToken"), true);
    }

    function test_AnyoneCanDepositApprovedToken() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 50 ether);
        vault.depositToken(address(token), 50 ether);
        vm.stopPrank();

        assertEq(token.balanceOf(address(vault)), 50 ether);
        assertEq(token.balanceOf(depositor), 50 ether);
    }

    function test_UnapprovedTokenDepositReverts() public {
        ERC20Mock token = new ERC20Mock();

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 50 ether);

        vm.expectRevert(ChainVault.TokenNotAllowed.selector);
        vault.depositToken(address(token), 50 ether);

        vm.stopPrank();
    }

    function test_ZeroTokenDepositReverts() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        vm.prank(depositor);
        vm.expectRevert(ChainVault.ZeroTokenDeposit.selector);

        vault.depositToken(address(token), 0);
    }

    function test_InsufficientTokenAllowanceReverts() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 10 ether);

        vm.expectRevert();
        vault.depositToken(address(token), 50 ether);

        vm.stopPrank();
    }

    function test_FeeOnTransferTokenDepositReverts() public {
        FeeOnTransferToken token = new FeeOnTransferToken();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 50 ether);

        vm.expectRevert(ChainVault.TokenAmountMismatch.selector);
        vault.depositToken(address(token), 50 ether);

        vm.stopPrank();

        assertEq(token.balanceOf(address(vault)), 0);
        assertEq(token.balanceOf(depositor), 100 ether);
    }

    function test_FalseReturnTokenDepositReverts() public {
        FalseReturnToken token = new FalseReturnToken();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 50 ether);

        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(token)));

        vault.depositToken(address(token), 50 ether);
        vm.stopPrank();

        assertEq(token.balanceOf(address(vault)), 0);
        assertEq(token.balanceOf(depositor), 100 ether);
    }

    function test_OwnerCanWithdrawToken() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 100 ether);
        vault.depositToken(address(token), 100 ether);
        vm.stopPrank();

        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), 40 ether);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vault.executeTokenWithdrawal(address(token));

        assertEq(token.balanceOf(owner), 40 ether);
        assertEq(token.balanceOf(address(vault)), 60 ether);
    }

    function test_NonOwnerCannotWithdrawToken() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 100 ether);
        vault.depositToken(address(token), 100 ether);
        vm.stopPrank();

        vm.prank(attacker);
        vm.expectRevert();

        vault.requestTokenWithdrawal(address(token), 50 ether);
    }

    function test_WithdrawMoreTokensThanBalanceReverts() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vm.expectRevert(ChainVault.InsufficientBalance.selector);

        vault.requestTokenWithdrawal(address(token), 100 ether);
    }

    function test_ZeroTokenWithdrawalReverts() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vm.expectRevert(ChainVault.ZeroWithdrawal.selector);

        vault.requestTokenWithdrawal(address(token), 0);
    }

    function test_OwnerCanWithdrawAfterTokenRevocation() public {
        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 100 ether);
        vault.depositToken(address(token), 100 ether);
        vm.stopPrank();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), false);

        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), 100 ether);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vault.executeTokenWithdrawal(address(token));

        assertEq(token.balanceOf(owner), 100 ether);
        assertEq(token.balanceOf(address(vault)), 0);
    }

    function test_OwnershipTransferRequiresAcceptance() public {
        address newOwner = makeAddr("newOwner");

        vm.prank(owner);
        vault.transferOwnership(newOwner);

        assertEq(vault.owner(), owner);

        vm.warp(block.timestamp + vault.OWNERSHIP_TRANSFER_DELAY());

        vm.prank(newOwner);
        vault.acceptOwnership();

        assertEq(vault.owner(), newOwner);
    }

    function test_OwnershipRenunciationIsDisabled() public {
        vm.prank(owner);
        vm.expectRevert(ChainVault.OwnershipRenunciationDisabled.selector);

        vault.renounceOwnership();

        assertEq(vault.owner(), owner);
    }

    function test_NonPendingOwnerCannotAcceptOwnership() public {
        address newOwner = makeAddr("newOwner");

        vm.prank(owner);
        vault.transferOwnership(newOwner);

        vm.warp(block.timestamp + vault.OWNERSHIP_TRANSFER_DELAY());

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        vault.acceptOwnership();

        assertEq(vault.owner(), owner);
    }

    function test_OwnerCanCancelPendingOwnershipTransfer() public {
        address newOwner = makeAddr("newOwner");

        vm.prank(owner);
        vault.transferOwnership(newOwner);

        vm.prank(owner);
        vault.transferOwnership(address(0));

        assertEq(vault.owner(), owner);
        assertEq(vault.pendingOwner(), address(0));
    }

    function test_ZeroAddressInitialOwnerReverts() public {
        vm.expectRevert();
        new ChainVault(address(0), guardian);
    }

    function test_NewOwnerReceivesTokenWithdrawals() public {
        ERC20Mock token = new ERC20Mock();
        address newOwner = makeAddr("newOwner");

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 100 ether);
        vault.depositToken(address(token), 100 ether);
        vm.stopPrank();

        vm.prank(owner);
        vault.transferOwnership(newOwner);

        vm.warp(block.timestamp + vault.OWNERSHIP_TRANSFER_DELAY());

        vm.prank(newOwner);
        vault.acceptOwnership();

        vm.prank(newOwner);
        vault.requestTokenWithdrawal(address(token), 100 ether);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(newOwner);
        vault.executeTokenWithdrawal(address(token));

        assertEq(token.balanceOf(newOwner), 100 ether);
        assertEq(token.balanceOf(owner), 0);
        assertEq(token.balanceOf(address(vault)), 0);
    }

    function test_PendingWithdrawalCanBeExecutedByNewOwner() public {
        ERC20Mock token = new ERC20Mock();
        address newOwner = makeAddr("newOwner");

        token.mint(address(vault), 100 ether);

        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), 50 ether);

        vm.prank(owner);
        vault.transferOwnership(newOwner);

        vm.warp(block.timestamp + vault.OWNERSHIP_TRANSFER_DELAY());

        vm.prank(newOwner);
        vault.acceptOwnership();

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(newOwner);
        vault.executeTokenWithdrawal(address(token));

        assertEq(token.balanceOf(newOwner), 50 ether);
        assertEq(token.balanceOf(address(vault)), 50 ether);
    }

    function test_PendingETHWithdrawalCanBeExecutedByNewOwner() public {
        vm.deal(address(vault), 2 ether);

        address newOwner = makeAddr("newOwner");

        vm.prank(owner);
        vault.requestETHWithdrawal(1 ether);

        vm.prank(owner);
        vault.transferOwnership(newOwner);

        vm.warp(block.timestamp + vault.OWNERSHIP_TRANSFER_DELAY());

        vm.prank(newOwner);
        vault.acceptOwnership();

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(newOwner);
        vault.executeETHWithdrawal();

        assertEq(newOwner.balance, 1 ether);
        assertEq(address(vault).balance, 1 ether);
    }

    function test_NonContractAddressDepositReverts() public {
        address fakeToken = makeAddr("fakeToken");

        vm.prank(depositor);
        vm.expectRevert(ChainVault.InvalidTokenAddress.selector);

        vault.depositToken(fakeToken, 1 ether);
    }

    function test_ZeroAddressTokenDepositReverts() public {
        vm.prank(depositor);
        vm.expectRevert(ChainVault.InvalidTokenAddress.selector);

        vault.depositToken(address(0), 1 ether);
    }

    function test_ReentrantTokenDepositIsBlocked() public {
        ReentrantToken token = new ReentrantToken();

        token.setVault(vault);

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 100 ether);
        vault.depositToken(address(token), 10 ether);
        vm.stopPrank();

        assertTrue(token.reentryBlocked());
        assertEq(token.balanceOf(address(vault)), 10 ether);
    }

    function test_ReentrantTokenWithdrawalIsBlocked() public {
        ReentrantToken token = new ReentrantToken();

        token.setVault(vault);

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 100 ether);
        vault.depositToken(address(token), 10 ether);
        vm.stopPrank();

        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), 5 ether);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vault.executeTokenWithdrawal(address(token));

        assertTrue(token.withdrawReentryBlocked());
        assertEq(token.balanceOf(owner), 5 ether);
        assertEq(token.balanceOf(address(vault)), 5 ether);
    }

    function testFuzz_AnyoneCanDepositETH(uint96 amount) public {
        vm.assume(amount > 0);

        vm.deal(depositor, amount);

        vm.prank(depositor);
        vault.depositETH{value: amount}();

        assertEq(address(vault).balance, amount);
    }

    function testFuzz_AnyoneCanDepositToken(uint96 amount) public {
        vm.assume(amount > 0);

        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, amount);

        vm.startPrank(depositor);
        token.approve(address(vault), amount);
        vault.depositToken(address(token), amount);
        vm.stopPrank();

        assertEq(token.balanceOf(address(vault)), amount);
        assertEq(token.balanceOf(depositor), 0);
    }

    function testFuzz_OwnerCanWithdrawToken(uint96 amount) public {
        vm.assume(amount > 0);

        ERC20Mock token = new ERC20Mock();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, amount);

        vm.startPrank(depositor);
        token.approve(address(vault), amount);
        vault.depositToken(address(token), amount);
        vm.stopPrank();

        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), amount);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vault.executeTokenWithdrawal(address(token));

        assertEq(token.balanceOf(owner), amount);
        assertEq(token.balanceOf(address(vault)), 0);
    }

    function testFuzz_OwnerCanWithdrawETH(uint96 amount) public {
        vm.assume(amount > 0);

        vm.deal(depositor, amount);

        vm.prank(depositor);
        vault.depositETH{value: amount}();

        vm.prank(owner);
        vault.requestETHWithdrawal(amount);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vault.executeETHWithdrawal();

        assertEq(address(vault).balance, 0);
        assertEq(owner.balance, amount);
    }

    function test_MaliciousBalanceTokenCannotFakeWithdrawal() public {
        MaliciousBalanceToken token = new MaliciousBalanceToken();

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        token.mint(depositor, 100 ether);

        vm.startPrank(depositor);
        token.approve(address(vault), 50 ether);
        vault.depositToken(address(token), 50 ether);
        vm.stopPrank();

        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), 50 ether);

        token.setLieAboutBalance(true);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vm.expectRevert(ChainVault.InsufficientBalance.selector);
        vault.executeTokenWithdrawal(address(token));

        token.setLieAboutBalance(false);

        assertEq(token.balanceOf(address(vault)), 50 ether);
        assertEq(token.balanceOf(owner), 0);

        (uint256 amount,) = vault.pendingWithdrawals(address(token));
        assertEq(amount, 50 ether);
    }

    // ---------------------------------------------------------------
    // Guardian role
    // ---------------------------------------------------------------

    function test_GuardianIsSetInConstructor() public view {
        assertEq(vault.guardian(), guardian);
    }

    function test_ZeroAddressGuardianReverts() public {
        vm.expectRevert(ChainVault.InvalidGuardian.selector);
        new ChainVault(owner, address(0));
    }

    function test_GuardianCannotBeOwnerAtDeploy() public {
        vm.expectRevert(ChainVault.InvalidGuardian.selector);
        new ChainVault(owner, owner);
    }

    function test_GuardianCanPauseVault() public {
        vm.prank(guardian);
        vault.pause();

        assertTrue(vault.paused());
    }

    function test_GuardianCannotUnpauseVault() public {
        vm.prank(guardian);
        vault.pause();

        vm.prank(guardian);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, guardian));
        vault.unpause();

        assertTrue(vault.paused());
    }

    function test_GuardianCanCancelETHWithdrawal() public {
        vm.deal(address(vault), 1 ether);

        vm.prank(owner);
        vault.requestETHWithdrawal(1 ether);

        vm.prank(guardian);
        vault.cancelETHWithdrawal();

        (, uint256 executableAt) = vault.pendingWithdrawals(address(0));
        assertEq(executableAt, 0);

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vm.expectRevert(ChainVault.NoPendingWithdrawal.selector);
        vault.executeETHWithdrawal();

        assertEq(address(vault).balance, 1 ether);
    }

    function test_GuardianCanCancelTokenWithdrawal() public {
        ERC20Mock token = new ERC20Mock();
        token.mint(address(vault), 100 ether);

        vm.prank(owner);
        vault.requestTokenWithdrawal(address(token), 100 ether);

        vm.prank(guardian);
        vault.cancelTokenWithdrawal(address(token));

        vm.warp(block.timestamp + vault.WITHDRAWAL_DELAY());

        vm.prank(owner);
        vm.expectRevert(ChainVault.NoPendingWithdrawal.selector);
        vault.executeTokenWithdrawal(address(token));

        assertEq(token.balanceOf(address(vault)), 100 ether);
    }

    function test_StrangerCannotCancelWithdrawals() public {
        vm.deal(address(vault), 1 ether);

        vm.prank(owner);
        vault.requestETHWithdrawal(1 ether);

        vm.prank(attacker);
        vm.expectRevert(ChainVault.NotOwnerOrGuardian.selector);
        vault.cancelETHWithdrawal();
    }

    function test_GuardianCannotMoveFunds() public {
        vm.deal(address(vault), 1 ether);

        vm.startPrank(guardian);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, guardian));
        vault.requestETHWithdrawal(1 ether);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, guardian));
        vault.executeETHWithdrawal();

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, guardian));
        vault.transferOwnership(guardian);

        vm.stopPrank();

        assertEq(address(vault).balance, 1 ether);
    }

    // ---------------------------------------------------------------
    // Timelocked ownership transfer
    // ---------------------------------------------------------------

    function test_OwnershipCannotBeAcceptedBeforeDelay() public {
        address newOwner = makeAddr("newOwner");

        vm.prank(owner);
        vault.transferOwnership(newOwner);

        vm.warp(block.timestamp + vault.OWNERSHIP_TRANSFER_DELAY() - 1);

        vm.prank(newOwner);
        vm.expectRevert(ChainVault.TimelockNotExpired.selector);
        vault.acceptOwnership();

        assertEq(vault.owner(), owner);
    }

    function test_OwnershipAcceptedAtExactDelayBoundary() public {
        address newOwner = makeAddr("newOwner");

        vm.prank(owner);
        vault.transferOwnership(newOwner);

        vm.warp(block.timestamp + vault.OWNERSHIP_TRANSFER_DELAY());

        vm.prank(newOwner);
        vault.acceptOwnership();

        assertEq(vault.owner(), newOwner);
        assertEq(vault.ownershipTransferExecutableAt(), 0);
    }

    function test_GuardianCanCancelOwnershipTransfer() public {
        address newOwner = makeAddr("newOwner");

        vm.prank(owner);
        vault.transferOwnership(newOwner);

        vm.prank(guardian);
        vault.cancelOwnershipTransfer();

        vm.warp(block.timestamp + vault.OWNERSHIP_TRANSFER_DELAY());

        vm.prank(newOwner);
        vm.expectRevert(ChainVault.NoPendingOwnershipTransfer.selector);
        vault.acceptOwnership();

        assertEq(vault.owner(), owner);
    }

    function test_StrangerCannotCancelOwnershipTransfer() public {
        vm.prank(owner);
        vault.transferOwnership(makeAddr("newOwner"));

        vm.prank(attacker);
        vm.expectRevert(ChainVault.NotGuardian.selector);
        vault.cancelOwnershipTransfer();
    }

    function test_CannotTransferOwnershipToGuardian() public {
        vm.prank(owner);
        vm.expectRevert(ChainVault.InvalidNewOwner.selector);
        vault.transferOwnership(guardian);
    }

    function test_NewTransferRestartsOwnershipDelay() public {
        address firstOwner = makeAddr("firstOwner");
        address secondOwner = makeAddr("secondOwner");

        vm.prank(owner);
        vault.transferOwnership(firstOwner);

        vm.warp(block.timestamp + 23 hours);

        vm.prank(owner);
        vault.transferOwnership(secondOwner);

        vm.warp(block.timestamp + 1 hours);

        vm.prank(secondOwner);
        vm.expectRevert(ChainVault.TimelockNotExpired.selector);
        vault.acceptOwnership();
    }

    // ---------------------------------------------------------------
    // Guardian changes
    // ---------------------------------------------------------------

    function test_OwnerCanChangeGuardianAfterDelay() public {
        address newGuardian = makeAddr("newGuardian");

        vm.prank(owner);
        vault.proposeGuardian(newGuardian);

        vm.warp(block.timestamp + vault.GUARDIAN_CHANGE_DELAY() - 1);

        vm.prank(owner);
        vm.expectRevert(ChainVault.TimelockNotExpired.selector);
        vault.executeGuardianChange();

        vm.warp(block.timestamp + 1);

        vm.prank(owner);
        vault.executeGuardianChange();

        assertEq(vault.guardian(), newGuardian);
        assertEq(vault.pendingGuardian(), address(0));
        assertEq(vault.guardianChangeExecutableAt(), 0);
    }

    function test_GuardianCanVetoGuardianChange() public {
        vm.prank(owner);
        vault.proposeGuardian(makeAddr("newGuardian"));

        vm.prank(guardian);
        vault.cancelGuardianChange();

        vm.warp(block.timestamp + vault.GUARDIAN_CHANGE_DELAY());

        vm.prank(owner);
        vm.expectRevert(ChainVault.NoPendingGuardianChange.selector);
        vault.executeGuardianChange();

        assertEq(vault.guardian(), guardian);
    }

    function test_CannotProposeSecondGuardianChangeWhilePending() public {
        vm.startPrank(owner);
        vault.proposeGuardian(makeAddr("newGuardian"));

        vm.expectRevert(ChainVault.GuardianChangeAlreadyPending.selector);
        vault.proposeGuardian(makeAddr("otherGuardian"));
        vm.stopPrank();
    }

    function test_InvalidGuardianProposalsRevert() public {
        vm.startPrank(owner);

        vm.expectRevert(ChainVault.InvalidGuardian.selector);
        vault.proposeGuardian(address(0));

        vm.expectRevert(ChainVault.InvalidGuardian.selector);
        vault.proposeGuardian(owner);

        vm.expectRevert(ChainVault.InvalidGuardian.selector);
        vault.proposeGuardian(guardian);

        vm.stopPrank();
    }

    function test_NonOwnerCannotProposeGuardian() public {
        vm.prank(guardian);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, guardian));
        vault.proposeGuardian(makeAddr("newGuardian"));
    }

    function test_GuardianCanRotateOwnKey() public {
        address newGuardian = makeAddr("newGuardian");

        vm.prank(owner);
        vault.proposeGuardian(makeAddr("ownerPick"));

        vm.prank(guardian);
        vault.transferGuardian(newGuardian);

        assertEq(vault.guardian(), newGuardian);
        assertEq(vault.guardianChangeExecutableAt(), 0);

        vm.prank(guardian);
        vm.expectRevert(ChainVault.NotOwnerOrGuardian.selector);
        vault.pause();
    }

    function test_StrangerCannotTransferGuardian() public {
        vm.prank(attacker);
        vm.expectRevert(ChainVault.NotGuardian.selector);
        vault.transferGuardian(attacker);
    }

    function test_GuardianCannotTransferRoleToOwner() public {
        vm.prank(guardian);
        vm.expectRevert(ChainVault.InvalidGuardian.selector);
        vault.transferGuardian(owner);
    }

    // ---------------------------------------------------------------
    // Stolen owner key: guardian blocks every path to the funds
    // ---------------------------------------------------------------

    function test_GuardianBlocksStolenOwnerKey() public {
        vm.deal(address(vault), 10 ether);
        address thief = makeAddr("thief");

        // The thief holds the owner key and tries all three routes.
        vm.startPrank(owner);
        vault.requestETHWithdrawal(10 ether);
        vault.proposeGuardian(thief);
        vault.transferOwnership(thief);
        vm.stopPrank();

        // The guardian sees the events and cancels each one.
        vm.startPrank(guardian);
        vault.cancelETHWithdrawal();
        vault.cancelGuardianChange();
        vault.cancelOwnershipTransfer();
        vm.stopPrank();

        vm.warp(block.timestamp + 24 hours);

        vm.prank(owner);
        vm.expectRevert(ChainVault.NoPendingWithdrawal.selector);
        vault.executeETHWithdrawal();

        vm.prank(owner);
        vm.expectRevert(ChainVault.NoPendingGuardianChange.selector);
        vault.executeGuardianChange();

        vm.prank(thief);
        vm.expectRevert(ChainVault.NoPendingOwnershipTransfer.selector);
        vault.acceptOwnership();

        assertEq(address(vault).balance, 10 ether);
        assertEq(vault.owner(), owner);
        assertEq(vault.guardian(), guardian);
    }
}

contract ReentrantToken is ERC20 {
    ChainVault public vault;
    bool public reentryBlocked;
    bool public withdrawReentryBlocked;

    constructor() ERC20("Reentrant Token", "RTK") {}

    function setVault(ChainVault _vault) external {
        vault = _vault;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);

        if (to == address(vault) && address(vault) != address(0)) {
            (bool success,) = address(vault).call(abi.encodeCall(ChainVault.depositToken, (address(this), 1)));

            reentryBlocked = !success;
        }

        if (from == address(vault) && address(vault) != address(0)) {
            (bool success,) = address(vault).call(abi.encodeCall(ChainVault.executeTokenWithdrawal, (address(this))));

            withdrawReentryBlocked = !success;
        }
    }
}

contract FeeOnTransferToken is ERC20 {
    constructor() ERC20("Fee Token", "FEE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;

            super._update(from, to, value - fee);
            super._update(from, address(0), fee);
        } else {
            super._update(from, to, value);
        }
    }
}

contract FalseReturnToken is ERC20 {
    constructor() ERC20("False Return Token", "FALSE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function transferFrom(address, address, uint256) public pure override returns (bool) {
        return false;
    }
}

contract MaliciousBalanceToken is ERC20 {
    bool public lieAboutBalance;

    constructor() ERC20("Malicious Balance Token", "MBT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setLieAboutBalance(bool value) external {
        lieAboutBalance = value;
    }

    function balanceOf(address account) public view override returns (uint256) {
        if (lieAboutBalance) {
            return 0;
        }

        return super.balanceOf(account);
    }
}

contract ReentrantOwner {
    ChainVault public vault;
    bool public reentryBlocked;
    uint256 public attempts;

    function setVault(ChainVault _vault) external {
        vault = _vault;
    }

    function attack() external {
        vault.requestETHWithdrawal(1 ether);

        // Simulate the 24-hour timelock.
        // The test must advance time before execution.
    }

    function executeAttack() external {
        vault.executeETHWithdrawal();
    }

    receive() external payable {
        attempts++;

        (bool success,) = address(vault).call(abi.encodeCall(ChainVault.executeETHWithdrawal, ()));

        reentryBlocked = !success;
    }
}
