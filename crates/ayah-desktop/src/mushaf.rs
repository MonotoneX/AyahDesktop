use std::collections::HashMap;
use std::path::Path;

use ayah_core::arabic::{
    format_ayah_end_marker, format_juz_label, format_page_label, to_arabic_digits,
};
use ayah_core::assets::mushaf_line_image_path;
use ayah_core::models::{Bookmark, MushafPageData, MushafRenderMode, ThemeMode, VerseHighlight};
use ayah_core::quran_repo::QuranRepository;
use iced::alignment::{Horizontal, Vertical};
use iced::mouse;
use iced::widget::canvas::{self, Canvas, Frame, Geometry, Path as CanvasPath};
use iced::widget::{button, column, container, image, row, scrollable, stack, Space};
use iced::{Color, Element, Length, Point, Rectangle, Renderer, Size, Theme};

use crate::theme::{
    ar_center, ar_text, bookmark_highlight_color, hafs_smart_text, list_item_button, mushaf_card,
    AyahPalette,
};

/// Caches decoded (and theme-tinted) 15-line Mushaf page image handles.
#[derive(Default)]
pub struct PageImageCache {
    cache: HashMap<(i32, ThemeMode), Vec<Option<image::Handle>>>,
}

impl PageImageCache {
    pub fn get_or_load(
        &mut self,
        assets_dir: &Path,
        page_number: i32,
        theme: ThemeMode,
    ) -> &[Option<image::Handle>] {
        let key = (page_number, theme);
        self.cache.entry(key).or_insert_with(|| {
            let palette = AyahPalette::for_mode(theme);
            (1..=15)
                .map(|line| {
                    let path = mushaf_line_image_path(assets_dir, page_number, line);
                    load_tinted_png(&path, palette.ink_tint)
                })
                .collect()
        })
    }

    pub fn get_cached(
        &self,
        page_number: i32,
        theme: ThemeMode,
    ) -> Option<&[Option<image::Handle>]> {
        self.cache.get(&(page_number, theme)).map(Vec::as_slice)
    }

    pub fn clear(&mut self) {
        self.cache.clear();
    }
}

/// Loads a Mushaf line PNG and optionally tints non-transparent ink pixels for Dark / Night modes.
fn load_tinted_png(path: &Path, tint: Option<[u8; 3]>) -> Option<image::Handle> {
    let bytes = std::fs::read(path).ok()?;
    let Some([tr, tg, tb]) = tint else {
        return Some(image::Handle::from_bytes(bytes));
    };

    let decoded = ::image::load_from_memory(&bytes).ok()?.to_rgba8();
    let (w, h) = decoded.dimensions();
    let mut raw = decoded.into_raw();
    for px in raw.chunks_exact_mut(4) {
        if px[3] > 0 {
            px[0] = tr;
            px[1] = tg;
            px[2] = tb;
        }
    }
    Some(image::Handle::from_rgba(w, h, raw))
}

/// Interactive Canvas overlay on top of the 15 Mushaf line PNGs:
/// draws verse highlights (selected, playing, bookmarked) and hit-tests mouse clicks to `verse_id`.
struct MushafOverlay {
    highlights: Vec<VerseHighlight>,
    selected_verse: Option<i32>,
    playing_verse: Option<i32>,
    bookmarked_verses: Vec<(i32, Color)>,
    palette: AyahPalette,
}

impl<Message> canvas::Program<Message> for MushafOverlay
where
    Message: From<i32>,
{
    type State = ();

    fn update(
        &self,
        _state: &mut Self::State,
        event: canvas::Event,
        bounds: Rectangle,
        cursor: mouse::Cursor,
    ) -> (canvas::event::Status, Option<Message>) {
        if let canvas::Event::Mouse(mouse::Event::ButtonPressed(mouse::Button::Left)) = event {
            if let Some(pos) = cursor.position_in(bounds) {
                if bounds.width > 0.0 && bounds.height > 0.0 {
                    let line = ((pos.y / bounds.height) * 15.0).floor() as i32;
                    let norm_x = (pos.x / bounds.width).clamp(0.0, 1.0);
                    if let Some(verse_id) =
                        QuranRepository::hit_test_verse(&self.highlights, line, norm_x)
                    {
                        return (canvas::event::Status::Captured, Some(Message::from(verse_id)));
                    }
                }
            }
        }
        (canvas::event::Status::Ignored, None)
    }

    fn draw(
        &self,
        _state: &Self::State,
        renderer: &Renderer,
        _theme: &Theme,
        bounds: Rectangle,
        _cursor: mouse::Cursor,
    ) -> Vec<Geometry> {
        let mut frame = Frame::new(renderer, bounds.size());
        let line_h = bounds.height / 15.0;

        for h in &self.highlights {
            let color = if self.playing_verse == Some(h.verse_id) {
                Some(self.palette.highlight_playing)
            } else if self.selected_verse == Some(h.verse_id) {
                Some(self.palette.highlight_selected)
            } else {
                self.bookmarked_verses
                    .iter()
                    .find(|(vid, _)| *vid == h.verse_id)
                    .map(|(_, c)| *c)
            };

            if let Some(fill_color) = color {
                let x = h.left_x * bounds.width;
                let w = ((h.right_x - h.left_x) * bounds.width).max(4.0);
                let y = (h.line as f32) * line_h + 1.0;
                let rect = CanvasPath::rounded_rectangle(
                    Point::new(x, y),
                    Size::new(w, (line_h - 2.0).max(4.0)),
                    4.0.into(),
                );
                frame.fill(&rect, fill_color);
            }
        }

        vec![frame.into_geometry()]
    }

    fn mouse_interaction(
        &self,
        _state: &Self::State,
        bounds: Rectangle,
        cursor: mouse::Cursor,
    ) -> mouse::Interaction {
        if let Some(pos) = cursor.position_in(bounds) {
            if bounds.width > 0.0 && bounds.height > 0.0 {
                let line = ((pos.y / bounds.height) * 15.0).floor() as i32;
                let norm_x = (pos.x / bounds.width).clamp(0.0, 1.0);
                if QuranRepository::hit_test_verse(&self.highlights, line, norm_x).is_some() {
                    return mouse::Interaction::Pointer;
                }
            }
        }
        mouse::Interaction::default()
    }
}

