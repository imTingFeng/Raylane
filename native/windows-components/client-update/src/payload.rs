use anyhow::{Context, Result, ensure};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, Read},
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
};
use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;

pub fn checked(path: &Path) -> Result<&Path> {
    for part in path.ancestors() {
        let info = fs::symlink_metadata(part)?;
        ensure!(info.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0,
            "Unexpected link in {}.", part.display());
    }
    Ok(path)
}

pub fn record(path: &Path) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    File::open(checked(path)?)?.take(65537).read_to_end(&mut data)?;
    ensure!(data.len() <= 65536, "Unexpected record size.");
    Ok(data)
}

pub fn digest(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}

fn file_digest(path: &Path) -> Result<String> {
    let mut input = File::open(checked(path)?)?;
    let mut hash = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 { break; }
        hash.update(&buf[..n]);
    }
    Ok(hex::encode(hash.finalize()))
}

pub fn field<'a>(value: &'a Value, name: &str) -> Result<&'a str> {
    value[name].as_str().with_context(|| format!("Missing component field {name}."))
}

pub fn directory(client: &Value) -> Result<&str> {
    let version = field(client, "version")?;
    let directory = field(client, "directory")?;
    let (label, suffix) = directory.rsplit_once('-').context("Invalid Client generation.")?;
    ensure!(label == version && version.len() <= 62 && version.starts_with(|c: char| c.is_ascii_digit())
        && version.bytes().all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b))
        && suffix.len() == 16 && suffix.bytes().all(|b| b.is_ascii_hexdigit()),
        "Invalid Client generation.");
    ensure!(client["protocol"] == 2 && client["control"] == 1, "Incompatible Client protocol.");
    Ok(directory)
}

pub struct Payload {
    root: PathBuf,
    index: Vec<u8>,
    files: BTreeMap<String, String>,
}

impl Payload {
    pub fn load(root: PathBuf, client: &Value) -> Result<Self> {
        directory(client)?;
        let index = fs::read(checked(&root.join("files.sha256"))?)?;
        ensure!(digest(&index) == field(client, "digest")?, "Damaged Client index.");
        let mut files = BTreeMap::new();
        for line in std::str::from_utf8(&index)?.lines() {
            let (hash, name) = line.split_once("  ").context("Invalid Client index.")?;
            ensure!(hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit())
                && !name.eq_ignore_ascii_case("files.sha256")
                && name.split('/').all(|part| !part.is_empty() && !part.ends_with(['.', ' '])
                    && !part.contains(['\\', ':', '"', '<', '>', '|', '?', '*'])
                    && !part.chars().any(char::is_control)), "Unsafe Client file path.");
            ensure!(files.insert(name.to_owned(), hash.to_owned()).is_none(), "Duplicate Client file.");
        }
        ensure!(files.contains_key("resources/app.asar") && files.contains_key("Raylane Client.exe"),
            "Incomplete Raylane Client.");
        Ok(Self { root, index, files })
    }

    pub fn verify(&self, root: &Path) -> Result<()> {
        for (name, expected) in &self.files {
            ensure!(file_digest(&root.join(name))? == *expected, "Damaged Client file: {name}");
        }
        Ok(())
    }

    pub fn stage(&self, target: &Path) -> Result<()> {
        let index = target.join("files.sha256");
        fs::write(&index, &self.index)?;
        ensure!(fs::read(&index)? == self.index, "Could not verify the installed Client index.");
        for name in self.files.keys() {
            let dest = target.join(name);
            let parent = dest.parent().context("Invalid Client path.")?;
            fs::create_dir_all(parent)?;
            checked(parent)?;
            let mut input = File::open(checked(&self.root.join(name))?)?;
            let mut output = File::create_new(dest)?;
            io::copy(&mut input, &mut output)?;
        }
        self.verify(target)
    }

    // Only retire the old generation's indexed files. Never recursively delete an existing folder.
    pub fn retire(self) -> Result<()> {
        self.verify(&self.root)?;
        for name in self.files.keys() {
            let file = self.root.join(name);
            fs::remove_file(checked(&file)?)?;
            for parent in file.ancestors().skip(1).take_while(|p| *p != self.root) {
                if fs::remove_dir(parent).is_err() { break; }
            }
        }
        fs::remove_file(self.root.join("files.sha256"))?;
        let _ = fs::remove_dir(self.root);
        Ok(())
    }
}
