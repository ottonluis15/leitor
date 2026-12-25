use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictionaryCatalogEntry {
    pub id: &'static str,
    pub source_lang: &'static str,
    pub target_lang: &'static str,
    pub label: &'static str,
    pub source_name: &'static str,
    pub license: &'static str,
    pub license_url: &'static str,
    pub download_url: &'static str,
    pub estimated_entries: u64,
    pub estimated_size_bytes: u64,
    pub coverage_note: Option<&'static str>,
}

const WIKDICT_SOURCE_NAME: &str = "Wiktionary / DBnary via WikDict (FreeDict+WikDict)";
const CC_BY_SA_4: &str = "CC BY-SA 4.0";
const CC_BY_SA_4_URL: &str = "https://creativecommons.org/licenses/by-sa/4.0/deed.pt-br";

/// Catálogo oficial dos 6 pares bilíngues (PT, EN, ES) verificados ao vivo no WikDict.
pub const WIKDICT_CATALOG: &[DictionaryCatalogEntry] = &[
    DictionaryCatalogEntry {
        id: "en-pt",
        source_lang: "en",
        target_lang: "pt",
        label: "Inglês → Português",
        source_name: WIKDICT_SOURCE_NAME,
        license: CC_BY_SA_4,
        license_url: CC_BY_SA_4_URL,
        download_url: "https://download.wikdict.com/dictionaries/stardict/wikdict-en-pt.zip",
        estimated_entries: 58_503,
        estimated_size_bytes: 3_022_848,
        coverage_note: Some("Boa cobertura; também alimenta fallback reverso para PT → EN."),
    },
    DictionaryCatalogEntry {
        id: "pt-en",
        source_lang: "pt",
        target_lang: "en",
        label: "Português → Inglês",
        source_name: WIKDICT_SOURCE_NAME,
        license: CC_BY_SA_4,
        license_url: CC_BY_SA_4_URL,
        download_url: "https://download.wikdict.com/dictionaries/stardict/wikdict-pt-en.zip",
        estimated_entries: 12_788,
        estimated_size_bytes: 337_920,
        coverage_note: Some(
            "Cobertura moderada; recomendamos instalar também EN → PT para fallback reverso.",
        ),
    },
    DictionaryCatalogEntry {
        id: "en-es",
        source_lang: "en",
        target_lang: "es",
        label: "Inglês → Espanhol",
        source_name: WIKDICT_SOURCE_NAME,
        license: CC_BY_SA_4,
        license_url: CC_BY_SA_4_URL,
        download_url: "https://download.wikdict.com/dictionaries/stardict/wikdict-en-es.zip",
        estimated_entries: 68_702,
        estimated_size_bytes: 3_673_088,
        coverage_note: Some("Excelente cobertura; também alimenta fallback reverso para ES → EN."),
    },
    DictionaryCatalogEntry {
        id: "es-en",
        source_lang: "es",
        target_lang: "en",
        label: "Espanhol → Inglês",
        source_name: WIKDICT_SOURCE_NAME,
        license: CC_BY_SA_4,
        license_url: CC_BY_SA_4_URL,
        download_url: "https://download.wikdict.com/dictionaries/stardict/wikdict-es-en.zip",
        estimated_entries: 22_129,
        estimated_size_bytes: 986_112,
        coverage_note: Some("Boa cobertura para leitura em espanhol."),
    },
    DictionaryCatalogEntry {
        id: "pt-es",
        source_lang: "pt",
        target_lang: "es",
        label: "Português → Espanhol",
        source_name: WIKDICT_SOURCE_NAME,
        license: CC_BY_SA_4,
        license_url: CC_BY_SA_4_URL,
        download_url: "https://download.wikdict.com/dictionaries/stardict/wikdict-pt-es.zip",
        estimated_entries: 10_807,
        estimated_size_bytes: 259_072,
        coverage_note: Some(
            "Cobertura moderada; instale também ES → PT para ampliar buscas via índice reverso.",
        ),
    },
    DictionaryCatalogEntry {
        id: "es-pt",
        source_lang: "es",
        target_lang: "pt",
        label: "Espanhol → Português",
        source_name: WIKDICT_SOURCE_NAME,
        license: CC_BY_SA_4,
        license_url: CC_BY_SA_4_URL,
        download_url: "https://download.wikdict.com/dictionaries/stardict/wikdict-es-pt.zip",
        estimated_entries: 11_618,
        estimated_size_bytes: 490_496,
        coverage_note: Some(
            "Cobertura moderada; instale também PT → ES para ampliar buscas via índice reverso.",
        ),
    },
];

pub fn find_catalog_entry(pair: &str) -> Option<&'static DictionaryCatalogEntry> {
    WIKDICT_CATALOG.iter().find(|e| e.id == pair)
}

pub fn inverse_pair(pair: &str) -> Option<&'static str> {
    match pair {
        "pt-en" => Some("en-pt"),
        "en-pt" => Some("pt-en"),
        "pt-es" => Some("es-pt"),
        "es-pt" => Some("pt-es"),
        "en-es" => Some("es-en"),
        "es-en" => Some("en-es"),
        _ => None,
    }
}