/// Renders a single Mushaf page (either authentic 15-line PNGs or Uthmanic text reflow).
#[allow(clippy::too_many_arguments)]
pub fn mushaf_page_view<'a, M>(
    page: &'a MushafPageData,
    line_handles: &'a [Option<image::Handle>],
    render_mode: MushafRenderMode,
    palette: AyahPalette,
    selected_verse: Option<i32>,
    playing_verse: Option<i32>,
    bookmarks: &'a [Bookmark],
    on_select_verse: impl Fn(i32) -> M + 'a + Copy,
) -> Element<'a, M>
where
    M: 'a + Clone + From<i32>,
{
    let sura_names = page
        .chapters
        .iter()
        .map(|c| format!("سورة {}", c.arabic_title))
        .collect::<Vec<_>>()
        .join(" • ");

    // Top page header (RTL: Juz on left, Surah name on right)
    let header = row![
        ar_text(format_juz_label(page.info.part_number))
            .size(13)
            .color(palette.text_muted)
            .align_x(Horizontal::Left),
        Space::with_width(Length::Fill),
        ar_text(sura_names)
            .size(14)
            .color(palette.accent)
            .align_x(Horizontal::Right),
    ]
    .align_y(Vertical::Center)
    .padding([6, 16]);

    let body: Element<'a, M> = match render_mode {
        MushafRenderMode::MushafImages => {
            let mut lines_col = column![].spacing(0).width(Length::Fill).height(Length::Fill);
            for handle_opt in line_handles.iter().take(15) {
                if let Some(handle) = handle_opt {
                    lines_col = lines_col.push(
                        image(handle.clone())
                            .width(Length::Fill)
                            .height(Length::FillPortion(1))
                            .content_fit(iced::ContentFit::Fill),
                    );
                } else {
                    lines_col = lines_col.push(Space::with_height(Length::FillPortion(1)));
                }
            }

            let bookmarked_verses: Vec<(i32, Color)> = bookmarks
                .iter()
                .filter(|b| b.page_number == page.info.number)
                .map(|b| (b.verse_id, bookmark_highlight_color(b.color)))
                .collect();

            let overlay = Canvas::new(MushafOverlay {
                highlights: page.highlights.clone(),
                selected_verse,
                playing_verse,
                bookmarked_verses,
                palette,
            })
            .width(Length::Fill)
            .height(Length::Fill);

            container(
                stack![lines_col, overlay]
                    .width(Length::Fill)
                    .height(Length::Fill),
            )
            .width(Length::Fill)
            .height(Length::Fill)
            .padding([4, 14])
            .into()
        }
        MushafRenderMode::UthmanicText => {
            let mut verses_col = column![].spacing(10).width(Length::Fill).padding([8, 18]);
            let mut last_chapter = -1;
            for v in &page.verses {
                if v.chapter_number != last_chapter {
                    last_chapter = v.chapter_number;
                    if let Some(ch) = page.chapters.iter().find(|c| c.number == v.chapter_number) {
                        verses_col = verses_col.push(
                            container(
                                ar_center(format!("سورة {}", ch.arabic_title))
                                    .size(18)
                                    .color(palette.accent),
                            )
                            .width(Length::Fill)
                            .padding([6, 12])
                            .style(move |_| container::Style {
                                background: Some(iced::Background::Color(palette.accent_soft)),
                                border: iced::Border {
                                    color: palette.border,
                                    width: 1.0,
                                    radius: 8.0.into(),
                                },
                                ..Default::default()
                            }),
                        );
                    }
                }

                let is_selected = selected_verse == Some(v.verse_id);
                let is_playing = playing_verse == Some(v.verse_id);
                let use_hafs_smart = !v.hafs_smart_text.is_empty();
                let verse_widget = if use_hafs_smart {
                    hafs_smart_text(&v.hafs_smart_text)
                        .size(26)
                        .line_height(1.85)
                        .width(Length::Fill)
                        .color(palette.text)
                } else {
                    ar_text(format!(
                        "{} {}",
                        v.uthmanic_hafs_text,
                        format_ayah_end_marker(v.verse_number)
                    ))
                    .size(22)
                    .line_height(1.85)
                    .width(Length::Fill)
                    .color(palette.text)
                };
                verses_col = verses_col.push(
                    button(verse_widget)
                        .width(Length::Fill)
                        .padding([8, 12])
                        .style(list_item_button(palette, is_selected || is_playing))
                        .on_press(on_select_verse(v.verse_id)),
                );
            }
            scrollable(verses_col)
                .width(Length::Fill)
                .height(Length::Fill)
                .into()
        }
    };

    // Footer with Arabic page numeral
    let footer = container(
        ar_center(format!(
            "{}  •  {}",
            format_page_label(page.info.number),
            to_arabic_digits(page.info.number)
        ))
        .size(13)
        .color(palette.text_muted),
    )
    .width(Length::Fill)
    .padding([6, 12]);

    container(
        column![header, body, footer]
            .width(Length::Fill)
            .height(Length::Fill),
    )
    .max_width(520)
    .width(Length::Fill)
    .height(Length::Fill)
    .style(move |_| mushaf_card(palette))
    .into()
}
