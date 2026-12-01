// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {CVTFaucet} from "../src/CVTFaucet.sol";
import {ChainVault} from "../src/ChainVault.sol";

contract CVTFaucetTest is Test {
    CVTFaucet internal token;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    event FaucetClaimed(address indexed account, uint256 amount);

    function setUp() public {
        token = new CVTFaucet();
    }

    function test_Metadata() public view {
        assertEq(token.name(), "ChainVault Test Token");
        assertEq(token.symbol(), "CVT");
        assertEq(token.decimals(), 18);
        assertEq(token.totalSupply(), 0);
    }

    function test_FirstClaimMintsFaucetAmount() public {
        vm.expectEmit(true, false, false, true, address(token));
        emit FaucetClaimed(alice, token.FAUCET_AMOUNT());

        vm.prank(alice);
        token.faucet();

        assertEq(token.balanceOf(alice), token.FAUCET_AMOUNT());
        assertEq(token.totalSupply(), token.FAUCET_AMOUNT());
        assertEq(token.lastClaimedAt(alice), block.timestamp);
    }

    function test_NextClaimAtIsZeroBeforeFirstClaim() public view {
        assertEq(token.nextClaimAt(alice), 0);
    }

    function test_SecondClaimWithinCooldownReverts() public {
        vm.prank(alice);
        token.faucet();

        uint256 availableAt = block.timestamp + token.FAUCET_COOLDOWN();
        vm.warp(availableAt - 1);

        vm.expectRevert(abi.encodeWithSelector(CVTFaucet.FaucetCooldown.selector, availableAt));
        vm.prank(alice);
        token.faucet();
    }

    function test_ClaimAgainAfterCooldown() public {
        vm.prank(alice);
        token.faucet();

        vm.warp(block.timestamp + token.FAUCET_COOLDOWN());

        vm.prank(alice);
        token.faucet();

        assertEq(token.balanceOf(alice), 2 * token.FAUCET_AMOUNT());
    }

    function test_CooldownIsPerAddress() public {
        vm.prank(alice);
        token.faucet();

        vm.prank(bob);
        token.faucet();

        assertEq(token.balanceOf(bob), token.FAUCET_AMOUNT());
    }

    function test_FaucetTokenWorksWithVault() public {
        address owner = makeAddr("owner");
        ChainVault vault = new ChainVault(owner, makeAddr("guardian"));

        vm.prank(owner);
        vault.setTokenAllowed(address(token), true);

        vm.startPrank(alice);
        token.faucet();
        token.approve(address(vault), 40 ether);
        vault.depositToken(address(token), 40 ether);
        vm.stopPrank();

        assertEq(vault.tokenBalance(address(token)), 40 ether);
        assertEq(token.balanceOf(alice), 60 ether);
    }

    function testFuzz_ClaimTiming(uint256 wait) public {
        wait = bound(wait, 0, 3 * token.FAUCET_COOLDOWN());

        vm.prank(alice);
        token.faucet();
        vm.warp(block.timestamp + wait);

        if (wait < token.FAUCET_COOLDOWN()) {
            vm.expectRevert();
            vm.prank(alice);
            token.faucet();
        } else {
            vm.prank(alice);
            token.faucet();
            assertEq(token.balanceOf(alice), 2 * token.FAUCET_AMOUNT());
        }
    }
}
