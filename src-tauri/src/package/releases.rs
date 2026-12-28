use serde::Deserialize;
use std::time::Duration;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    published_at: Option<String>,
    assets: Vec<ReleaseAsset>,
}

#[derive(Deserialize)]
struct ReleaseAsset {
    name: String,
    browser_download_url: String,
}

fn newest_manifest(
    releases: Vec<Release>,
    target: &str,
    include_prereleases: bool,
) -> Result<String, String> {
    let release = releases
        .into_iter()
        .filter(|release| !release.draft && release.published_at.is_some())
        .filter_map(|release| {
            let preview = release.tag_name.strip_prefix("preview/");
            let tag = preview.unwrap_or(&release.tag_name);
            let version = semver::Version::parse(tag.strip_prefix('v')?).ok()?;
            if preview.is_some() && (!release.prerelease || version.pre.is_empty()) {
                return None;
            }
            if !include_prereleases && (release.prerelease || !version.pre.is_empty()) {
                return None;
            }
            Some((version, release))
        })
        .max_by(|(a, _), (b, _)| a.cmp_precedence(b))
        .map(|(_, release)| release)
        .ok_or("No RepriseOS release is available on this channel. Choose another channel or a local package.")?;
    let name = format!("{target}-manifest.json");
    release
        .assets
        .into_iter()
        .find(|asset| asset.name == name)
        .map(|asset| asset.browser_download_url)
        .ok_or_else(|| "The latest RepriseOS release doesn’t include a compatible firmware package. Choose a local package to continue.".into())
}

pub(super) fn latest_manifest_url(
    target: &str,
    include_prereleases: bool,
) -> Result<String, String> {
    let client = reqwest::blocking::Client::builder()
        .user_agent(concat!("repriseos-installer/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let mut releases = Vec::new();
    for page in 1.. {
        let response = client
            .get("https://api.github.com/repos/RepriseOS/repriseos/releases")
            .header("Accept", "application/vnd.github+json")
            .query(&[("per_page", 100), ("page", page)])
            .send()
            .and_then(reqwest::blocking::Response::error_for_status)
            .map_err(|e| format!("Could not check RepriseOS releases: {e}"))?;
        let batch: Vec<Release> = serde_json::from_reader(response).map_err(|e| e.to_string())?;
        let last_page = batch.len() < 100;
        releases.extend(batch);
        if last_page {
            break;
        }
    }
    newest_manifest(releases, target, include_prereleases)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn release(tag: &str, prerelease: bool) -> serde_json::Value {
        json!({
            "tag_name": tag,
            "draft": false,
            "prerelease": prerelease,
            "published_at": "2026-09-25T00:00:00Z",
            "assets": [{
                "name": "classic-manifest.json",
                "browser_download_url": format!("https://example.com/{tag}/classic-manifest.json")
            }]
        })
    }

    fn select(releases: serde_json::Value, include_prereleases: bool) -> Result<String, String> {
        newest_manifest(
            serde_json::from_value(releases).unwrap(),
            "classic",
            include_prereleases,
        )
    }

    #[test]
    fn stable_excludes_both_github_and_semver_prereleases() {
        let releases = json!([
            release("v0.5.5", false),
            release("v0.6.0-beta.1", false),
            release("v0.6.0", true),
        ]);
        assert_eq!(
            select(releases, false).unwrap(),
            "https://example.com/v0.5.5/classic-manifest.json"
        );
        assert!(select(json!([release("v0.6.0-beta.1", true)]), false).is_err());
    }

    #[test]
    fn preview_tags_require_both_a_prerelease_flag_and_suffix() {
        let releases = json!([
            release("v0.5.5", false),
            release("preview/v0.6.0-beta.1", true),
            release("preview/v0.6.0-beta.2", false),
            release("preview/v0.6.0", true),
        ]);
        assert!(select(releases.clone(), false)
            .unwrap()
            .contains("/v0.5.5/"));
        assert!(select(releases, true)
            .unwrap()
            .contains("/preview/v0.6.0-beta.1/"));
    }

    #[test]
    fn beta_uses_semver_including_newer_stable_releases() {
        let mut patch = release("v0.5.6", false);
        patch["published_at"] = json!("2026-09-26T00:00:00Z");
        let releases = json!([
            release("v0.6.0-beta.10", true),
            release("v0.6.0-beta.2", true),
            patch,
        ]);
        assert_eq!(
            select(releases, true).unwrap(),
            "https://example.com/v0.6.0-beta.10/classic-manifest.json"
        );
        let releases = json!([release("v0.6.0", false), release("v0.6.0-beta.10", true)]);
        assert_eq!(
            select(releases, true).unwrap(),
            "https://example.com/v0.6.0/classic-manifest.json"
        );
    }

    #[test]
    fn neither_channel_selects_drafts_unpublished_or_non_firmware_tags() {
        let mut draft = release("v0.8.0", false);
        draft["draft"] = json!(true);
        let mut unpublished = release("v0.7.0", false);
        unpublished["published_at"] = json!(null);
        for beta in [false, true] {
            assert!(select(
                json!([draft, unpublished, release("sdk/v1.82.0", false)]),
                beta
            )
            .is_err());
        }
    }

    #[test]
    fn does_not_fall_back_to_old_firmware_packages_or_releases() {
        let mut latest = release("v0.2.1", false);
        latest["assets"][0]["name"] = json!("classic7g-2.0.4-manifest.json");
        assert!(select(json!([release("v0.2.0", false), latest]), false).is_err());
    }
}
