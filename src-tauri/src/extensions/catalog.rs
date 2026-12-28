//! Verified release history shared by mounted-disk management and USB installation.
mod cache;
#[cfg(test)]
mod tests;

use super::{package, sdk_floor, Result};
use semver::Version;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

pub(crate) use cache::Store;

const BASE: &str = "https://raw.githubusercontent.com/RepriseOS/extensions/catalog/";

pub(crate) use reprise_bundle::catalog::{api, Catalog, Release, Selection, Target};

pub(crate) fn validate_package(release: &Release, id: &str, data: &[u8]) -> Result<()> {
    if data.len() != release.package.size || reprise_bundle::sha256(data) != release.package.sha256
    {
        return Err(format!("{id}: package checksum or size mismatch"));
    }
    let pkg = package::parse(data)?;
    if pkg.id != id
        || pkg.version != release.version
        || pkg.requires != release.requires
        || pkg.library != release.library()
        || Some(pkg.minimum) != api(&release.api)
        || Some(pkg.sdk) != api(&release.rvx.sdk)
        || format!("{:08x}", pkg.target) != release.firmware_id
        || super::word(data, 32) != Some(release.rvx.manifest_version)
    {
        return Err(format!("{id}: package metadata differs from catalog"));
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    api: String,
    firmware_id: String,
    repriseos: String,
}

#[derive(Deserialize)]
pub struct CopyInfo {
    id: String,
    sha256: String,
}

// The pinned host library only selects the stable channel. Expand its in-memory
// view after signature verification, without changing the catalog on disk.
pub(crate) fn for_target(mut catalog: Catalog, target: Option<&Target>) -> Result<Catalog> {
    if target
        .and_then(|t| t.version.as_ref())
        .is_some_and(|v| !v.pre.is_empty())
    {
        for release in catalog.extensions.iter_mut().flat_map(|e| &mut e.releases) {
            if release.eligible() {
                continue;
            }
            let mut item = serde_json::to_value(&*release).map_err(|e| e.to_string())?;
            if item["channel"] == "beta" {
                item["channel"] = json!("stable");
                *release = serde_json::from_value(item).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(catalog)
}

fn target(api_text: &str, firmware: &str, version: &str) -> Result<Target> {
    let api = api(api_text).ok_or("Invalid device API")?;
    Ok(Target {
        api,
        floor: sdk_floor(api).unwrap_or_default(),
        firmware: u32::from_str_radix(firmware, 16).map_err(|_| "Invalid device firmware")?,
        version: if version == "Development" {
            None
        } else {
            Some(Version::parse(version).map_err(|e| e.to_string())?)
        },
    })
}

fn device_catalog(store: &Store, device: &super::DeviceInfo) -> Result<(Catalog, Option<Target>)> {
    let target = match (&device.api, &device.firmware_id) {
        (Some(api), Some(firmware)) => Some(target(api, firmware, &device.repriseos)?),
        _ if device.repriseos == "Development" => None,
        _ => return Err("Unknown RVX runtime".into()),
    };
    Ok((for_target(store.cached()?, target.as_ref())?, target))
}

pub(super) fn check_write(
    store: &Store,
    device: &super::DeviceInfo,
    installed: &[super::Installed],
    request: &super::WritePackage,
) -> Result<()> {
    let (catalog, target) = device_catalog(store, device)?;
    let ids = installed.iter().map(|copy| copy.id.clone()).collect();
    let selected = catalog.select(target.as_ref(), &ids);
    let release = selected
        .get(&request.id)
        .ok_or("Catalog or iPod changed, refresh extensions.")?;
    for id in &release.requires {
        if !installed
            .iter()
            .any(|copy| copy.id == *id && copy.sha256 == selected[id].package.sha256)
        {
            return Err(format!("Install the compatible {id} library first"));
        }
    }
    validate_package(release, &request.id, &request.data)
}

#[tauri::command]
pub async fn extension_catalog(
    app: AppHandle,
    device: Option<Device>,
    installed: Vec<CopyInfo>,
    cached: bool,
) -> Result<Option<Value>> {
    if !Store::configured() {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::new(app.path().app_cache_dir().map_err(|e| e.to_string())?)?;
        let catalog = if cached {
            store.cached()?
        } else {
            store.load()?.0
        };
        let target = device
            .map(|d| target(&d.api, &d.firmware_id, &d.repriseos))
            .transpose()?;
        let catalog = for_target(catalog, target.as_ref())?;
        let ids = installed.iter().map(|i| i.id.clone()).collect();
        let selected = catalog.select(target.as_ref(), &ids);
        let mut entries = Vec::new();
        for listing in &catalog.extensions {
            let id = &listing.id;
            let resolved = selected.get(id).copied();
            let Some(release) = resolved.or_else(|| listing.releases.iter().find(|r| r.eligible()))
            else {
                continue;
            };
            let mut item = json!(release);
            item.as_object_mut().unwrap().remove("channel");
            for (key, value) in &listing.fields {
                item[key] = value.clone();
            }
            if listing.fields.contains_key("replacement")
                && !catalog
                    .replacement(id)
                    .is_some_and(|next| selected.contains_key(next))
            {
                item.as_object_mut().unwrap().remove("deprecated");
                item.as_object_mut().unwrap().remove("replacement");
            }
            item["id"] = json!(id);
            item["sdk"] = json!(release.rvx.sdk);
            item["blocked"] = json!(resolved.is_none());
            let mut copies = installed.iter().filter(|i| &i.id == id);
            let copy = copies.next();
            let custom = copy.is_some_and(|copy| {
                catalog.identify(id, &copy.sha256).is_none() || copies.next().is_some()
            });
            item["replaceInstalled"] = json!(
                !custom
                    && resolved.is_some()
                    && copy.is_some_and(|c| c.sha256 != release.package.sha256)
            );
            item["custom"] = json!(custom);
            entries.push(item);
        }
        Ok(Some(json!({"schema_version":1,"extensions":entries})))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn extension_asset(
    token: String,
    app: AppHandle,
    id: String,
    sha256: String,
) -> Result<tauri::ipc::Response> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::new(app.path().app_cache_dir().map_err(|e| e.to_string())?)?;
        let mount = super::mounts::selected(&token)?;
        let (catalog, _) = device_catalog(&store, &mount.device)?;
        let release = catalog
            .identify(&id, &sha256)
            .filter(|r| r.eligible())
            .ok_or("Catalog changed, refresh extensions.")?;
        Ok(tauri::ipc::Response::new(store.package(&id, release)?))
    })
    .await
    .map_err(|e| e.to_string())?
}
