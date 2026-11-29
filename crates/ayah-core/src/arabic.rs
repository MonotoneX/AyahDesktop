//! Arabic text normalization, Eastern Arabic numeral formatting, and Quranic labels.

/// Converts Western ASCII digits (`0-9`) in a number to Eastern Arabic-Indic digits (`٠-٩`).
pub fn to_arabic_digits(n: impl ToString) -> String {
    n.to_string()
        .chars()
        .map(|c| match c {
            '0' => '٠',
            '1' => '١',
            '2' => '٢',
            '3' => '٣',
            '4' => '٤',
            '5' => '٥',
            '6' => '٦',
            '7' => '٧',
            '8' => '٨',
            '9' => '٩',
            other => other,
        })
        .collect()
}

/// Normalizes Arabic text for flexible Quran search:
/// - Removes tashkil (harakat/diacritics), tatweel, and Quranic annotation marks
/// - Normalizes Alef variants (`أ إ آ ٱ`) to `ا`
/// - Normalizes Alef Maksura (`ى`) to `ي`
/// - Normalizes Taa Marbuta (`ة`) to `ه`
/// - Collapses whitespace
pub fn normalize_arabic(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_space = true;

    for ch in input.chars() {
        // Skip Arabic diacritics, Quranic marks, tatweel, and directional marks
        if matches!(
            ch,
            '\u{0610}'..='\u{061A}'
                | '\u{0640}'
                | '\u{064B}'..='\u{065F}'
                | '\u{0670}'
                | '\u{06D6}'..='\u{06ED}'
                | '\u{200E}'
                | '\u{200F}'
        ) {
            continue;
        }

        let mapped = match ch {
            'أ' | 'إ' | 'آ' | 'ٱ' => 'ا',
            'ى' => 'ي',
            'ة' => 'ه',
            'ؤ' => 'و',
            'ئ' => 'ي',
            c if c.is_whitespace() => {
                if !prev_space {
                    out.push(' ');
                    prev_space = true;
                }
                continue;
            }
            other => other,
        };

        out.push(mapped);
        prev_space = false;
    }

    out.trim().to_string()
}

/// Formats a verse reference in Arabic, e.g., `سورة البقرة • آية ٢٥٥`.
pub fn format_verse_ref(chapter_arabic_title: &str, verse_number: i32) -> String {
    format!(
        "سورة {} • آية {}",
        chapter_arabic_title,
        to_arabic_digits(verse_number)
    )
}

/// Formats a page number in Arabic, e.g., `صفحة ١`.
pub fn format_page_label(page_number: i32) -> String {
    format!("صفحة {}", to_arabic_digits(page_number))
}

/// Formats a Juz (Part) number in Arabic, e.g., `الجزء ١`.
pub fn format_juz_label(part_number: i32) -> String {
    format!("الجزء {}", to_arabic_digits(part_number))
}

/// Formats a Hizb quarter label in Arabic.
pub fn format_quarter_label(hizb_number: i32, hizb_fraction: i32) -> String {
    let hizb = to_arabic_digits(hizb_number);
    match hizb_fraction {
        0 => format!("الحزب {}", hizb),
        1 => format!("ربع الحزب {}", hizb),
        2 => format!("نصف الحزب {}", hizb),
        3 => format!("ثلاثة أرباع الحزب {}", hizb),
        _ => format!("الحزب {}", hizb),
    }
}

/// Wraps a verse number in the ornate Arabic End-of-Ayah brackets `﴿١﴾`.
pub fn format_ayah_end_marker(verse_number: i32) -> String {
    format!("﴿{}﴾", to_arabic_digits(verse_number))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_western_digits_to_arabic() {
        assert_eq!(to_arabic_digits(1), "١");
        assert_eq!(to_arabic_digits(604), "٦٠٤");
        assert_eq!(to_arabic_digits("2:255"), "٢:٢٥٥");
    }

    #[test]
    fn normalizes_tashkil_and_alef_variants() {
        assert_eq!(
            normalize_arabic("بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ"),
            "بسم الله الرحمن الرحيم"
        );
        assert_eq!(normalize_arabic("إِنَّا أَعْطَيْنَاكَ"), "انا اعطيناك");
        assert_eq!(normalize_arabic("الصَّلَاةَ وَالزَّكَاةَ"), "الصلاه والزكاه");
    }

    #[test]
    fn formats_arabic_labels() {
        assert_eq!(format_verse_ref("الفاتحة", 1), "سورة الفاتحة • آية ١");
        assert_eq!(format_quarter_label(1, 0), "الحزب ١");
        assert_eq!(format_quarter_label(2, 2), "نصف الحزب ٢");
        assert_eq!(format_ayah_end_marker(7), "﴿٧﴾");
    }
}
