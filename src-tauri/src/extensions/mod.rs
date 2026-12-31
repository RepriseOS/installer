pub(crate) mod carts;
pub(crate) mod catalog;
pub(crate) mod eject;
pub(crate) mod firmware;
#[cfg(any(target_os = "macos", test))]
mod fskit;
pub(crate) mod games;
mod mounts;
pub(crate) mod package;
mod startup;
mod storage;

use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Mutex};

type Result<T> = std::result::Result<T, String>;
const MAX_PACKAGE: usize = 16 * 1024 * 1024;
static EDIT: Mutex<()> = Mutex::new(());

fn word(data: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(data.get(i..i + 4)?.try_into().ok()?))
}

/// The catalog's "major.minor" form of an RVX API word.
fn api_text(api: u32) -> String {
    format!("{}.{}", api >> 16, api & 0xffff)
}

/// The APIs at which the core's package layout changed: rv_row and
/// rv_menu_entry grew in 1.86 and rv_pane in 1.89, rv_pane_extra changed in
/// 1.92, rv_menu_entry's caption_setting moved to rv_pane in 1.93, and
/// rv_setting grew available in 1.95, captions in 1.96 and label_text and
/// caption_text in 1.97, rv_gfx's card lost its height in 1.100, rv_screen grew
/// settled in 1.101, 2.0 calls the core's services as imports, rv_ui_set_colors
/// reads 14 colour roles in 2.1, rv_descriptor grew indicators in 2.4, the
/// manifest grew the repository in 2.5, and every descriptor text became a
/// text id in 2.12. A core loads packages an SDK at or above the last entry at
/// or below its own API packed.
const LAYOUT_APIS: [u32; 14] = [
    0x10056, 0x10059, 0x1005c, 0x1005d, 0x1005f, 0x10060, 0x10061, 0x10064, 0x10065, 0x20000,
    0x20001, 0x20004, 0x20005, 0x2000c,
];

/// The lowest header SDK a core at `api` loads, when it refuses older ones.
pub(crate) fn sdk_floor(api: u32) -> Option<u32> {
    LAYOUT_APIS
        .into_iter()
        .rev()
        .find(|&floor| api >= floor && api >> 16 == floor >> 16)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    model: String,
    model_number: Option<String>,
    #[serde(skip)]
    retired_theme_packs: bool,
    eject_reboot: bool,
    repriseos: String,
    revision: Option<String>,
    api: Option<String>,
    firmware_id: Option<String>,
    /// The lowest SDK the firmware loads packages from, when it refuses older ones.
    sdk_floor: Option<String>,
}

impl DeviceInfo {
    fn reprise_firmware(&self) -> bool {
        self.repriseos == "Development"
            || semver::Version::parse(&self.repriseos)
                .is_ok_and(|v| v.cmp_precedence(&semver::Version::new(0, 4, 0)).is_gt())
    }

    fn allows(&self, pkg: &package::Package) -> bool {
        let dev = self.repriseos == "Development";
        if !dev
            && !semver::Version::parse(&self.repriseos)
                .is_ok_and(|v| v.cmp_precedence(&semver::Version::new(0, 3, 2)).is_gt())
        {
            return false;
        }
        match (&self.api, &self.firmware_id) {
            (Some(api), Some(target)) => {
                let Some((major, minor)) = api.split_once('.') else {
                    return false;
                };
                let (Ok(major), Ok(minor)) = (major.parse::<u32>(), minor.parse::<u32>()) else {
                    return false;
                };
                major == pkg.minimum >> 16
                    && minor >= (pkg.minimum & 0xffff)
                    && sdk_floor(major << 16 | minor).is_none_or(|floor| pkg.sdk >= floor)
                    && u32::from_str_radix(target, 16) == Ok(pkg.target)
            }
            _ => dev,
        }
    }
}

#[derive(Serialize, Debug)]
pub struct Installed {
    #[serde(skip_serializing_if = "Option::is_none")]
    enabled: Option<bool>,
    sha256: String,
    id: String,
    name: String,
    version: String,
    requires: Vec<String>,
    #[serde(skip)]
    path: PathBuf,
    library: bool,
    /// The package's minimum API and target firmware, in catalog form.
    api: String,
    firmware_id: String,
    /// The SDK that packed it, in catalog form.
    sdk: String,
}

#[derive(Serialize)]
pub struct Snapshot {
    token: String,
    device: DeviceInfo,
    installed: Vec<Installed>,
    games: Vec<games::InstalledGame>,
    apps: Vec<games::InstalledGame>,
    carts: Vec<carts::InstalledCart>,
    unrecognized: Vec<String>,
}

struct Mount {
    root: PathBuf,
    token: String,
    device: DeviceInfo,
}

#[derive(Deserialize)]
pub struct WritePackage {
    id: String,
    version: String,
    sha256: String,
    data: Vec<u8>,
}

#[derive(Serialize)]
pub struct DeviceRead {
    mounts: String,
    snapshot: Option<Snapshot>,
}

#[tauri::command]
pub async fn read_extension_device(known_mounts: Option<String>) -> Result<Option<DeviceRead>> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = EDIT.lock().map_err(|e| e.to_string())?;
        mounts::read_mounts(mounts::roots()?, known_mounts.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn write_extension(
    app: tauri::AppHandle,
    token: String,
    package: WritePackage,
) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = EDIT.lock().map_err(|e| e.to_string())?;
        use tauri::Manager;
        let store = catalog::Store::configured()
            .then(|| catalog::Store::new(app.path().app_cache_dir().map_err(|e| e.to_string())?))
            .transpose()?;
        storage::write(&mounts::selected(&token)?, package, store.as_ref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn remove_extension(token: String, id: String) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = EDIT.lock().map_err(|e| e.to_string())?;
        storage::remove(&mounts::selected(&token)?, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn set_extension_startup(token: String, id: String, enabled: bool) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = EDIT.lock().map_err(|e| e.to_string())?;
        startup::set(&mounts::selected(&token)?, &id, enabled)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mount_ipod() -> Result<()> {
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(|| {
        let _guard = EDIT.lock().map_err(|e| e.to_string())?;
        fskit::mount()
    })
    .await
    .map_err(|e| e.to_string())?;

    #[cfg(not(target_os = "macos"))]
    Err("Mounting is only available on macOS.".into())
}

#[cfg(test)]
pub(crate) mod tests;
