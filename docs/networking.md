# Networking, privacy and remote access

Nightlight is made for your home network first: add your cameras, watch them from any device at home, and keep everything on your own hardware. This page covers how to put the container on your network, how to watch from away from home, and what connects to the outside world. (Under the hood, MediaMTX turns each camera's RTSP stream into WebRTC for low delay and HLS for compatibility, and the Node/Express backend manages the streams and keeps your data locally.)

## Networking modes

Bundled Tailscale 1.104.5 uses userspace networking and needs the container to have its own address through bridge, ipvlan or macvlan; host networking is refused. It opens separate automatic IPv4 and IPv6 UDP ports. Logged out, it opens only UDP; connected, it also opens one TCP listener on a random wildcard port that accepted no outside connection: a LAN connect scan of ports 1024-65535 found only port 4000 open (measured 2026-11-04). The network check ignores that daemon-owned socket by inode, still counts every other qualifying TCP listener on `127.0.0.1` or a wildcard, ignores Docker DNS on `127.0.0.11`, and cannot detect UDP-only loopback services in a shared namespace. No router port forward is needed for Tailscale because Tailscale's DERP relays can carry connections when a direct path is unavailable (a phone reaching a test server through a relay played live video on 2026-11-03; not yet re-tested with this image). HTTPS Serve answered 200 with a valid certificate without an approval link when the tailnet already had HTTPS enabled (measured 2026-11-04); after a node rename, enable HTTPS again because the Serve entry stays under the old name. Nightlight adds the vetted 100.x address to MediaMTX's WebRTC host list. Low latency viewing over the tailnet worked from a phone on cellular with the router's UDP forward closed, on one staging install and one phone: the MediaMTX log showed the remote candidate as `127.0.0.1`, which is how tailnet forwarding presents (measured 2026-11-04). Long sessions, relayed-only (DERP) paths and other devices are not yet tested. This is not a released feature.

Signing in to Tailscale adds a WebRTC candidate on the next 15-second poll and briefly disconnects Low latency viewers once; cameras and recordings continue. Later address changes wait for zero Low latency viewers, or an admin can use **Apply now**. A failed update retries after 30 seconds, doubling to at most 10 minutes. These intervals are fixed. The tailnet candidate uses the same UDP port as the LAN candidate, without a router forward. A specific-host `MTX_WEBRTCLOCALUDPADDRESS` bind (including the hosted demo's) leaves no UDP listener on `127.0.0.1`, so the tailnet candidate cannot work with that bind.

Nightlight needs its own routable IP on your LAN so WebRTC has no NAT/ICE trouble: MediaMTX advertises that IP to browsers. There are two supported ways to provide one:

- **Host networking (the default, and the simplest).** The container shares the host's IP (`--network host`, or `<Network>host</Network>` in the Unraid template). There's nothing to configure; it's what the quick start and the template use. The trade-off is that it binds its ports (4000, plus MediaMTX's) directly on the host, which clashes if something else there already uses them.
- **A dedicated LAN IP (ipvlan / macvlan).** Put the container on a Docker `ipvlan` or `macvlan` network so it gets its **own** address on your LAN, separate from the host. Nightlight detects the container's IP and has MediaMTX advertise it, so WebRTC works on the LAN with **no extra configuration** (no `PUBLIC_HOST` needed for local viewing). Use this to avoid host-mode port conflicts, or just to keep the app on a tidy fixed IP of its own.
  - **On Unraid:** create a custom Docker network on your NIC (for example `br0`, or a VLAN like `br0.10`), then set the container template's **Network Type** to that network and give it a fixed IP.
  - **macvlan caveat:** with plain `macvlan`, the **host itself usually can't reach the container** (a Linux kernel limitation). That matters if your reverse proxy (for example SWAG) runs on the same host. Use **`ipvlan`**, or add a macvlan shim interface, so the host can reach it.

| | Host networking | ipvlan | macvlan |
|---|---|---|---|
| Setup | None, it's the default | Custom Docker network + fixed IP | Custom Docker network + fixed IP |
| Port collisions with other containers | Possible: shares the host's ports | None: has its own IP | None: has its own IP |
| Host itself can reach the container | Yes (it *is* the host) | Yes | **No** (Linux kernel limitation); use ipvlan instead if a reverse proxy runs on the host |
| Multiple instances on one host | Awkward: only one can hold port 4000 | Easy: each gets its own IP | Easy: each gets its own IP |

For web and video, only the app port and WebRTC media UDP port are meant to be reachable. The media server's other listeners are off or bound to its internal loopback address (`127.0.0.2`); RTSP uses TCP only, with no UDP media ports.

Either way, the app is served on port **4000** (change it with the `PORT` environment variable if you need to). The bundled Tailscale HTTPS Serve control requires port 4000. For **remote / internet** access, see [Remote / internet access](remote-access.md#remote--internet-access-watching-from-outside-your-home-network); that part is the same in both modes.

### Running more than one instance (e.g. staging + production)

Two copies on one host is easiest with the **dedicated LAN IP** mode: give each its own IP and they can keep the same internal ports without clashing (host networking can't, because two host-mode containers would both try to grab port 4000). Set a different `PORT` on an instance if you'd rather change its HTTP port instead.

Watching **both remotely in Low latency (WebRTC)** takes one extra step, because each instance's WebRTC media needs its own UDP port forwarded **1:1**. The port a browser must reach has to match the port MediaMTX advertises, so a router that *remaps* the port breaks WebRTC:

1. Give each instance a **distinct WebRTC UDP port**: leave one at the default `8189` and set the other with the `WEBRTC_UDP_PORT` setting (a bare number between 1 and 65535, **no colon**; blank = `8189`), for example `WEBRTC_UDP_PORT=8190`. On Unraid it is the **WebRTC UDP Port** field in the container's advanced view. An invalid value is ignored with a warning in the log, and `8189` is used. (The raw MediaMTX override `MTX_WEBRTCLOCALUDPADDRESS` still works for a bind address a bare port cannot express, and wins if both are set, but you should not need it.)
2. **Forward each 1:1** on your router: external UDP `8189` → instance A's `8189`, external UDP `8190` → instance B's `8190` (same number in and out).
3. Set `PUBLIC_HOST` (your public IP or DDNS) on **both**.
4. Put each behind its **own subdomain** in SWAG (for example `nursery.example.com`, `nursery-dev.example.com`). The HTTP and the WebRTC signalling both ride 443, so the only per-instance forwards are those two UDP media ports.

**Compatibility (HLS)** needs none of this. It's all HTTP over 443, so both instances work remotely with no extra port forwarding.

## Finding your server automatically

Nightlight announces itself on your home network (mDNS, the same way printers and smart speakers are found), so a phone can find it without anyone typing an address. The Android and iPhone apps use it: tap **Look for my Nightlight** on the setup screen and pick your server from the list ([how it works](mobile.md#finding-your-server-and-when-its-address-changes)). It is on by default.

Whether a phone can hear it depends on how the container is networked:

| How the container is networked | Can a phone find it? |
|---|---|
| Host networking (the default) | Yes, from the same network as the server |
| Its own LAN address (ipvlan or macvlan) | Yes, from that network |
| Docker's default bridge network | **No**: the announcement stays inside Docker. Enter the address instead |
| Phone on a different VLAN or subnet | Only if your router passes mDNS between them (often called an mDNS reflector or repeater). Most home routers don't |

These were measured on one Unraid server with a PC and a phone. Wi-Fi with client isolation, guest networks and some mesh systems may block it too. The server can't tell whether anyone can hear it, so its log says it is announcing either way. In testing, a PC took between 5 seconds and just over a minute to find it.

Finding [cameras](cameras.md#finding-cameras) follows the same multicast rules in the other direction. Nightlight can browse mDNS and send ONVIF WS-Discovery probes only where that traffic reaches the cameras. Docker's default bridge does not expose LAN multicast; another VLAN needs a router that relays mDNS, while WS-Discovery usually stays on one network segment. Camera searches run only when an admin starts one (the setup guide starts one when its camera step opens).

Finding [ESPHome devices](esphome.md#finding-devices) also browses mDNS. It needs the same LAN multicast reachability or an mDNS relay across VLANs; Docker's default bridge will not expose those announcements. An admin starts the search on the ESPHome settings screen.

**`MDNS_ANNOUNCE`** turns it on or off. Default: on (unset or blank). `false`, `0`, `no` or `off`, in any case, turn it off, and then nothing listens on UDP port 5353 at all. Any other value leaves it on and logs a warning. It is read at start, so restart the container after changing it.

**What is announced.** Anyone on your network can see:

- the service type `_nightlight._tcp` and the port Nightlight listens on;
- a random server id, made once and kept in the database, so a restored backup keeps it;
- a name made from the start of that id, such as `Nightlight-1a2b3c4d`. The machine's own host name is not announced;
- the IPv4 address of every network interface the container can see. With host networking that includes Docker's internal addresses; a phone is expected to try each one.

The name a phone will show is your **App name** (Settings → General), which it reads from `/api/health`. Like the sign-in screen, that is visible without signing in, so don't use a child's name or your family name there. `/api/health` answers with the same id, the app name and `"ok": true`, and never the version. If you have set [`CUSTOM_URL`](remote-access.md#custom_url--your-own-address-for-the-phone-apps) it also answers with that address as `address` (unset by default, and then the key is absent), so the phone app's search can show your domain on the server's card instead of an IP address. It is your public address, so it is visible without signing in too; a Tailscale name is never included.

Known limits:

- **Changed network interfaces need a restart.** The announcement keeps the addresses the server started with.
- **Two servers started from one copy of the database share an id**, so only one of them is announced and the other logs a warning about 10 seconds after it starts. A way to give a copy its own identity is planned. Nothing relies on the id for security yet.
- **If UDP port 5353 can't be used**, the server logs one warning and carries on. Everything else works, and you can always connect by address.

## Watching away from home

Don't expose Nightlight directly to the public internet without understanding authentication, HTTPS and network restrictions. A VPN is often the simplest way to reach your home network securely.

If you use a reverse proxy such as SWAG, use HTTPS and set `TRUST_PROXY` to the address your proxy connects from, for proxies you control only. The default, `loopback`, trusts only a proxy on the same host, so a proxy that reaches Nightlight by its LAN IP is not trusted until you set it. Details: [`TRUST_PROXY`](remote-access.md#trust_proxy--telling-nightlight-your-real-client-addresses).

To let the phone apps learn your own HTTPS address and use it for alert links, set `CUSTOM_URL` after configuring DNS and your reverse proxy. It is blank (off) by default and does not configure either service. See [`CUSTOM_URL`](remote-access.md#custom_url--your-own-address-for-the-phone-apps).

While a tunnel daemon is attached, Nightlight ignores forwarded addresses from loopback connections.

To watch **low-latency** video away from home:

1. Put Nightlight behind HTTPS, for example with a reverse proxy such as SWAG.
2. Set `PUBLIC_HOST` to your public IP or a DDNS name. It must **not** be a Cloudflare-proxied (orange cloud) name, because that proxy carries only HTTP(S), never the UDP video. Use a DNS-only record.
3. Forward UDP port 8189 (or your `WEBRTC_UDP_PORT`: a bare port number from 1 to 65535, blank means 8189) on your router to the server, with the same number in and out. A router that remaps the external port to a different internal one breaks the advertised connection.

**Compatibility (HLS)** mode needs no extra forwarding; it travels over HTTP(S) but generally has higher latency.

Low-latency video can still need a reachable UDP port even when the website itself loads fine through HTTPS. On iPhone and iPad, background audio works in low-latency mode only. More: [remote access](remote-access.md#remote--internet-access-watching-from-outside-your-home-network).

## What connects to the outside

**Settings → Remote access** itself contacts nothing outside your network; the server only looks up the host names you entered in `PUBLIC_HOST` through DNS. **Test from this device** makes the same connection as live video from your device to your Nightlight server, including contact with the configured STUN server when STUN is enabled. It does not use an external reachability service.

**STUN.** By default the browser and MediaMTX use Google's `stun.l.google.com:19302` to work out a public address for WebRTC. Google can see public IP and connection-timing metadata; it does **not** relay your video (it isn't a TURN server). On your own network STUN isn't needed. Set `STUN_SERVERS` to an empty value to switch it off, or point it at a server you control. HLS compatibility playback never uses STUN.

**Push notifications.** If you enable a notification provider, those messages go through that provider's service. See [notifications](notifications.md).

## Data security

Nightlight stores camera credentials and notification tokens in its local database. Protect the data directory and your backups. The default permissions are restrictive, but filesystem behaviour varies by host; see [operations](operations.md).

This page is an overview, not a security audit. Read [SECURITY.md](../SECURITY.md) before reporting a vulnerability.
