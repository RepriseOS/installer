# RepriseOS Installer

Desktop app for installing RepriseOS and managing extensions on an iPod classic.
It verifies the firmware, backs up NOR/SysCfg and installs RepriseOS and its bootloader.
All supported models use Apple firmware **2.0.5** as the base.

## Compatibility

- iPod Classic 6G, 6.5G and 7G.
- FAT32 or clean, case-insensitive HFS+ on a supported iPod disk layout.

## Install

Download RepriseOS Installer from [the website](https://repriseos.com/download/)
or [GitHub releases](https://github.com/RepriseOS/installer/releases).
Choose **Install or Update** and select **`iPod_38.2.0.5.ipsw`** for any
supported model, even if the iPod runs older Apple firmware.
**Stable** downloads the latest stable release. **Beta** includes prereleases.
Choose **Local package** to use a RepriseOS ZIP. Follow the DFU instructions in the app.

The installer matches extensions to the firmware. Prerelease firmware also accepts
beta extension releases. Returning to Stable can restore older compatible versions.
Custom extensions and those without a compatible release stay on disk.

On macOS, the installer keeps the system from moving the iPod out of DFU mode
while the DFU, checks and installation screens are shown: it sets the
`ignore-devices` user default of `AMPDevicesAgent` and `AMPDeviceDiscoveryAgent`
and puts the previous values back afterwards, or on the next start after a
crash. Other Apple devices are also ignored by those agents while it is set.
The installer requests the pause before the DFU guide appears. If the keys
cannot be set, the guide warns you and polling retries while detection continues.
If Finder shows a restore prompt, leave it open without clicking Restore,
then try DFU again.

## Uninstall

Choose **Uninstall** and follow the DFU instructions. The installer
restores Apple's bootloader and deletes RepriseOS, its extensions and their
settings; your music stays. Tick **Keep the RepriseOS files** to restore only the
bootloader and keep the Reprise folder for a later install. Cancelling is possible
until the file removal or the bootloader handoff starts; from there the run
completes, so the iPod never keeps the RepriseOS bootloader without its firmware
file.

## Apps & Extensions

Connect your iPod running RepriseOS and let the volume mount. Choose **Apps & Extensions**
to browse, install, update or remove extensions, apps and games. Apps and games require
the Homebrew extension. Follow the restart prompt in the sidebar after changing extensions.

## Development

Built with Tauri and React. Requires Node.js, pnpm, Rust, the Tauri platform
prerequisites, libusb, and pkg-config. Cargo fetches the shared Rust crates from
[RepriseOS](https://github.com/RepriseOS/repriseos), pinned in `Cargo.toml` and `Cargo.lock`.

```sh
pnpm install
pnpm tauri dev
```

## Build and check

```sh
pnpm tauri build
pnpm check
cargo test --manifest-path src-tauri/Cargo.toml -j 8
```

The About screen shows `COPYING` and `src-tauri/THIRD-PARTY-LICENSES`, which lists the licence of every third-party Rust crate and npm package the app ships, plus libusb and the Windows WebView2 loader. Regenerate it after changing dependencies. CI fails when it is stale or when `src-tauri/deny.toml` rejects a licence:

```sh
python3 scripts/third_party.py   # needs cargo-about 0.8.4 and pnpm install
cargo deny --manifest-path src-tauri/Cargo.toml --locked check licenses
```

## Support

♥ [Support on Ko-fi](https://ko-fi.com/lgreitis). Help fund my questionable iPod purchases.
