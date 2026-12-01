// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";
import {CVTFaucet} from "../src/CVTFaucet.sol";

contract DeployCVTFaucet is Script {
    function run() external returns (CVTFaucet) {
        vm.startBroadcast();

        CVTFaucet token = new CVTFaucet();

        vm.stopBroadcast();

        return token;
    }
}
