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
    /// The generation of defaults this install offers, when the disk has an older one.
    offered: Option<u32>,
    warn: bool,
    summary: Vec<String>,
}

impl Prepared {
    pub fn uploads(&self) -> Migration<'_> {
        Migration {
            record: self.record,
            offered: self.offered,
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
    /// Defaults that joined after those this disk was offered.
    added: Vec<String>,
    generation: u32,
}

impl<'a> Plan<'a> {
    /// The next update offers the new defaults again when one cannot be added now.
    fn postpone(&self, id: &str, prepared: &mut Prepared) {
        let present = self.inventory.files.iter().any(|f| f.id == id);
        if self.inventory.migrated && !present && self.added.iter().any(|new| new == id) {
            prepared.offered = None;
        }
    }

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
        roots.extend(self.added.iter().cloned());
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
                Err(e) => {
                    self.postpone(&id, prepared);
                    prepared.warn(e);
                }
            }
        }
        let mut out: Vec<_> = planned
            .into_iter()
            .map(|(id, (r, required))| (id, r, required))
            .collect();
        // Updates of installed extensions come before new ones when space is short.
        let new = |id: &str| !self.inventory.files.iter().any(|f| f.id == id);
        out.sort_by_key(|(id, r, required)| (!required, !r.library(), new(id)));
        Ok(out)
    }

    fn prepare(
        &self,
        available: u64,
        mut fetch: impl FnMut(&str, &Release) -> Result<Vec<u8>>,
    ) -> Result<Prepared> {
        let mut result = Prepared {
            record: !self.inventory.migrated,
            offered: (self.generation > self.inventory.offered.max(1)).then_some(self.generation),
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
                    self.postpone(&id, &mut result);
                    result.warn(format!("Skipping {id}. {e}"));
                    failed.insert(id);
                }
            }
        }
        if self.inventory.migrated && result.offered.is_none() {
            // None of them stays without the receipt: the next update would bring back
            // one that was removed in between.
            let waits = |id: &str| {
                self.added.iter().any(|new| new == id)
                    && !self.inventory.files.iter().any(|f| f.id == id)
            };
            result.files.retain(|f| !waits(&f.id));
            result
                .summary
                .retain(|line| !line.split(' ').next().is_some_and(waits));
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
        added: if inventory.migrated {
            policy.since(inventory.offered).cloned().collect()
        } else {
            Vec::new()
        },
        generation: policy.generation(),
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
    use serde_json::json;
    use std::{env, fs, path::PathBuf};

    const API: u32 = 0x2003f;

    fn package(id: &str) -> Vec<u8> {
        crate::extensions::tests::package_bytes(id, "1.0.0", API)
    }

    /// Four extensions, all of them defaults. The last two joined in generation 2.
    fn catalog() -> Catalog {
        let extensions: Vec<_> = ["one", "two", "three", "four"]
            .map(|id| {
                let data = package(id);
                let sha = reprise_bundle::sha256(&data);
                json!({"id":id,"releases":[{"version":"1.0.0",
                    "package":{"size":data.len(),"sha256":sha,"url":""},
                    "status":"available","channel":"stable","api":"2.63",
                    "firmware_id":"660eb6ff","category":"system","requires":[],
                    "rvx":{"sdk":"2.63","manifest_version":5,"imports":{},"exports":[]}}]})
            })
            .into();
        serde_json::from_value(json!({"schema_version":2,"revision":1,"extensions":extensions}))
            .unwrap()
    }

    fn installed(id: &str) -> DiskExtension {
        DiskExtension {
            path: format!("/Reprise/Extensions/{id}.rvx"),
            id: id.into(),
            sdk: API,
            minimum: API,
            target: 0x660eb6ff,
            version: Some("1.0.0".into()),
            sha256: Some(reprise_bundle::sha256(&package(id))),
        }
    }

    /// Runs an install of generation 2 and returns the files it adds and what it prepared.
    fn install(
        offered: u32,
        files: &[&str],
        available: u64,
        offline: Option<&str>,
    ) -> Result<(Vec<String>, Prepared)> {
        let catalog = catalog();
        let inventory = ExtensionInventory {
            migrated: offered > 0,
            offered,
            files: files.iter().map(|id| installed(id)).collect(),
        };
        let defaults = ["one", "two", "three", "four"].map(String::from);
        let plan = Plan {
            inventory: &inventory,
            catalog: &catalog,
            selected: catalog.select(None, &BTreeSet::new()),
            defaults: &defaults,
            added: if offered == 1 {
                defaults[2..].into()
            } else {
                vec![]
            },
            generation: 2,
        };
        let prepared = plan.prepare(available, |id, _| match offline {
            Some(missing) if missing == id => Err("offline".into()),
            _ => Ok(package(id)),
        })?;
        let mut names: Vec<_> = prepared.files.iter().map(|f| f.id.clone()).collect();
        names.sort();
        Ok((names, prepared))
    }

    const SPACE: u64 = 10_000_000;

    #[test]
    fn first_setup_adds_every_default() {
        let (names, prepared) = install(0, &[], SPACE, None).unwrap();
        assert_eq!(names, ["four", "one", "three", "two"]);
        assert!(prepared.record && prepared.offered == Some(2) && !prepared.warn);
        assert!(install(0, &[], SPACE, Some("four")).is_err());
    }

    #[test]
    fn update_adds_only_new_defaults() {
        // "two" was removed by the user.
        let (names, prepared) = install(1, &["one"], SPACE, None).unwrap();
        assert_eq!(names, ["four", "three"]);
        assert!(!prepared.record && prepared.offered == Some(2) && !prepared.warn);
        // One of them is there already.
        let (names, prepared) = install(1, &["one", "three"], SPACE, None).unwrap();
        assert_eq!(names, ["four"]);
        assert_eq!(prepared.offered, Some(2));
    }

    #[test]
    fn repeated_update_adds_nothing() {
        // "four" was removed after the update that added it.
        let (names, prepared) = install(2, &["one", "three"], SPACE, None).unwrap();
        assert!(names.is_empty());
        assert!(!prepared.record && prepared.offered.is_none() && !prepared.warn);
    }

    #[test]
    fn new_default_that_fails_is_offered_again() {
        let (names, prepared) = install(1, &["one"], SPACE, Some("three")).unwrap();
        assert!(names.is_empty() && !prepared.summary.iter().any(|s| s.starts_with("four")));
        assert!(prepared.offered.is_none() && prepared.warn);
        // Room for one of the two.
        let (names, prepared) = install(1, &["one"], 65536, None).unwrap();
        assert!(names.is_empty());
        assert!(prepared.offered.is_none() && prepared.warn);
    }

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
        assert_eq!(bundle.manifest().minimum_installer_version, "0.6.0");
        assert!(!bundle.manifest().components.contains_key("extensions"));
        let policy = bundle.extension_defaults().unwrap();
        let target = policy.target(&bundle.manifest().version).unwrap();
        let defaults = policy.defaults;
        assert_eq!(defaults.len(), 11);
        assert!(defaults
            .iter()
            .all(|id| id != "dsp" && id != "playback-queue"));
        let fresh = ExtensionInventory::default();
        let mut plan = Plan {
            inventory: &fresh,
            catalog: &catalog,
            selected: catalog.select(Some(&target), &BTreeSet::new()),
            defaults: &defaults,
            added: vec![],
            generation: 1,
        };
        let read = |id: &str, r: &Release| -> Result<Vec<u8>> {
            let file = root.join(format!("assets/{id}/{}/{id}.rvx", r.package.sha256));
            Ok(fs::read(file)?)
        };
        let prepared = plan.prepare(10000000, read).unwrap();
        let migration = prepared.uploads();
        assert!(migration.record);
        assert_eq!(migration.files.len(), 12);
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
            offered: 1,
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
                added: vec![],
                generation: 1,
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
