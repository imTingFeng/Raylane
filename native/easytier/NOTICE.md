# Third-Party Subprocess Notice — EasyTier (`easytier-core`)

CoByte Desktop optionally bundles an unmodified `easytier-core` executable (`v2.6.4`) under
`resources/easytier/` as an isolated external helper process for zero-configuration user-space
(`--no-tun --use-smoltcp`) P2P NAT traversal with automatic fallback to CoByte Relay.

- **Upstream project**: <https://github.com/EasyTier/EasyTier>
- **Pinned release**: `v2.6.4` (<https://github.com/EasyTier/EasyTier/releases/tag/v2.6.4>)
- **Upstream source code**: <https://github.com/EasyTier/EasyTier/tree/v2.6.4>
- **License**: GNU Lesser General Public License v3.0 (`LGPL-3.0-only`), see
  <https://github.com/EasyTier/EasyTier/blob/v2.6.4/LICENSE>.

## Separation & Replacement

CoByte itself remains licensed under the [MIT License](../../LICENSE). CoByte does **not**
statically or dynamically link against EasyTier libraries; it invokes `easytier-core` strictly at
arm's length as a separate operating-system process communicating over standard loopback TCP
port-forwarding sockets.

Users may inspect, replace, upgrade, or disable the `easytier-core` executable at any time:

- Replace the binary in `<CoByte Install Directory>/resources/easytier/easytier-core` (or
  `easytier-core.exe` on Windows), or point `COBYTE_EASYTIER_BINARY_PATH` to any compatible
  `easytier-core` build compiled from the upstream LGPL-3.0 source repository;
- Set `COBYTE_DISABLE_MANAGED_EASYTIER=1` or disable Direct LAN / P2P mode in CoByte Remote
  Gateway settings to run exclusively over CoByte Relay without launching `easytier-core`.
