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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReaderPreferences {
    pub flow_mode: String,
    pub page_turn_animation: bool,
    pub font_family: String,
    pub font_size_px: u32,
    pub line_height: f64,
    pub margin_size: String,
    pub text_align: String,
    pub default_manga_rtl: bool,
}

impl Default for ReaderPreferences {
    fn default() -> Self {
        Self {
            flow_mode: "paginated".to_string(),
            page_turn_animation: true,
            font_family: "literata".to_string(),
            font_size_px: 18,
            line_height: 1.65,
            margin_size: "medium".to_string(),
            text_align: "left".to_string(),
            default_manga_rtl: true,
        }
    }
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
    }
}
