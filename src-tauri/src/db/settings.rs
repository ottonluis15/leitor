use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::{now_millis, Database, DbError};

const SETTINGS_KEY: &str = "app_settings";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomThemeColors {
    pub bg: String,
    pub text: String,
    pub accent: String,
}

fn default_pages_loaded_at_once() -> u8 {
    3
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReaderPreferences {
    pub flow_mode: String,
    pub page_turn_animation: bool,
    pub font_family: String,
    pub font_size_px: u32,
    pub font_weight: u32,
    pub line_height: f64,
    pub margin_size: String,
    pub text_align: String,
    pub default_manga_rtl: bool,
    pub brightness: f64,
    pub use_system_brightness: bool,
    pub light_temperature: i32,
    #[serde(default = "default_pages_loaded_at_once")]
    pub pages_loaded_at_once: u8,
}

impl Default for ReaderPreferences {
    fn default() -> Self {
        Self {
            flow_mode: "paginated".to_string(),
            page_turn_animation: true,
            font_family: "literata".to_string(),
            font_size_px: 18,
            font_weight: 400,
            line_height: 1.65,
            margin_size: "medium".to_string(),
            text_align: "left".to_string(),
            default_manga_rtl: true,
            brightness: 1.0,
            use_system_brightness: true,
            light_temperature: 0,
            pages_loaded_at_once: 3,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAppearancePreset {
    pub id: String,
    pub name: String,
    pub theme_id: String,
    pub custom_theme: CustomThemeColors,
    pub reader_prefs: ReaderPreferences,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub onboarding_completed: bool,
    pub theme_id: String,
    pub custom_theme: CustomThemeColors,
    pub locale: String,
    pub library_view_mode: String,
    pub sidebar_collapsed: bool,
    pub reader_prefs: ReaderPreferences,
    pub saved_appearances: Vec<SavedAppearancePreset>,
    pub active_appearance_id: Option<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            onboarding_completed: false,
            theme_id: "cream".to_string(),
            custom_theme: CustomThemeColors {
                bg: "#16202A".to_string(),
                text: "#E6ECF2".to_string(),
                accent: "#D47A4E".to_string(),
            },
            locale: "pt-BR".to_string(),
            library_view_mode: "grid".to_string(),
            sidebar_collapsed: false,
            reader_prefs: ReaderPreferences::default(),
            saved_appearances: Vec::new(),
            active_appearance_id: None,
        }
    }
}

impl Database {
    pub fn get_app_settings(&self) -> Result<AppSettings, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM app_settings WHERE key = ?1",
                params![SETTINGS_KEY],
                |row| row.get(0),
            )
            .optional()?;

        match raw {
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
            None => Ok(AppSettings::default()),
        }
    }

    pub fn save_app_settings(&self, settings: &AppSettings) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let json = serde_json::to_string(settings)?;
        conn.execute(
            "INSERT INTO app_settings (key, value_json, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET
               value_json = excluded.value_json,
               updated_at = excluded.updated_at",
            params![SETTINGS_KEY, json, now_millis()],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn persists_and_reads_app_settings_with_reader_prefs() {
        let db = Database::open_in_memory().expect("db");
        let defaults = db.get_app_settings().expect("defaults");
        assert!(!defaults.onboarding_completed);
        assert_eq!(defaults.theme_id, "cream");
        assert_eq!(defaults.reader_prefs.font_family, "literata");

        let updated = AppSettings {
            onboarding_completed: true,
            theme_id: "oled".to_string(),
            library_view_mode: "list".to_string(),
            sidebar_collapsed: true,
            reader_prefs: ReaderPreferences {
                flow_mode: "scrolled".to_string(),
                font_size_px: 22,
                ..defaults.reader_prefs
            },
            ..defaults
        };
        db.save_app_settings(&updated).expect("save");

        let loaded = db.get_app_settings().expect("load");
        assert!(loaded.onboarding_completed);
        assert_eq!(loaded.theme_id, "oled");
        assert_eq!(loaded.reader_prefs.flow_mode, "scrolled");
        assert_eq!(loaded.reader_prefs.font_size_px, 22);
    }

    #[test]
    fn deserializes_legacy_phase1_settings_without_reader_prefs() {
        let legacy_json = r##"{
            "onboardingCompleted": true,
            "themeId": "dark",
            "customTheme": { "bg": "#111", "text": "#eee", "accent": "#c2683c" },
            "locale": "pt-BR",
            "libraryViewMode": "grid",
            "sidebarCollapsed": false
        }"##;
        let parsed: AppSettings = serde_json::from_str(legacy_json).expect("backward compat");
        assert_eq!(parsed.theme_id, "dark");
        assert_eq!(parsed.reader_prefs.flow_mode, "paginated");
        assert_eq!(parsed.reader_prefs.font_size_px, 18);
        assert!(parsed.reader_prefs.page_turn_animation);
        assert_eq!(parsed.reader_prefs.font_weight, 400);
        assert!((parsed.reader_prefs.brightness - 1.0).abs() < f64::EPSILON);
        assert!(parsed.reader_prefs.use_system_brightness);
        assert_eq!(parsed.reader_prefs.light_temperature, 0);
        assert_eq!(parsed.reader_prefs.pages_loaded_at_once, 3);
        assert!(parsed.saved_appearances.is_empty());
        assert!(parsed.active_appearance_id.is_none());
    }

    #[test]
    fn persists_saved_appearance_presets() {
        let db = Database::open_in_memory().expect("db");
        let defaults = db.get_app_settings().expect("defaults");
        let preset = SavedAppearancePreset {
            id: "preset-1".to_string(),
            name: "Noite Sépia".to_string(),
            theme_id: "custom".to_string(),
            custom_theme: CustomThemeColors {
                bg: "#1B1612".to_string(),
                text: "#EDE2D3".to_string(),
                accent: "#D17B47".to_string(),
            },
            reader_prefs: ReaderPreferences {
                font_family: "literata".to_string(),
                font_size_px: 20,
                line_height: 1.8,
                ..ReaderPreferences::default()
            },
            created_at: 1_700_000_000_000,
        };
        let settings = AppSettings {
            theme_id: "custom".to_string(),
            custom_theme: preset.custom_theme.clone(),
            reader_prefs: preset.reader_prefs.clone(),
            saved_appearances: vec![preset],
            active_appearance_id: Some("preset-1".to_string()),
            ..defaults
        };
        db.save_app_settings(&settings).expect("save");

        let loaded = db.get_app_settings().expect("load");
        assert_eq!(loaded.saved_appearances.len(), 1);
        assert_eq!(loaded.saved_appearances[0].name, "Noite Sépia");
        assert_eq!(loaded.saved_appearances[0].custom_theme.bg, "#1B1612");
        assert_eq!(loaded.saved_appearances[0].reader_prefs.font_size_px, 20);
        assert_eq!(loaded.active_appearance_id.as_deref(), Some("preset-1"));
    }
}
