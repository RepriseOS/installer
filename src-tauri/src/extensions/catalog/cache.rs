use super::{Catalog, Release, Result, BASE};
use ed25519_dalek::VerifyingKey;
use reprise_bundle::catalog::public_key;
use reqwest::blocking::Client;
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

const KEY: Option<&str> = option_env!("CATALOG_PUBLIC_KEY");
const INDEX: &str = "catalog-v2.json";
const MAX_INDEX: usize = 8 * 1024 * 1024;
static REFRESH: Mutex<()> = Mutex::new(());

pub(crate) struct Store {
    pub(super) root: PathBuf,
    pub(super) key: VerifyingKey,
    pub(super) client: Client,
}

fn save(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
    tmp.write_all(data)?;
    tmp.persist(path)?;
    Ok(())
}

fn read(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take(limit as u64 + 1).read_to_end(&mut data))
        .map_err(|e| e.to_string())?;
    if data.len() > limit {
        return Err("Oversized cached extension data".into());
    }
    Ok(data)
}

impl Store {
    pub fn configured() -> bool {
        KEY.is_some_and(|s| !s.trim().is_empty())
    }

    pub fn new(cache: PathBuf) -> Result<Self> {
        let key = public_key(
            KEY.ok_or("This installer has no catalog signing key. Update RepriseOS Installer.")?,
        )?;
        let root = cache.join("extensions-v2");
        fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self { root, key, client })
    }

    fn fetch(&self, name: &str, limit: usize) -> Result<Vec<u8>> {
        let response = self
            .client
            .get(format!("{BASE}{name}"))
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|e| e.to_string())?;
        let mut bytes = Vec::new();
        response
            .take(limit as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() > limit {
            return Err("Oversized extension download".into());
        }
        Ok(bytes)
    }

    pub fn cached(&self) -> Result<Catalog> {
        Catalog::verified(
            &self.key,
            &read(&self.root.join("signed-index"), MAX_INDEX + 64)?,
        )
    }

    pub(crate) fn accept(&self, bytes: &[u8]) -> Result<Catalog> {
        let catalog = Catalog::verified(&self.key, bytes)?;
        let path = self.root.join("signed-index");
        if let Ok(old) = read(&path, MAX_INDEX + 64) {
            if let Ok(previous) = Catalog::verified(&self.key, &old) {
                if old == bytes {
                    return Ok(catalog);
                }
                if previous.revision >= catalog.revision {
                    return Err("Stale or conflicting catalog revision".into());
                }
            }
        }
        save(&path, bytes).map_err(|e| e.to_string())?;
        Ok(catalog)
    }

    pub fn load(&self) -> Result<(Catalog, bool)> {
        let _lock = REFRESH.lock().map_err(|e| e.to_string())?;
        let refresh = || {
            let mut bytes = self.fetch("catalog-v2.json.sig", 64)?;
            bytes.extend(self.fetch(INDEX, MAX_INDEX)?);
            self.accept(&bytes)
        };
        match refresh().or_else(|_| refresh()) {
            Ok(c) => Ok((c, false)),
            Err(e) => self
                .cached()
                .map(|c| (c, true))
                .map_err(|_| format!("Cannot verify extension catalog. {e}")),
        }
    }

    pub fn package(&self, id: &str, release: &Release) -> Result<Vec<u8>> {
        let asset = &release.package;
        let path = self.root.join(&asset.sha256);
        if let Ok(data) = read(&path, asset.size) {
            if super::validate_package(release, id, &data).is_ok() {
                return Ok(data);
            }
        }
        let download = || {
            let data = self.fetch(&asset.url, asset.size)?;
            super::validate_package(release, id, &data)?;
            save(&path, &data).map_err(|e| e.to_string())?;
            Ok::<_, String>(data)
        };
        download().or_else(|_| download())
    }
}
