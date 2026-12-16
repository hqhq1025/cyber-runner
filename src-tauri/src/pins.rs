//! Saved fixed-point locations, persisted as JSON in the app data dir.
//! Shared with the CLI (`cyber-runner pins` / `cyber-runner pin --name ...`).

use std::path::PathBuf;
use std::sync::Mutex;

use cyber_runner_core::{Datum, LatLng};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinItem {
    pub id: String,
    pub name: String,
    /// Original datum chosen when saving (kept for display/editing).
    pub source_datum: Datum,
    /// Coordinates in `source_datum`.
    pub source_position: LatLng,
    /// Canonical WGS-84 coordinates sent to iOS.
    pub position: LatLng,
    pub created_ms: u64,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub struct PinStore {
    path: PathBuf,
    lock: Mutex<()>,
}

impl PinStore {
    pub fn new(path: PathBuf) -> Self {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        Self {
            path,
            lock: Mutex::new(()),
        }
    }

    fn load_unlocked(&self) -> Vec<PinItem> {
        std::fs::read(&self.path)
            .ok()
            .and_then(|b| serde_json::from_slice::<Vec<PinItem>>(&b).ok())
            .unwrap_or_default()
    }

    fn save_unlocked(&self, items: &[PinItem]) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let tmp = self.path.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(items).map_err(|e| e.to_string())?;
        std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|e| e.to_string())
    }

    pub fn list(&self) -> Vec<PinItem> {
        let _g = self.lock.lock().unwrap();
        self.load_unlocked()
    }

    /// Save a new pin. `source_position` is interpreted in `source_datum` and
    /// converted to WGS-84 for `position`.
    pub fn create(
        &self,
        name: &str,
        source_position: LatLng,
        source_datum: Datum,
    ) -> Result<PinItem, String> {
        if !source_position.is_valid() {
            return Err("坐标超出有效范围（纬度 -90..90，经度 -180..180）".into());
        }
        let name = name.trim();
        let name = if name.is_empty() {
            "常用点位"
        } else {
            name
        };
        let item = PinItem {
            id: format!("pin:{}", uuid::Uuid::new_v4().simple()),
            name: name.chars().take(40).collect(),
            source_datum,
            source_position,
            position: source_datum.to_wgs84(source_position),
            created_ms: now_ms(),
        };
        let _g = self.lock.lock().unwrap();
        let mut items = self.load_unlocked();
        items.push(item.clone());
        self.save_unlocked(&items)?;
        Ok(item)
    }

    pub fn rename(&self, id: &str, name: &str) -> Result<(), String> {
        let name = name.trim();
        if name.is_empty() {
            return Err("名字不能为空".into());
        }
        let _g = self.lock.lock().unwrap();
        let mut items = self.load_unlocked();
        let item = items
            .iter_mut()
            .find(|p| p.id == id)
            .ok_or("找不到该点位")?;
        item.name = name.chars().take(40).collect();
        self.save_unlocked(&items)
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        let _g = self.lock.lock().unwrap();
        let mut items = self.load_unlocked();
        let before = items.len();
        items.retain(|p| p.id != id);
        if items.len() == before {
            return Err("找不到该点位".into());
        }
        self.save_unlocked(&items)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pin_store_round_trip() {
        let dir = std::env::temp_dir().join(format!("cr-pins-{}", uuid::Uuid::new_v4()));
        let store = PinStore::new(dir.join("pins.json"));
        assert!(store.list().is_empty());

        let created = store
            .create("图书馆", LatLng::new(39.9612, 116.3585), Datum::Gcj02)
            .unwrap();
        assert_eq!(created.name, "图书馆");
        assert_eq!(store.list().len(), 1);

        store.rename(&created.id, "西土城图书馆").unwrap();
        assert_eq!(store.list()[0].name, "西土城图书馆");

        assert!(store
            .create("坏坐标", LatLng::new(120.0, 200.0), Datum::Wgs84)
            .is_err());

        store.delete(&created.id).unwrap();
        assert!(store.list().is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }
}
