use ayah_core::models::{BookmarkColor, ThemeMode};
use iced::alignment::Horizontal;
use iced::widget::{button, container, text, text_input};
use iced::{Background, Border, Color, Font};

/// Noto Sans Arabic UI font (loaded at startup from embedded bytes).
pub const FONT_UI: Font = Font::with_name("Noto Sans Arabic");

/// KFGQPC Hafs Smart Uthmanic Quran font (loaded at startup from embedded bytes).
pub const FONT_QURAN: Font = Font::with_name("KFGQPC Hafs Smart");

/// Mushaf Surah title calligraphy font.
#[allow(dead_code)]
pub const FONT_QURAN_TITLES: Font = Font::with_name("QuranTitles");

/// Ayah's signature color palette across Light, Dark, and Darker Night modes.
#[derive(Debug, Clone, Copy)]
pub struct AyahPalette {
    pub bg: Color,
    pub surface: Color,
    pub surface_alt: Color,
    pub page_bg: Color,
    pub page_frame: Color,
    pub border: Color,
    pub text: Color,
    pub text_muted: Color,
    pub accent: Color,
    pub accent_soft: Color,
    pub accent_text: Color,
    pub highlight_selected: Color,
    pub highlight_playing: Color,
    pub ink_tint: Option<[u8; 3]>,
}

impl AyahPalette {
    pub fn for_mode(mode: ThemeMode) -> Self {
        match mode {
            ThemeMode::Light => Self {
                bg: rgb(0xF6, 0xF0, 0xE6),
                surface: rgb(0xFF, 0xFD, 0xFA),
                surface_alt: rgb(0xF2, 0xEA, 0xDC),
                page_bg: rgb(0xFE, 0xF9, 0xF1), // Ayah's exact #FEF9F1 paper cream
                page_frame: rgb(0xDF, 0xD2, 0xBE),
                border: rgb(0xE2, 0xD8, 0xC8),
                text: rgb(0x1E, 0x1A, 0x16),
                text_muted: rgb(0x6D, 0x62, 0x57),
                accent: rgb(0x2D, 0x6A, 0x5B), // Calm Islamic emerald-teal
                accent_soft: rgba(0x2D, 0x6A, 0x5B, 0.14),
                accent_text: Color::WHITE,
                highlight_selected: rgba(0x00, 0x85, 0xCC, 0.20),
                highlight_playing: rgba(0x2D, 0x6A, 0x5B, 0.24),
                ink_tint: None, // Original black calligraphy ink
            },
            ThemeMode::Dark => Self {
                bg: rgb(0x16, 0x18, 0x1A),
                surface: rgb(0x1F, 0x22, 0x26),
                surface_alt: rgb(0x27, 0x2B, 0x30),
                page_bg: rgb(0x1B, 0x1E, 0x21),
                page_frame: rgb(0x31, 0x36, 0x3D),
                border: rgb(0x2E, 0x33, 0x3A),
                text: rgb(0xEB, 0xE6, 0xDD),
                text_muted: rgb(0x9E, 0x98, 0x8F),
                accent: rgb(0x4E, 0xA8, 0x8B),
                accent_soft: rgba(0x4E, 0xA8, 0x8B, 0.20),
                accent_text: rgb(0x0E, 0x15, 0x12),
                highlight_selected: rgba(0x38, 0xA3, 0xE8, 0.28),
                highlight_playing: rgba(0x4E, 0xA8, 0x8B, 0.30),
                ink_tint: Some([0xE8, 0xE2, 0xD6]), // Warm ivory ink
            },
            ThemeMode::DarkerNight => Self {
                bg: rgb(0x07, 0x08, 0x09),
                surface: rgb(0x10, 0x12, 0x14),
                surface_alt: rgb(0x17, 0x1A, 0x1D),
                page_bg: rgb(0x0B, 0x0C, 0x0E),
                page_frame: rgb(0x22, 0x26, 0x2B),
                border: rgb(0x1E, 0x22, 0x27),
                text: rgb(0xD4, 0xCE, 0xC4),
                text_muted: rgb(0x82, 0x7D, 0x75),
                accent: rgb(0x45, 0x96, 0x7C),
                accent_soft: rgba(0x45, 0x96, 0x7C, 0.22),
                accent_text: Color::WHITE,
                highlight_selected: rgba(0x38, 0xA3, 0xE8, 0.26),
                highlight_playing: rgba(0x45, 0x96, 0x7C, 0x2E as f32 / 255.0),
                ink_tint: Some([0xC8, 0xC2, 0xB8]), // Soft muted ivory for OLED night reading
            },
        }
    }
}

pub fn bookmark_color_rgb(color: BookmarkColor) -> Color {
    match color {
        BookmarkColor::Blue => rgb(0x00, 0x85, 0xCC),
        BookmarkColor::Red => rgb(0xD6, 0x45, 0x45),
        BookmarkColor::Green => rgb(0x2E, 0x9E, 0x62),
        BookmarkColor::Amber => rgb(0xD9, 0x9B, 0x26),
    }
}

pub fn bookmark_highlight_color(color: BookmarkColor) -> Color {
    let c = bookmark_color_rgb(color);
    Color { a: 0.22, ..c }
}

