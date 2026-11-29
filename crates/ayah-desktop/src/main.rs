mod app;
mod mushaf;
mod theme;

use ayah_core::assets::{
    FONT_HAFS_SMART, FONT_NOTO_SANS_ARABIC, FONT_QURAN_NUMBERS, FONT_QURAN_TITLES,
};
use iced::Size;

use crate::app::AyahApp;
use crate::theme::FONT_UI;

fn main() -> iced::Result {
    iced::application(AyahApp::new, AyahApp::update, AyahApp::view)
        .title(AyahApp::title)
        .subscription(AyahApp::subscription)
        .theme(AyahApp::theme)
        .default_font(FONT_UI)
        .font(FONT_NOTO_SANS_ARABIC)
        .font(FONT_HAFS_SMART)
        .font(FONT_QURAN_NUMBERS)
        .font(FONT_QURAN_TITLES)
        .window_size(Size::new(1360.0, 860.0))
        .run()
}
