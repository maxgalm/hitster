import test from "node:test";
import assert from "node:assert/strict";
import { mayConnect, serverUrl } from "../server/network.js";

const interfaces = {
  lo0: [{ address: "127.0.0.1", cidr: "127.0.0.1/8", family: "IPv4", internal: true }],
  bridge100: [{ address: "192.168.64.1", cidr: "192.168.64.1/24", family: "IPv4", internal: false }],
  en0: [
    { address: "192.168.1.20", cidr: "192.168.1.20/24", family: "IPv4", internal: false },
    { address: "2001:db8:1:2::20", cidr: "2001:db8:1:2::20/64", family: "IPv6", internal: false },
  ],
};

test("only devices in the laptop's own networks may connect", () => {
  for (const ip of ["192.168.1.77", "::ffff:192.168.1.77", "127.0.0.1", "2001:db8:1:2::99"]) assert.equal(mayConnect(ip, interfaces), true, ip);
  for (const ip of ["192.168.2.77", "8.8.8.8", "::ffff:8.8.8.8", "10.0.0.5", "2001:db8:1:3::99", "", undefined]) assert.equal(mayConnect(ip, interfaces), false, String(ip));
});

test("phones get the Wi-Fi address, not a virtual adapter", () => {
  assert.equal(serverUrl(8080, interfaces), "http://192.168.1.20:8080");
});
