use std::collections::HashSet;

/// Remove pontuação das bordas e normaliza para minúsculas.
pub fn normalize_word(raw: &str) -> String {
    raw.trim()
        .trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '\'')
        .to_lowercase()
}

/// Normalização tolerante a acentos (usada como chave de busca secundária).
pub fn fold_diacritics(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for c in input.chars() {
        let mapped = match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' | 'å' | 'Á' | 'À' | 'Â' | 'Ã' | 'Ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' | 'É' | 'È' | 'Ê' | 'Ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' | 'Í' | 'Ì' | 'Î' | 'Ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' | 'Ó' | 'Ò' | 'Ô' | 'Õ' | 'Ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' | 'Ú' | 'Ù' | 'Û' | 'Ü' => 'u',
            'ç' | 'Ç' => 'c',
            'ñ' | 'Ñ' => 'n',
            other => other.to_ascii_lowercase(),
        };
        out.push(mapped);
    }
    out
}

fn en_irregulars(w: &str) -> &'static [&'static str] {
    match w {
        "went" | "gone" | "going" | "goes" => &["go"],
        "was" | "were" | "been" | "being" | "am" | "is" | "are" => &["be"],
        "had" | "has" | "having" => &["have"],
        "did" | "done" | "doing" | "does" => &["do"],
        "said" | "says" | "saying" => &["say"],
        "made" | "makes" | "making" => &["make"],
        "took" | "taken" | "taking" => &["take"],
        "came" | "coming" => &["come"],
        "saw" | "seen" | "seeing" => &["see"],
        "knew" | "known" | "knowing" => &["know"],
        "got" | "gotten" | "getting" => &["get"],
        "gave" | "given" | "giving" => &["give"],
        "found" => &["find"],
        "thought" => &["think"],
        "told" => &["tell"],
        "became" => &["become"],
        "left" => &["leave"],
        "felt" => &["feel"],
        "brought" => &["bring"],
        "began" | "begun" => &["begin"],
        "kept" => &["keep"],
        "held" => &["hold"],
        "wrote" | "written" | "writing" => &["write"],
        "stood" => &["stand"],
        "heard" => &["hear"],
        "meant" => &["mean"],
        "met" => &["meet"],
        "ran" | "running" => &["run"],
        "paid" => &["pay"],
        "sat" | "sitting" => &["sit"],
        "spoke" | "spoken" => &["speak"],
        "lay" | "lain" | "lying" => &["lie"],
        "led" => &["lead"],
        "grew" | "grown" => &["grow"],
        "lost" => &["lose"],
        "fell" | "fallen" => &["fall"],
        "sent" => &["send"],
        "built" => &["build"],
        "understood" => &["understand"],
        "drew" | "drawn" => &["draw"],
        "broke" | "broken" => &["break"],
        "spent" => &["spend"],
        "rose" | "risen" => &["rise"],
        "drove" | "driven" => &["drive"],
        "bought" => &["buy"],
        "wore" | "worn" => &["wear"],
        "chose" | "chosen" => &["choose"],
        "caught" => &["catch"],
        "taught" => &["teach"],
        "fought" => &["fight"],
        "slept" => &["sleep"],
        "ate" | "eaten" => &["eat"],
        "drank" | "drunk" => &["drink"],
        "sang" | "sung" => &["sing"],
        "swam" | "swum" => &["swim"],
        "flew" | "flown" => &["fly"],
        "threw" | "thrown" => &["throw"],
        "forgot" | "forgotten" => &["forget"],
        "children" => &["child"],
        "men" => &["man"],
        "women" => &["woman"],
        "feet" => &["foot"],
        "teeth" => &["tooth"],
        "mice" => &["mouse"],
        "geese" => &["goose"],
        "people" => &["person"],
        "better" | "best" => &["good", "well"],
        "worse" | "worst" => &["bad"],
        "further" | "furthest" | "farther" | "farthest" => &["far"],
        _ => &[],
    }
}

