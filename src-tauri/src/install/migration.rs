use super::{transfer::Upload, Result};
use crate::extensions::package::{parse, Package};
use reprise_bundle::VerifiedBundle;
use reprise_device::{DiskExtension, ExtensionInventory, UploadOptions};
use std::collections::BTreeSet;

const PRIMARY: &str = "/Reprise/Extensions/";

// The core advertises its service API and firmware ID in the compiled recipe data.
pub(super) fn target(bundle: &VerifiedBundle) -> Result<(u32, u32)> {
    let data = bundle.file("osos", "data")?;
    crate::extensions::firmware::capabilities(data)
        .ok_or_else(|| "Firmware lacks an RVX capability record".into())
}

pub(super) struct Migration<'a> {
    pub files: Vec<Upload<'a>>,
    pub record: bool,
    pub offered: Option<u32>,
    /// Paths of the extensions to delete once `files` are on the disk.
    pub replaced: Vec<String>,
    pub check_extensions: bool,
    pub summary: Vec<String>,
}

fn compatible(sdk: u32, minimum: u32, target: u32, api: u32, firmware: u32) -> bool {
    target == firmware
        && sdk >> 16 == api >> 16
        && minimum >> 16 == api >> 16
        && minimum <= api
        && crate::extensions::sdk_floor(api).is_none_or(|floor| sdk >= floor)
}

pub(super) fn destination(id: &str, inventory: &ExtensionInventory) -> Result<(String, bool)> {
    let mut matches = inventory
        .files
        .iter()
        .filter(|f| f.id == id && f.path.starts_with(PRIMARY));
    if let Some(old) = matches.next() {
        let options = UploadOptions {
            destination: old.path.clone(),
            overwrite: true,
        };
        if matches.next().is_none() && options.validate().is_ok() {
            return Ok((old.path.clone(), true));
        }
    }
    for suffix in 0..=inventory.files.len() {
        let path = if suffix == 0 {
            format!("{PRIMARY}{id}.rvx")
        } else {
            format!("{PRIMARY}{id}-bundled-{suffix}.rvx")
        };
        if !inventory
            .files
            .iter()
            .any(|f| f.path.eq_ignore_ascii_case(&path))
        {
            return Ok((path, false));
        }
    }
    Err("No free filename for bundled extension".into())
}

pub(super) fn plan<'a>(
    bundle: &'a VerifiedBundle,
    inventory: Option<&ExtensionInventory>,
) -> Result<Migration<'a>> {
    let mut migration = Migration {
        files: vec![],
        summary: vec![],
        record: false,
        offered: None,
        replaced: vec![],
        check_extensions: false,
    };
    let Some(component) = bundle.manifest().components.get("extensions") else {
        return Ok(migration);
    };
    let inventory = inventory.ok_or("This firmware migration needs an extension inventory")?;
    let (api, firmware) = target(bundle)?;
    let allowed = |f: &DiskExtension| compatible(f.sdk, f.minimum, f.target, api, firmware);
    let mut defaults = Vec::new();
    let mut libraries = BTreeSet::new();
    for key in component.files.keys() {
        let data = bundle.file("extensions", key)?;
        let pkg: Package = parse(data)?;
        if pkg.id != key.replace('_', "-")
            || !compatible(pkg.sdk, pkg.minimum, pkg.target, api, firmware)
        {
            return Err(format!(
                "Bundled extension {key} is incompatible with the target firmware"
            )
            .into());
        }
        if pkg.library {
            libraries.insert(pkg.id.clone());
        }
        defaults.push((key, data, pkg));
    }
    for (_, _, pkg) in &defaults {
        for lib in &pkg.requires {
            if !libraries.contains(lib) {
                return Err(format!("{} requires missing library {lib}", pkg.id).into());
            }
        }
    }
    for old in &inventory.files {
        if old.id.is_empty() {
            migration.check_extensions = true;
            migration
                .summary
                .push(format!("Preserving unrecognized file {}", old.path));
        } else if !allowed(old)
            && (inventory.migrated || !defaults.iter().any(|(_, _, p)| p.id == old.id))
        {
            migration.check_extensions = true;
            migration.summary.push(format!(
                "Preserving {} (incompatible with target firmware)",
                old.path
            ));
        }
    }
    if inventory.migrated {
        migration
            .summary
            .push("Core extensions were already migrated.".into());
        return Ok(migration);
    }
    defaults.sort_by_key(|(_, _, pkg)| !pkg.library);
    for (key, data, pkg) in defaults {
        if inventory.files.iter().any(|f| f.id == pkg.id && allowed(f)) {
            migration
                .summary
                .push(format!("Keeping compatible {}", pkg.name));
            continue;
        }
        let (path, overwrite) = destination(&pkg.id, inventory)?;
        let verb = if overwrite { "Replacing" } else { "Installing" };
        migration
            .summary
            .push(format!("{verb} {} {} at {path}", pkg.name, pkg.version));
        migration.files.push(Upload {
            stage: "uploadExtensions",
            name: key,
            destination: path,
            overwrite,
            bytes: data,
        });
    }
    migration.record = true;
    Ok(migration)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    #[ignore = "requires REPRISE_TEST_PACKAGE with the bundled core RVXs"]
    fn upgrade_with_existing_extensions() {
        let zip = PathBuf::from(std::env::var_os("REPRISE_TEST_PACKAGE").unwrap());
        let bundle = VerifiedBundle::load_local_zip(&zip, env!("CARGO_PKG_VERSION")).unwrap();
        let mut inventory = ExtensionInventory::default();
        let fresh = plan(&bundle, Some(&inventory)).unwrap();
        assert_eq!(fresh.files.len(), 10);
        assert!(fresh.record);
        assert!(!fresh.check_extensions);
        assert_eq!(fresh.files[0].name, "dsp");
        let (api, target) = super::target(&bundle).unwrap();
        let file = |path: &str, id: &str, sdk| DiskExtension {
            version: None,
            sha256: None,
            path: path.into(),
            id: id.into(),
            sdk,
            minimum: sdk,
            target,
        };
        inventory.files = vec![
            file("/Revola/Extensions/renamed.rvx", "dsp", api),
            file("/Reprise/Extensions/My old EQ.rvx", "equalizer", 0x20001),
            file("/Reprise/Extensions/HOMEBREW.rvx", "", 0),
            file("/Reprise/Extensions/custom.rvx", "third-party", 0x20001),
        ];
        let migrated = plan(&bundle, Some(&inventory)).unwrap();
        assert_eq!(migrated.files.len(), 9);
        let eq = migrated
            .files
            .iter()
            .find(|f| f.name == "equalizer")
            .unwrap();
        assert!(eq.overwrite);
        assert_eq!(eq.destination, inventory.files[1].path);
        let hb = migrated
            .files
            .iter()
            .find(|f| f.name == "homebrew")
            .unwrap();
        assert!(!hb.overwrite);
        assert_eq!(hb.destination, "/Reprise/Extensions/homebrew-bundled-1.rvx");
        assert!(migrated.summary.iter().any(|s| s.contains("custom.rvx")));
        inventory.migrated = true;
        let repeat = plan(&bundle, Some(&inventory)).unwrap();
        assert!(!repeat.record);
        assert!(repeat.check_extensions);
        assert!(repeat.files.is_empty());
    }
}
