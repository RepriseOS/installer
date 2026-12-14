//! Resolve only the extensions needed for this disk, before any write.
use super::{
    job::Job,
    migration::{destination, Migration},
    transfer::Upload,
    Result,
};
use crate::extensions::catalog::{Catalog, Release, Selection, Store};
use reprise_bundle::{assembly, VerifiedBundle};
use reprise_device::{ExtensionInventory, StorageReport};
use semver::Version;
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};

struct File {
    id: String,
    path: String,
    overwrite: bool,
    bytes: Vec<u8>,
}

#[derive(Default)]
pub(super) struct Prepared {
    files: Vec<File>,
    record: bool,
    warn: bool,
    summary: Vec<String>,
}

impl Prepared {
    pub fn uploads(&self) -> Migration<'_> {
        Migration {
            record: self.record,
            summary: self.summary.clone(),
            check_extensions: self.warn,
            files: self
                .files
                .iter()
                .map(|f| Upload {
                    stage: "uploadExtensions",
                    name: &f.id,
                    destination: f.path.clone(),
                    overwrite: f.overwrite,
                    bytes: &f.bytes,
                })
                .collect(),
        }
    }

    fn warn(&mut self, message: String) {
        self.warn = true;
        self.summary.push(message);
    }
}

struct Plan<'a> {
    selected: Selection<'a>,
    catalog: &'a Catalog,
    inventory: &'a ExtensionInventory,
    defaults: &'a [String],
}

impl<'a> Plan<'a> {
    fn candidate(&self, id: &str) -> std::result::Result<Option<&'a Release>, String> {
        let mut copies = self.inventory.files.iter().filter(|f| f.id == id);
        let installed = copies.next();
        let wanted = self.selected.get(id).copied();
        if let Some(copy) = installed {
            if copies.next().is_some() || !copy.path.starts_with("/Reprise/Extensions/") {
                return Err(format!("Preserving duplicate or legacy extension {id}"));
            }
            let known = copy
                .sha256
                .as_deref()
                .and_then(|sha| self.catalog.identify(id, sha));
            let Some(current) = known.filter(|r| copy.version.as_ref() == Some(&r.version)) else {
                return Err(format!("Preserving custom or unrecognized {id}"));
            };
            if let Some(next) = wanted {
                if next.package.sha256 == current.package.sha256 {
                    return Ok(None);
                }
                if Version::parse(&next.version).unwrap()
                    <= Version::parse(&current.version).unwrap()
                {
                    return Err(format!("Preserving newer {id} {}", current.version));
                }
            }
        }
        let release = wanted.ok_or_else(|| format!("No compatible release for {id}"))?;
        for file in &self.inventory.files {
            if self
                .catalog
                .identify(&file.id, file.sha256.as_deref().unwrap_or_default())
                .is_some_and(|r| r.conflicts(id))
            {
                return Err(format!("{id} conflicts with installed {}", file.id));
            }
        }
        Ok(Some(release))
    }

    fn resolve(&self, prepared: &mut Prepared) -> Result<Vec<(String, &'a Release, bool)>> {
        let mut planned: BTreeMap<String, (&Release, bool)> = BTreeMap::new();
        let mut roots = BTreeSet::new();
        if !self.inventory.migrated {
            roots.extend(self.defaults.iter().cloned());
        }
        for f in &self.inventory.files {
            if f.id.is_empty() {
                prepared.warn(format!("Preserving unrecognized file {}", f.path));
            } else {
                roots.insert(f.id.clone());
            }
        }
        for id in roots {
            let present = self.inventory.files.iter().any(|f| f.id == id);
            let required = !self.inventory.migrated && self.defaults.contains(&id) && !present;
            let group = (|| -> std::result::Result<Vec<_>, String> {
                let candidate = self.candidate(&id)?;
                let release = self.selected[&id];
                let mut group = Vec::new();
                for dep in &release.requires {
                    if let Some(lib) = self.candidate(dep)? {
                        group.push((dep.clone(), lib));
                    }
                }
                if let Some(r) = candidate {
                    group.push((id.clone(), r));
                }
                for (key, r) in &group {
                    if group.iter().any(|(other, _)| r.conflicts(other)) {
                        return Err(format!("Conflicting dependency for {id}"));
                    }
                    if planned
                        .iter()
                        .any(|(other, (s, _))| s.conflicts(key) || r.conflicts(other))
                    {
                        return Err(format!("Conflicting extension {key}"));
                    }
                }
                Ok(group)
            })();
            match group {
                Ok(group) => {
                    for (key, r) in group {
                        planned
                            .entry(key)
                            .and_modify(|p| p.1 |= required)
                            .or_insert((r, required));
                    }
                }
                Err(e) if required => {
                    return Err(format!("Cannot install default {id}. {e}").into())
                }
                Err(e) => prepared.warn(e),
            }
        }
        let mut out: Vec<_> = planned
            .into_iter()
            .map(|(id, (r, required))| (id, r, required))
            .collect();
        out.sort_by_key(|(_, r, required)| (!required, !r.library()));
        Ok(out)
    }

    fn prepare(
        &self,
        available: u64,
        mut fetch: impl FnMut(&str, &Release) -> Result<Vec<u8>>,
    ) -> Result<Prepared> {
        let mut result = Prepared {
            record: !self.inventory.migrated,
            ..Default::default()
        };
        let mut remaining = available;
        let mut slots = 200usize.saturating_sub(self.inventory.files.len());
        let mut failed = BTreeSet::new();
        for (id, release, required) in self.resolve(&mut result)? {
            let (path, overwrite) = destination(&id, self.inventory)?;
            let replacing = self.inventory.files.iter().any(|f| f.id == id);
            let reserve = (release.package.size as u64).next_multiple_of(65536);
            let reason = if replacing && !overwrite {
                Some(format!("Cannot safely replace {id}"))
            } else if release.requires.iter().any(|lib| failed.contains(lib)) {
                Some(format!("Skipping {id} because a library download failed"))
            } else if !overwrite && slots == 0 {
                Some(format!(
                    "Adding {id} exceeds the 200-extension inventory limit"
                ))
            } else if reserve > remaining {
                Some(format!("Insufficient free space for {id}"))
            } else {
                None
            };
            let data = match reason {
                Some(e) => Err(e.into()),
                None => fetch(&id, release),
            };
            match data {
                Ok(bytes) => {
                    crate::extensions::catalog::validate_package(release, &id, &bytes)?;
                    remaining -= reserve;
                    if !overwrite {
                        slots -= 1;
                    }
                    result.summary.push(format!(
                        "{} {} ({}) at {path}",
                        id, release.version, release.package.sha256
                    ));
                    result.files.push(File {
                        id,
                        path,
                        overwrite,
                        bytes,
                    });
                }
                Err(e) if required => {
                    return Err(format!("Cannot prepare default {id}. {e}").into())
                }
                Err(e) => {
                    result.warn(format!("Skipping {id}. {e}"));
                    failed.insert(id);
                }
            }
        }
        Ok(result)
    }
}