pub const fn rgb(r: u8, g: u8, b: u8) -> Color {
    Color::from_rgb(r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0)
}

pub const fn rgba(r: u8, g: u8, b: u8, a: f32) -> Color {
    Color::from_rgba(r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0, a)
}

/// Arabic UI text helper with HarfBuzz `Advanced` shaping.
/// Note: We intentionally omit `align_x` on shrink-wrapped text to avoid
/// `cosmic-text 0.12`'s `SubpixelBin::new(f32::INFINITY)` overflow when a text
/// widget has unbounded width; use `ar_right` or container alignment instead.
pub fn ar_text<'a>(content: impl text::IntoFragment<'a>) -> text::Text<'a> {
    text(content)
        .font(FONT_UI)
        .shaping(text::Shaping::Advanced)
}

/// Right-aligned Arabic text helper — always use inside a bounded container.
pub fn ar_right<'a>(content: impl text::IntoFragment<'a>) -> text::Text<'a> {
    text(content)
        .font(FONT_UI)
        .shaping(text::Shaping::Advanced)
        .width(iced::Length::Fill)
        .align_x(Horizontal::Right)
}

/// Centered Arabic label helper (safe inside shrink-wrapped buttons & rows).
pub fn ar_center<'a>(content: impl text::IntoFragment<'a>) -> text::Text<'a> {
    text(content)
        .font(FONT_UI)
        .shaping(text::Shaping::Advanced)
}

/// Quran Uthmanic text helper with HarfBuzz `Advanced` shaping (bounded right-aligned).
pub fn quran_text<'a>(content: impl text::IntoFragment<'a>) -> text::Text<'a> {
    text(content)
        .font(FONT_UI)
        .shaping(text::Shaping::Advanced)
        .width(iced::Length::Fill)
        .align_x(Horizontal::Right)
}

/// Authentic Ayah `hafs_smart_08.ttf` calligraphy helper (paired with `Verse::hafs_smart_text`).
pub fn hafs_smart_text<'a>(content: impl text::IntoFragment<'a>) -> text::Text<'a> {
    text(content)
        .font(FONT_QURAN)
        .shaping(text::Shaping::Advanced)
        .width(iced::Length::Fill)
        .align_x(Horizontal::Right)
}

pub fn surface_box(p: AyahPalette) -> container::Style {
    container::Style {
        background: Some(Background::Color(p.surface)),
        text_color: Some(p.text),
        border: Border {
            color: p.border,
            width: 1.0,
            radius: 0.0.into(),
        },
        ..Default::default()
    }
}

pub fn card_box(p: AyahPalette, radius: f32) -> container::Style {
    container::Style {
        background: Some(Background::Color(p.surface)),
        text_color: Some(p.text),
        border: Border {
            color: p.border,
            width: 1.0,
            radius: radius.into(),
        },
        ..Default::default()
    }
}

pub fn mushaf_card(p: AyahPalette) -> container::Style {
    container::Style {
        background: Some(Background::Color(p.page_bg)),
        text_color: Some(p.text),
        border: Border {
            color: p.page_frame,
            width: 1.5,
            radius: 12.0.into(),
        },
        ..Default::default()
    }
}

pub fn pill_button(p: AyahPalette, active: bool) -> impl Fn(&iced::Theme, button::Status) -> button::Style {
    move |_theme, status| {
        let bg = if active {
            p.accent
        } else {
            match status {
                button::Status::Hovered | button::Status::Pressed => p.surface_alt,
                _ => p.surface,
            }
        };
        let fg = if active { p.accent_text } else { p.text };
        button::Style {
            background: Some(Background::Color(bg)),
            text_color: fg,
            border: Border {
                color: if active { p.accent } else { p.border },
                width: 1.0,
                radius: 8.0.into(),
            },
            ..Default::default()
        }
    }
}

pub fn list_item_button(
    p: AyahPalette,
    selected: bool,
) -> impl Fn(&iced::Theme, button::Status) -> button::Style {
    move |_theme, status| {
        let bg = if selected {
            p.accent_soft
        } else {
            match status {
                button::Status::Hovered | button::Status::Pressed => p.surface_alt,
                _ => Color::TRANSPARENT,
            }
        };
        button::Style {
            background: Some(Background::Color(bg)),
            text_color: p.text,
            border: Border {
                color: if selected { p.accent } else { Color::TRANSPARENT },
                width: if selected { 1.0 } else { 0.0 },
                radius: 8.0.into(),
            },
            ..Default::default()
        }
    }
}

pub fn styled_input(p: AyahPalette) -> impl Fn(&iced::Theme, text_input::Status) -> text_input::Style {
    move |_theme, status| {
        let border_color = match status {
            text_input::Status::Focused { .. } => p.accent,
            _ => p.border,
        };
        text_input::Style {
            background: Background::Color(p.surface_alt),
            border: Border {
                color: border_color,
                width: 1.0,
                radius: 8.0.into(),
            },
            icon: p.text_muted,
            placeholder: p.text_muted,
            value: p.text,
            selection: p.accent_soft,
        }
    }
}
