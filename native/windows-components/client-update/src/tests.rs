use super::*;
use serde_json::json;

struct Lab(PathBuf);
impl Drop for Lab {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn fixture(dir: &Path, version: &str, data: &[u8]) -> Value {
    fs::create_dir_all(dir.join("resources")).unwrap();
    let mut index = String::new();
    for name in ["Raylane Client.exe", "resources/app.asar"] {
        fs::write(dir.join(name), data).unwrap();
        index.push_str(&format!("{}  {name}\n", digest(data)));
    }
    fs::write(dir.join("files.sha256"), &index).unwrap();
    json!({
        "directory": format!("{version}-1122334455667788"),
        "version": version, "protocol": 2, "control": 1, "digest": digest(index.as_bytes())
    })
}

fn exercise(real: Option<(&Path, &Path)>) -> Result<()> {
    let lab = Lab(env::temp_dir().join(format!("raylane-{:016x}", getrandom::u64().unwrap())));
    fs::create_dir(&lab.0)?;
    let reg = RegKey::load_app_key(lab.0.join("private.hiv"), true)?;
    let (key, _) = reg.create_subkey(KEY)?;
    let root = lab.0.join("中文 Preview");
    let path = root.join("components.json");
    let stage = lab.0.join("Stage");
    fs::create_dir(&root)?;
    let (original, stage) = if let Some((copy, stage)) = real {
        let bytes = record(&copy.join("components.json"))?;
        let config: Value = serde_json::from_slice(&bytes)?;
        let old = directory(&config["client"])?;
        let source = Payload::load(copy.join("Client").join(old), &config["client"])?;
        let dest = root.join("Client").join(old);
        fs::create_dir_all(&dest)?;
        source.stage(&dest)?;
        (bytes, stage.to_owned())
    } else {
        let old = root.join("Client/0.1.0-local.26-1122334455667788");
        let client = fixture(&old, "0.1.0-local.26", b"original");
        let next = fixture(&stage.join("Client"), "0.1.0-local.29", b"replacement");
        fs::write(stage.join("client.json"), serde_json::to_vec(&next)?)?;
        let app = json!({
            "schema": 1, "product": "CoByte Components Preview", "client": client,
            "id": "a".repeat(32), "version": client["version"],
            "server": {"protocol": 2, "control": 1, "version": "0.1.0-local.26"},
            "previousServer": {"directory": "backup"},
            "signInClient": true, "signInServer": false, "desktop": true
        });
        (serde_json::to_vec(&app)?, stage)
    };
    let mut app: Value = serde_json::from_slice(&original)?;
    let old = root.join("Client").join(directory(&app["client"])?);
    fs::write(&path, &original)?;
    key.set_value("InstallLocation", &root.to_str().unwrap())?;
    key.set_value("InstallationId", &field(&app, "id")?)?;
    key.set_value("ClientSelected", &1u32)?;
    let hash = digest(&record(&stage.join("client.json"))?);
    let (client, payload) = offered(&stage, &hash)?;
    let run = || apply(&reg, &stage, &hash);
    if real.is_none() {
        assert!(apply(&reg, &stage, "wrong").is_err());
        let journal = root.join(".components-transaction.json");
        fs::write(&journal, "pending")?;
        assert!(run().unwrap_err().to_string().contains("pending"));
        fs::remove_file(journal)?;
        let file = stage.join("Client/resources/app.asar");
        fs::write(&file, b"corrupt")?;
        assert!(run().unwrap_err().to_string().contains("Damaged Client file"));
        fs::write(&file, b"replacement")?;
        let guard = File::open(old.join("Raylane Client.exe"))?;
        assert!(run().unwrap_err().to_string().contains("Close Raylane"));
        drop(guard);
        let guard = OpenOptions::new().read(true).share_mode(1).open(&path)?;
        assert!(run().is_err());
        drop(guard);
        assert_eq!(record(&path)?, original);
        assert_eq!(fs::read_dir(root.join("Client"))?.count(), 1);
        Payload::load(old.clone(), &app["client"])?.verify(&old)?;
    }
    run()?;
    let changed: Value = serde_json::from_slice(&record(&path)?)?;
    let current = root.join("Client").join(directory(&changed["client"])?);
    assert_ne!(old, current);
    assert!(!old.exists());
    payload.verify(&current)?;
    app["version"] = client["version"].clone();
    app["client"] = client;
    app["client"]["directory"] = changed["client"]["directory"].clone();
    assert_eq!(changed, app);
    assert_eq!(key.get_value::<String, _>("DisplayVersion")?, app["version"]);
    Ok(())
}

#[test]
fn switch_only_after_verification() -> Result<()> {
    exercise(None)
}

#[test]
#[ignore = "Requires an extracted Client update and an existing Preview as read-only inputs"]
fn upgrade_extracted_client() -> Result<()> {
    let source = env::var("RAYLANE_TEST_PREVIEW")?;
    let stage = env::var("RAYLANE_TEST_STAGE")?;
    exercise(Some((Path::new(&source), Path::new(&stage))))
}

#[test]
fn reject_untrusted_paths() {
    for path in ["../x", "/a", "a\\b", "x/..", "1.0-1234567890123456/.."] {
        let mut client = json!({"version":"1.0", "directory":path, "protocol":2,"control":1});
        assert!(directory(&client).is_err());
        client["version"] = path.into();
        client["directory"] = format!("{path}-1234567890123456").into();
        assert!(directory(&client).is_err());
    }
}
