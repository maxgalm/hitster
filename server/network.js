// Everything that depends on WHERE the server runs lives in this file:
// who may connect, and which address phones should open. Hosting on a cloud VM
// later means replacing these two functions; the rest of the server stays as is.
import { BlockList, isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";

const plain = (address = "") => address.replace(/^::ffff:/i, "").replace(/%.*$/, "");

// True when the address belongs to a network this laptop is directly part of.
// Read fresh each time, because the laptop may change Wi-Fi while running.
export function mayConnect(address, interfaces = networkInterfaces()) {
  const ip = plain(address);
  if (!ip) return false;
  const local = new BlockList();
  for (const { address: own, cidr, family } of Object.values(interfaces).flat()) {
    if (cidr) local.addSubnet(plain(own), Number(cidr.split("/")[1]), family.toLowerCase());
  }
  return local.check(ip, isIPv4(ip) ? "ipv4" : "ipv6");
}

export function serverUrl(port, interfaces = networkInterfaces()) {
  const isHome = (ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  const all = Object.entries(interfaces)
    .flatMap(([name, list]) => list.map((i) => ({ name, ...i })))
    .filter((i) => i.family === "IPv4" && !i.internal && isHome(i.address))
    // en0, wlan0, eth0 ... before virtual adapters such as bridge100 or utun3.
    .sort((a, b) => /^(en|wl|eth|wi-fi)/i.test(b.name) - /^(en|wl|eth|wi-fi)/i.test(a.name));
  return `http://${process.env.LAN_IP || all[0]?.address || "localhost"}:${port}`;
}
