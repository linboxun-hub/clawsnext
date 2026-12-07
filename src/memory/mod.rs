//! ClawsNext Memory System

pub mod entry;
pub mod tenets;
pub use entry::{
    build_entry_id, normalize_tags, AgentType, MemoryEntry, MemoryKind, PersistedStep, TimeWindow,
};
pub use tenets::{
    CapacityStatus, EnforceLevel, Tenet, TenetAlert, TenetPriority, TenetSource, TenetStore,
    TenetStoreError,
};

use std::path::PathBuf;
use std::sync::OnceLock;

/// Memory system storage configuration
#[derive(Debug, Clone)]
pub struct MemoryConfig {
    base_path: PathBuf,
}

impl MemoryConfig {
    /// Initialize from the memory directory env override, fallback to `dirs::data_local_dir()/clawsnext/memory`
    pub fn from_env() -> Self {
        let base_path = match std::env::var("NUPHUS_MEMORY_DIR") {
            Ok(dir) => {
                let p = PathBuf::from(dir);
                tracing::info!("[MemoryConfig] using memory dir override={}", p.display());
                p
            }
            Err(_) => {
                let mut path = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
                // 沙箱变体（编译期 NUPHUS_SANDBOX_SUFFIX）：记忆目录改名，与正式版隔离。
                path.push(match crate::utils::sandbox_suffix() {
                    Some(s) => format!("clawsnext{s}"),
                    None => "clawsnext".to_string(),
                });
                path.push("memory");
                tracing::info!("[MemoryConfig] using default path={}", path.display());
                path
            }
        };
        if let Err(e) = std::fs::create_dir_all(&base_path) {
            tracing::warn!("[MemoryConfig] failed to create base dir: {}", e);
        }
        Self { base_path }
    }

    /// Initialize with a custom path
    pub fn new(path: PathBuf) -> Self {
        tracing::info!("[MemoryConfig] using custom path={}", path.display());
        if let Err(e) = std::fs::create_dir_all(&path) {
            tracing::warn!("[MemoryConfig] failed to create base dir: {}", e);
        }
        Self { base_path: path }
    }

    pub fn base_path(&self) -> &PathBuf {
        &self.base_path
    }

    pub fn index_path(&self) -> PathBuf {
        self.base_path.join("timeline_index.json")
    }

    pub fn entries_path(&self) -> PathBuf {
        self.base_path.join("entries.jsonl")
    }

    pub fn entries_index_path(&self) -> PathBuf {
        self.base_path.join("entries_index.json")
    }
}

// ── Global config instance ──

static MEMORY_CONFIG: OnceLock<MemoryConfig> = OnceLock::new();

/// Initialize global memory config (can be called early in Tauri setup)
pub fn init_memory_config(config: MemoryConfig) {
    let _ = MEMORY_CONFIG.set(config);
}

/// Get global memory config (auto-initializes from env on first access)
pub fn get_memory_config() -> &'static MemoryConfig {
    MEMORY_CONFIG.get_or_init(|| {
        tracing::debug!("[MemoryConfig] auto-initializing from env");
        MemoryConfig::from_env()
    })
}