fn es_irregulars(w: &str) -> &'static [&'static str] {
    match w {
        "hicieron" | "hizo" | "hice" | "hiciste" | "hicimos" | "hecho" | "hago" | "hace"
        | "hacen" | "hacia" | "hacía" | "haré" | "hará" | "haría" => &["hacer"],
        "fueron" | "fue" | "fui" | "fuiste" | "fuimos" => &["ser", "ir"],
        "soy" | "eres" | "es" | "somos" | "son" | "era" | "eran" | "sido" | "sea" | "sean" => {
            &["ser"]
        }
        "voy" | "vas" | "va" | "vamos" | "van" | "iba" | "iban" | "ido" | "vaya" => &["ir"],
        "estoy" | "estás" | "está" | "están" | "estuvo" | "estuvieron" | "estaba" | "estado" => {
            &["estar"]
        }
        "tengo" | "tienes" | "tiene" | "tienen" | "tuvo" | "tuvieron" | "tuve" | "tendré"
        | "tenía" | "tenido" => &["tener"],
        "puedo" | "puedes" | "puede" | "pueden" | "pudo" | "pudieron" | "pude" | "podré"
        | "podía" => &["poder"],
        "digo" | "dice" | "dicen" | "dijo" | "dijeron" | "dije" | "dicho" | "diré" => &["decir"],
        "vengo" | "viene" | "vienen" | "vino" | "vinieron" | "vine" | "vendré" => &["venir"],
        "quiero" | "quieres" | "quiere" | "quieren" | "quiso" | "quisieron" | "quise" => {
            &["querer"]
        }
        "sé" | "sabe" | "saben" | "supo" | "supieron" | "supe" | "sabré" => &["saber"],
        "pongo" | "pone" | "ponen" | "puso" | "pusieron" | "puse" | "puesto" => &["poner"],
        "salgo" | "sale" | "salen" | "salió" | "salieron" | "saldré" => &["salir"],
        "traigo" | "trae" | "traen" | "trajo" | "trajeron" | "traje" => &["traer"],
        "doy" | "das" | "da" | "dan" | "dio" | "dieron" | "di" | "dado" => &["dar"],
        "veo" | "ves" | "ve" | "ven" | "vio" | "vieron" | "vi" | "visto" => &["ver"],
        "hay" | "hubo" | "hubieron" | "había" | "habido" => &["haber"],
        "mujeres" => &["mujer"],
        "hombres" => &["hombre"],
        "mejores" | "mejor" => &["bueno", "bien"],
        "peores" | "peor" => &["malo", "mal"],
        "mayores" | "mayor" => &["grande"],
        "menores" | "menor" => &["pequeño"],
        _ => &[],
    }
}

fn pt_irregulars(w: &str) -> &'static [&'static str] {
    match w {
        "fizeram" | "fez" | "fiz" | "fizemos" | "faz" | "fazem" | "faço" | "feito" | "fará"
        | "farão" | "faria" | "fazia" | "fazê-lo" => &["fazer"],
        "foram" | "foi" | "fui" | "fomos" => &["ser", "ir"],
        "sou" | "és" | "é" | "somos" | "são" | "era" | "eram" | "sido" | "seja" | "sejam" => {
            &["ser"]
        }
        "vou" | "vais" | "vai" | "vamos" | "vão" | "ia" | "iam" | "ido" | "vá" => &["ir"],
        "estou" | "está" | "estão" | "estamos" | "esteve" | "estiveram" | "estava" | "estado" => {
            &["estar"]
        }
        "tenho" | "tem" | "têm" | "temos" | "teve" | "tiveram" | "tive" | "tinha" | "tido" => {
            &["ter"]
        }
        "posso" | "pode" | "podem" | "podemos" | "pôde" | "puderam" | "pude" | "podia" => {
            &["poder"]
        }
        "digo" | "diz" | "dizem" | "disse" | "disseram" | "dito" | "dirá" => &["dizer"],
        "venho" | "vem" | "vêm" | "veio" | "vieram" | "vim" | "vinha" | "vindo" => &["vir"],
        "quero" | "quer" | "querem" | "quis" | "quiseram" | "queria" => &["querer"],
        "sei" | "sabe" | "sabem" | "soube" | "souberam" | "sabia" => &["saber"],
        "ponho" | "põe" | "põem" | "pôs" | "puseram" | "pus" | "posto" => &["pôr", "por"],
        "trago" | "traz" | "trazem" | "trouxe" | "trouxeram" | "trazido" => &["trazer"],
        "dou" | "dá" | "dão" | "deu" | "deram" | "dei" | "dado" => &["dar"],
        "vejo" | "vê" | "veem" | "viu" | "viram" | "vi" | "visto" => &["ver"],
        "há" | "houve" | "houveram" | "havia" | "havido" => &["haver"],
        "melhores" | "melhor" => &["bom", "bem"],
        "piores" | "pior" => &["mau", "mal"],
        "maiores" | "maior" => &["grande"],
        "menores" | "menor" => &["pequeno"],
        _ => &[],
    }
}

fn push_unique(out: &mut Vec<String>, seen: &mut HashSet<String>, cand: String) {
    if cand.len() >= 2 && seen.insert(cand.clone()) {
        out.push(cand);
    }
}