pub(super) fn prepare(
    bundle: &VerifiedBundle,
    storage: &StorageReport,
    cache: &Path,
    job: &mut Job<'_>,
) -> Result<Prepared> {
    job.stage("resolveExtensions", "Checking extension updates")?;
    let inventory = storage
        .extensions
        .as_ref()
        .ok_or("Missing extension inventory")?;
    let policy = bundle.extension_defaults()?;
    let target = policy.target(&bundle.manifest().version)?;
    let loaded = Store::new(cache.to_owned()).and_then(|store| {
        store
            .load()
            .map(|(catalog, cached)| (store, catalog, cached))
    });
    let (store, catalog, cached) = match loaded {
        Ok(v) => v,
        Err(e) if inventory.migrated => {
            let mut result = Prepared::default();
            result.warn(format!("Extensions unchanged. {e}"));
            return Ok(result);
        }
        Err(e) => return Err(e.into()),
    };
    job.log(format!(
        "Extension catalog revision {} (cached={cached})",
        catalog.revision
    ));
    let ids = inventory.files.iter().map(|f| f.id.clone()).collect();
    let plan = Plan {
        inventory,
        catalog: &catalog,
        selected: catalog.select(Some(&target), &ids),
        defaults: &policy.defaults,
    };
    if !inventory.migrated && inventory.files.is_empty() {
        policy.required(&plan.selected)?;
    }
    let available = storage
        .free_bytes
        .saturating_sub(u64::from(assembly::disk_bytes(bundle)?) + 3 * 65536);
    let result = plan.prepare(available, |id, release| {
        job.stage(
            "downloadExtensions",
            &format!("Downloading and verifying {id} {}", release.version),
        )?;
        Ok(store.package(id, release)?)
    })?;
    job.check()?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use reprise_device::DiskExtension;
    use std::{env, fs, path::PathBuf};

    #[test]
    #[ignore = "requires a signed local catalog with the current default extensions"]
    fn fresh_update_custom_and_interrupted() {
        let root = PathBuf::from(env::var("REPRISE_CATALOG_FIXTURE").unwrap());
        let temp = tempfile::tempdir().unwrap();
        let store = Store::new(temp.path().to_owned()).unwrap();
        let mut bytes = fs::read(root.join("catalog-v2.json.sig")).unwrap();
        bytes.extend(fs::read(root.join("catalog-v2.json")).unwrap());
        let catalog = store.accept(&bytes).unwrap();
        let zip = PathBuf::from(env::var_os("REPRISE_TEST_PACKAGE").unwrap());
        assert!(VerifiedBundle::load_local_zip(&zip, "0.3.4").is_err());
        let bundle = VerifiedBundle::load_local_zip(&zip, env!("CARGO_PKG_VERSION")).unwrap();
        assert_eq!(bundle.manifest().minimum_installer_version, "0.4.0");
        assert!(!bundle.manifest().components.contains_key("extensions"));
        let policy = bundle.extension_defaults().unwrap();
        let target = policy.target(&bundle.manifest().version).unwrap();
        let defaults = policy.defaults;
        assert_eq!(defaults.len(), 8);
        assert!(defaults
            .iter()
            .all(|id| id != "dsp" && id != "playback-queue"));
        let fresh = ExtensionInventory::default();
        let mut plan = Plan {
            inventory: &fresh,
            catalog: &catalog,
            selected: catalog.select(Some(&target), &BTreeSet::new()),
            defaults: &defaults,
        };
        let read = |id: &str, r: &Release| -> Result<Vec<u8>> {
            let file = root.join(format!("assets/{id}/{}/{id}.rvx", r.package.sha256));
            Ok(fs::read(file)?)
        };
        let prepared = plan.prepare(10000000, read).unwrap();
        let migration = prepared.uploads();
        assert!(migration.record);
        assert_eq!(migration.files.len(), 9);
        assert_eq!(migration.files[0].name, "dsp");
        assert!(!migration.files.iter().any(|f| f.name == "playback-queue"));
        assert!(plan.prepare(12, read).is_err());
        assert!(plan
            .prepare(10000000, |_, _| Err("interrupted".into()))
            .is_err());
        if let Some(dir) = env::var_os("REPRISE_TEST_PLAN_DIR") {
            for f in &migration.files {
                fs::write(Path::new(&dir).join(format!("{}.rvx", f.name)), f.bytes).unwrap();
            }
        }
        let mut disk = ExtensionInventory {
            migrated: true,
            files: vec![],
        };
        for id in ["appearance", "homebrew", "playback-queue"] {
            let r = plan.selected[id];
            disk.files.push(DiskExtension {
                path: format!("/Reprise/Extensions/{id}.rvx"),
                id: id.into(),
                sdk: target.api,
                minimum: target.floor,
                target: target.firmware,
                version: Some(r.version.clone()),
                sha256: Some(r.package.sha256.clone()),
            });
        }
        disk.files[1].sha256 = Some("custom".into());
        plan.inventory = &disk;
        let repeat = plan
            .prepare(10000000, |_, _| panic!("no downloads"))
            .unwrap();
        assert!(repeat.files.is_empty() && !repeat.record && repeat.warn);
        assert!(repeat.summary.iter().any(|s| s.contains("custom")));
        if let Some(old) = env::var_os("REPRISE_TEST_PREVIOUS_RVX") {
            let data = fs::read(old).unwrap();
            let pkg = crate::extensions::package::parse(&data).unwrap();
            assert_eq!(pkg.id, "appearance");
            let mut older = disk;
            older.files[0].sha256 = Some(reprise_bundle::sha256(&data));
            older.files[0].version = Some(pkg.version);
            let plan = Plan {
                inventory: &older,
                catalog: &catalog,
                selected: catalog.select(Some(&target), &BTreeSet::new()),
                defaults: &defaults,
            };
            let update = plan.prepare(10000000, read).unwrap();
            assert_eq!(update.files.len(), 1);
            assert_eq!(update.files[0].id, "appearance");
            assert!(update.files[0].overwrite);
            let offline = plan
                .prepare(10000000, |_, _| Err("offline".into()))
                .unwrap();
            assert!(offline.files.is_empty() && offline.warn && !offline.record);
        }
    }
}
