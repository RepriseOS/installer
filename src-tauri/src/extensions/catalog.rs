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
            .map(|d| -> Result<_> {
                let api = api(&d.api).ok_or("Invalid device API")?;
                Ok(Target {
                    api,
                    floor: sdk_floor(api).unwrap_or_default(),
                    firmware: u32::from_str_radix(&d.firmware_id, 16)
                        .map_err(|_| "Invalid device firmware")?,
                    version: if d.repriseos == "Development" {
                        None
                    } else {
                        Some(Version::parse(&d.repriseos).map_err(|e| e.to_string())?)
                    },
                })
            })
            .transpose()?;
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
            for (key, value) in &listing.fields {
                item[key] = value.clone();
            }
            item["id"] = json!(id);
            item["sdk"] = json!(release.rvx.sdk);
            item["blocked"] = json!(resolved.is_none());
            let mut copies = installed.iter().filter(|i| &i.id == id);
            let custom = copies.next().is_some_and(|copy| {
                catalog.identify(id, &copy.sha256).is_none() || copies.next().is_some()
            });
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
    app: AppHandle,
    id: String,
    sha256: String,
) -> Result<tauri::ipc::Response> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::new(app.path().app_cache_dir().map_err(|e| e.to_string())?)?;
        let catalog = store.cached()?;
        let r = catalog
            .identify(&id, &sha256)
            .filter(|r| r.eligible())
            .ok_or("Catalog changed, refresh extensions.")?;
        Ok(tauri::ipc::Response::new(store.package(&id, r)?))
    })
    .await
    .map_err(|e| e.to_string())?
}