/// Gera candidatos reais de lema (forma base) para uma palavra flexionada em EN, PT ou ES.
/// Todos os candidatos são sempre verificados contra o SQLite real do dicionário instalado.
pub fn candidate_lemmas(raw: &str, lang: &str) -> Vec<String> {
    let word = normalize_word(raw);
    if word.is_empty() {
        return Vec::new();
    }

    let mut out = Vec::new();
    let mut seen = HashSet::new();
    push_unique(&mut out, &mut seen, word.clone());

    match lang {
        "en" => {
            for &irr in en_irregulars(&word) {
                push_unique(&mut out, &mut seen, irr.to_string());
            }
            if let Some(stem) = word.strip_suffix("ies") {
                if stem.len() >= 2 {
                    push_unique(&mut out, &mut seen, format!("{stem}y"));
                }
            }
            if let Some(stem) = word.strip_suffix("ied") {
                if stem.len() >= 2 {
                    push_unique(&mut out, &mut seen, format!("{stem}y"));
                }
            }
            if let Some(stem) = word.strip_suffix("es") {
                if stem.len() >= 2 {
                    push_unique(&mut out, &mut seen, stem.to_string());
                }
            }
            if let Some(stem) = word.strip_suffix('s') {
                if !word.ends_with("ss") && stem.len() >= 2 {
                    push_unique(&mut out, &mut seen, stem.to_string());
                }
            }
            for suffix in ["ing", "ed", "er", "est"] {
                if let Some(stem) = word.strip_suffix(suffix) {
                    if stem.len() >= 2 {
                        push_unique(&mut out, &mut seen, stem.to_string());
                        push_unique(&mut out, &mut seen, format!("{stem}e"));
                        // Remove consoante dobrada (running -> run, stopped -> stop)
                        let chars: Vec<char> = stem.chars().collect();
                        if chars.len() >= 3 && chars[chars.len() - 1] == chars[chars.len() - 2] {
                            let undoubled: String = chars[..chars.len() - 1].iter().collect();
                            push_unique(&mut out, &mut seen, undoubled);
                        }
                    }
                }
            }
            if let Some(stem) = word.strip_suffix("ly") {
                if stem.len() >= 3 {
                    push_unique(&mut out, &mut seen, stem.to_string());
                    if let Some(i_stem) = stem.strip_suffix('i') {
                        push_unique(&mut out, &mut seen, format!("{i_stem}y"));
                    }
                }
            }
        }
        "es" => {
            for &irr in es_irregulars(&word) {
                push_unique(&mut out, &mut seen, irr.to_string());
            }
            // Clíticos verbais simples
            let base = ["-lo", "-la", "-los", "-las", "-me", "-te", "-se", "-nos"]
                .iter()
                .find_map(|s| word.strip_suffix(s))
                .unwrap_or(&word)
                .to_string();
            if base != word {
                push_unique(&mut out, &mut seen, base.clone());
            }
            // Plurais / gênero
            if let Some(stem) = base.strip_suffix("ces") {
                push_unique(&mut out, &mut seen, format!("{stem}z"));
            }
            if let Some(stem) = base.strip_suffix("es") {
                if stem.len() >= 3 {
                    push_unique(&mut out, &mut seen, stem.to_string());
                }
            }
            if let Some(stem) = base.strip_suffix('s') {
                if stem.len() >= 2 {
                    push_unique(&mut out, &mut seen, stem.to_string());
                    if let Some(m) = stem.strip_suffix('a') {
                        push_unique(&mut out, &mut seen, format!("{m}o"));
                    }
                }
            }
            if let Some(stem) = base.strip_suffix('a') {
                if stem.len() >= 3 {
                    push_unique(&mut out, &mut seen, format!("{stem}o"));
                }
            }
            // Terminações verbais regulares
            for (suffix, repls) in [
                ("aron", &["ar"][..]),
                ("ieron", &["er", "ir"][..]),
                ("ando", &["ar"][..]),
                ("iendo", &["er", "ir"][..]),
                ("aba", &["ar"][..]),
                ("aban", &["ar"][..]),
                ("íamos", &["er", "ir"][..]),
                ("ían", &["er", "ir"][..]),
                ("ía", &["er", "ir"][..]),
                ("ado", &["ar"][..]),
                ("ada", &["ar"][..]),
                ("ados", &["ar"][..]),
                ("adas", &["ar"][..]),
                ("ido", &["er", "ir"][..]),
                ("ida", &["er", "ir"][..]),
                ("idos", &["er", "ir"][..]),
                ("idas", &["er", "ir"][..]),
                ("amos", &["ar"][..]),
                ("emos", &["er"][..]),
                ("imos", &["ir"][..]),
            ] {
                if let Some(stem) = base.strip_suffix(suffix) {
                    if stem.len() >= 2 {
                        for &r in repls {
                            push_unique(&mut out, &mut seen, format!("{stem}{r}"));
                        }
                    }
                }
            }
        }
        "pt" => {
            for &irr in pt_irregulars(&word) {
                push_unique(&mut out, &mut seen, irr.to_string());
            }
            // Enclíticos (-lo, -la, -los, -las, -se, -me, -te, -nos)
            let stripped = word
                .split_once('-')
                .map(|(head, _)| head)
                .unwrap_or(&word)
                .to_string();
            if stripped != word {
                push_unique(&mut out, &mut seen, stripped.clone());
                if let Some(s) = stripped.strip_suffix('â') {
                    push_unique(&mut out, &mut seen, format!("{s}ar"));
                } else if let Some(s) = stripped.strip_suffix('ê') {
                    push_unique(&mut out, &mut seen, format!("{s}er"));
                } else if let Some(s) = stripped.strip_suffix('î') {
                    push_unique(&mut out, &mut seen, format!("{s}ir"));
                }
            }
            // Plurais / gênero PT
            if let Some(stem) = stripped.strip_suffix("ões") {
                push_unique(&mut out, &mut seen, format!("{stem}ão"));
            }
            if let Some(stem) = stripped.strip_suffix("ães") {
                push_unique(&mut out, &mut seen, format!("{stem}ão"));
            }
            if let Some(stem) = stripped.strip_suffix("ais") {
                push_unique(&mut out, &mut seen, format!("{stem}al"));
            }
            if let Some(stem) = stripped.strip_suffix("eis") {
                push_unique(&mut out, &mut seen, format!("{stem}el"));
            }
            if let Some(stem) = stripped.strip_suffix("is") {
                if stem.len() >= 2 {
                    push_unique(&mut out, &mut seen, format!("{stem}il"));
                }
            }
            if let Some(stem) = stripped.strip_suffix("es") {
                if stem.len() >= 3 {
                    push_unique(&mut out, &mut seen, stem.to_string());
                }
            }
            if let Some(stem) = stripped.strip_suffix('s') {
                if stem.len() >= 2 {
                    push_unique(&mut out, &mut seen, stem.to_string());
                    if let Some(m) = stem.strip_suffix('a') {
                        push_unique(&mut out, &mut seen, format!("{m}o"));
                    }
                }
            }
            if let Some(stem) = stripped.strip_suffix('a') {
                if stem.len() >= 3 {
                    push_unique(&mut out, &mut seen, format!("{stem}o"));
                }
            }
            // Conjugações regulares PT
            for (suffix, repls) in [
                ("aram", &["ar"][..]),
                ("eram", &["er"][..]),
                ("iram", &["ir"][..]),
                ("ando", &["ar"][..]),
                ("endo", &["er"][..]),
                ("indo", &["ir"][..]),
                ("ava", &["ar"][..]),
                ("avam", &["ar"][..]),
                ("iam", &["er", "ir"][..]),
                ("ia", &["er", "ir"][..]),
                ("ado", &["ar"][..]),
                ("ada", &["ar"][..]),
                ("ados", &["ar"][..]),
                ("adas", &["ar"][..]),
                ("ido", &["er", "ir"][..]),
                ("ida", &["er", "ir"][..]),
                ("idos", &["er", "ir"][..]),
                ("idas", &["er", "ir"][..]),
                ("amos", &["ar"][..]),
                ("emos", &["er"][..]),
                ("imos", &["ir"][..]),
                ("ou", &["ar"][..]),
                ("eu", &["er"][..]),
                ("iu", &["ir"][..]),
                ("mente", &[""][..]),
            ] {
                if let Some(stem) = stripped.strip_suffix(suffix) {
                    if stem.len() >= 2 {
                        for &r in repls {
                            push_unique(&mut out, &mut seen, format!("{stem}{r}"));
                        }
                    }
                }
            }
        }
        _ => {}
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_english_inflections() {
        assert!(candidate_lemmas("went", "en").contains(&"go".to_string()));
        assert!(candidate_lemmas("running", "en").contains(&"run".to_string()));
        assert!(candidate_lemmas("studies", "en").contains(&"study".to_string()));
        assert!(candidate_lemmas("children", "en").contains(&"child".to_string()));
    }

    #[test]
    fn resolves_spanish_inflections() {
        assert!(candidate_lemmas("hicieron", "es").contains(&"hacer".to_string()));
        assert!(candidate_lemmas("hablaron", "es").contains(&"hablar".to_string()));
        assert!(candidate_lemmas("niños", "es").contains(&"niño".to_string()));
        assert!(candidate_lemmas("luces", "es").contains(&"luz".to_string()));
    }

    #[test]
    fn resolves_portuguese_inflections() {
        assert!(candidate_lemmas("fizeram", "pt").contains(&"fazer".to_string()));
        assert!(candidate_lemmas("fazê-lo", "pt").contains(&"fazer".to_string()));
        assert!(candidate_lemmas("livros", "pt").contains(&"livro".to_string()));
        assert!(candidate_lemmas("corações", "pt").contains(&"coração".to_string()));
        assert!(candidate_lemmas("caminhando", "pt").contains(&"caminhar".to_string()));
    }
}
