//! 桌面观察线程：在原生侧轮询光标、窗口、屏幕和全屏状态，只在有变化时通知前端。
//! 以前前端每帧都要 IPC 查一次光标，现在空闲时几乎没有 IPC。
//!
//! 覆盖层也归它摆：Windows 铺满所有能去的屏幕，macOS 跟随宠物切换屏幕。屏幕插拔、改排列、
//! 某块屏幕上开了全屏程序时重新摆，并告诉前端坐标怎么换算（desk-screens）。

use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::desktop::{self, Layout, Rect, Screen, Segment};
use crate::platform;

pub const OVERLAY: &str = "overlay";

/// 前端通过命令写入、观察线程读取的状态
#[derive(Default)]
pub struct DeskState {
    /// 可点击区域 [x0, y0, x1, y1]（覆盖层 CSS 像素）：第一个是宠物，后面是气泡之类
    pub hits: Vec<[f64; 4]>,
    pub geometry_revision: u64,
    pub dragging: bool,
    /// 宠物脚下的窗口，需要高频追踪它的位置
    pub carrier: Option<isize>,
    pub manual_hidden: bool,
    /// Physical pixels per CSS pixel, as reported by the overlay WebView.
    pub webview_dpr: Option<f64>,
    /// 前端刚加载完，需要把当前状态全部重发一遍
    pub resync: bool,
    /// 同上，给输入框检测线程用
    pub input_resync: bool,
    /// 覆盖层现在铺在哪儿：输入框检测线程换算坐标用
    pub overlay: Option<OverlayGeo>,
}

impl DeskState {
    // A new WebView cannot release pointer capture or a carrier owned by its predecessor.
    fn take_resync(&mut self) -> bool {
        if !std::mem::take(&mut self.resync) {
            return false;
        }
        self.dragging = false;
        self.hits.clear();
        self.carrier = None;
        true
    }
}

#[derive(Clone, Copy)]
pub struct OverlayGeo {
    /// Overlay bounds in desktop units (Windows pixels; macOS points).
    pub area: Rect,
    pub scale: f64,
    /// 最小的那块屏幕的工作区：判断"输入框大得躲不开"用（几块屏幕加起来比就太宽松了）
    pub screen: Rect,
}

fn overlay_geo(area: Rect, scale: f64, screens: &[Screen]) -> OverlayGeo {
    let screen = screens
        .iter()
        .map(|s| s.work)
        .min_by_key(|r| r.width() as i64 * r.height() as i64)
        .unwrap_or(area);
    OverlayGeo { area, scale, screen }
}

pub type Shared = Arc<Mutex<DeskState>>;

/// 观察线程多久看一轮。每一轮都要问系统光标、窗口在哪儿，macOS 上还会让窗口服务器跟着忙，
/// 所以只在真有东西要跟的时候才看得勤。
#[derive(Clone, Copy, Default)]
struct Pace {
    /// 正拖着宠物
    dragging: bool,
    /// 宠物站在某个窗口上
    carried: bool,
    /// 鼠标键按着：可能正在拖窗口
    pressed: bool,
    /// 光标在宠物或气泡上
    hover: bool,
    /// 光标离最近的可点击区域多远（CSS 像素）
    distance: f64,
    /// 光标、脚下的窗口多久没动了
    cursor_still: Duration,
    carrier_still: Duration,
}

/// 光标离宠物这么近就当它可能要点宠物
const NEAR: f64 = 500.0;
/// 停下来这么久才放慢，免得走走停停时来回切换
const SETTLED: Duration = Duration::from_millis(500);

impl Pace {
    fn interval(&self) -> Duration {
        let window_moving = self.carried && (self.pressed || self.carrier_still < SETTLED);
        let cursor_near = self.hover || (self.distance < NEAR && self.cursor_still < SETTLED);
        Duration::from_millis(if self.dragging || window_moving {
            8
        } else if cursor_near || self.pressed {
            16
        } else {
            33
        })
    }
}

/// 点到矩形的距离，在里面是 0
fn distance_to(r: &[f64; 4], x: f64, y: f64) -> f64 {
    (r[0] - x).max(x - r[2]).max(0.0).hypot((r[1] - y).max(y - r[3]).max(0.0))
}

/// 枚举所有窗口的间隔：有窗口在动、或者按着鼠标键（可能在拖窗口）时看得勤
fn enum_interval(windows_still: Duration, pressed: bool) -> Duration {
    Duration::from_millis(if pressed || windows_still < Duration::from_secs(1) { 100 } else { 250 })
}

#[derive(Serialize, Clone)]
struct PlatformMsg {
    id: i64,
    x0: f64,
    x1: f64,
    y: f64,
}

#[derive(Serialize, Clone)]
struct CarrierMsg {
    id: i64,
    /// 毫秒，观察线程启动后的单调时间
    t: f64,
    left: f64,
    top: f64,
    right: f64,
    gone: bool,
}

#[derive(Serialize, Clone)]
struct DndMsg {
    hidden: bool,
    reason: &'static str,
}

#[derive(Serialize, Clone)]
struct PointMsg {
    x: f64,
    y: f64,
}

/// 一块能去的屏幕的工作区（覆盖层 CSS 像素）
#[derive(Serialize, Clone)]
struct ScreenMsg {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    /// 程序坞两边、工作区下面的空地
    pits: Vec<BoxMsg>,
    viewport: bool,
    primary: bool,
}

#[derive(Serialize, Clone)]
struct BoxMsg {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

/// 覆盖层挪了：旧 CSS 坐标 × k + (dx, dy) = 新 CSS 坐标
#[derive(Serialize, Clone)]
struct RemapMsg {
    k: f64,
    dx: f64,
    dy: f64,
}

#[derive(Serialize, Clone)]
struct ScreensMsg {
    screens: Vec<ScreenMsg>,
    remap: Option<RemapMsg>,
    revision: u64,
}

/// Desktop units ↔ overlay CSS pixels.
#[derive(Clone, Copy, PartialEq)]
struct Geometry {
    area: Rect,
    scale: f64,
}

impl Geometry {
    fn x(&self, px: i32) -> f64 {
        (px - self.area.left) as f64 / self.scale
    }
    fn y(&self, py: i32) -> f64 {
        (py - self.area.top) as f64 / self.scale
    }
    fn screens(&self, list: &[Screen], remap: Option<RemapMsg>, revision: u64) -> ScreensMsg {
        let screens = list
            .iter()
            .map(|s| ScreenMsg {
                left: self.x(s.work.left),
                top: self.y(s.work.top),
                right: self.x(s.work.right),
                bottom: self.y(s.work.bottom),
                pits: s
                    .pits()
                    .iter()
                    .map(|p| BoxMsg {
                        left: self.x(p.left),
                        top: self.y(p.top),
                        right: self.x(p.right),
                        bottom: self.y(p.bottom),
                    })
                    .collect(),
                viewport: cfg!(target_os = "macos") && s.area() == self.area,
                primary: s.primary,
            })
            .collect();
        ScreensMsg { screens, remap, revision }
    }
}

/// layout：建覆盖层时摆好的样子
pub fn spawn(app: AppHandle, shared: Shared, overlay_id: isize, layout: Layout) {
    thread::Builder::new()
        .name("desk-watcher".into())
        .spawn(move || run(app, shared, overlay_id, layout))
        .expect("failed to spawn desk watcher");
}

fn run(app: AppHandle, shared: Shared, overlay_id: isize, layout: Layout) {
    let start = Instant::now();
    let ms = || start.elapsed().as_secs_f64() * 1000.0;
    let mut geo = Geometry { area: layout.rect, scale: platform::window_scale(overlay_id, None) };
    shared.lock().unwrap().overlay = Some(overlay_geo(geo.area, geo.scale, &layout.screens));
    // 前端现在知道的屏幕（坐标按 geo 算的）
    let mut active: Vec<Screen> = layout.screens;
    let mut fullscreen_monitors: Vec<Rect> = Vec::new();
    // 所有屏幕都被全屏程序占了
    let mut all_fullscreen = false;
    let mut last_layout_check: Option<Instant> = None;
    // 自动隐藏的任务栏弹出来/缩回去只改工作区，不等每秒一次的布局检查，单独按 SCREEN_POLL 看。
    // sampled：上一次采样；applied：上一次布局用的
    let mut screens_sampled: Vec<Screen> = Vec::new();
    let mut screens_applied: Vec<Screen> = Vec::new();
    let mut last_screen_poll: Option<Instant> = None;
    // 置顶守卫（每秒）：覆盖层被挤到别的窗口后面就顶回来
    let mut last_topmost_check: Option<Instant> = None;
    let mut topmost_logs = 0;

    let mut ignoring = true;
    let mut hover = false;
    let mut last_cursor = (i32::MIN, i32::MIN);
    let mut last_cursor_emit = start;
    // 上一轮的光标位置，和它、脚下的窗口、可站立的顶边最近一次变化的时刻
    let mut cursor_at = (i32::MIN, i32::MIN);
    let mut cursor_moved = start;
    let mut carrier_moved = start;
    let mut windows_moved = start;
    let mut segments: Vec<Segment> = Vec::new();
    let mut last_enum: Option<Instant> = None;
    let mut last_fullscreen_check: Option<Instant> = None;
    let mut hidden = false;
    let mut carrier_rect: Option<(isize, Rect)> = None;
    let mut revision = 0;

    loop {
        let (mut hits, dragging, carrier, manual_hidden, webview_dpr, resync) = {
            let mut s = shared.lock().unwrap();
            let resync = s.take_resync();
            (s.hits.clone(), s.dragging, s.carrier, s.manual_hidden, s.webview_dpr, resync)
        };
        let Some(win) = app.get_webview_window(OVERLAY) else {
            thread::sleep(Duration::from_millis(100));
            continue;
        };
        let now = Instant::now();
        let mut force_platforms = resync;
        #[cfg(target_os = "macos")]
        let anchor = hits.first().map(|r| {
            (
                geo.area.left as f64 + (r[0] + r[2]) * 0.5 * geo.scale,
                geo.area.top as f64 + (r[1] + r[3]) * 0.5 * geo.scale,
            )
        });
        #[cfg(target_os = "macos")]
        let viewport_changed = desktop::viewport(&active, geo.area, anchor) != geo.area;
        #[cfg(not(target_os = "macos"))]
        let viewport_changed = false;

        // 任务栏（Windows 每 50 毫秒）：滑出来要两三百毫秒，等连续两次采样一样、停稳了再换地面，
        // 不然覆盖层要跟着缩好几次
        let mut sampled_now: Option<Vec<Screen>> = None;
        let screens_changed = if last_screen_poll.map_or(true, |t| now - t >= platform::SCREEN_POLL) {
            last_screen_poll = Some(now);
            let s = platform::screens();
            let settled = s == screens_sampled && s != screens_applied;
            screens_sampled = s.clone();
            sampled_now = Some(s);
            settled
        } else {
            false
        };

        // 哪几块屏幕上有全屏程序（每 0.5 秒）
        let mut fullscreen_changed = false;
        if last_fullscreen_check.map_or(true, |t| now - t >= Duration::from_millis(500)) {
            last_fullscreen_check = Some(now);
            let f = platform::fullscreen_monitors(overlay_id, &screens_sampled);
            if f != fullscreen_monitors {
                fullscreen_monitors = f;
                fullscreen_changed = true;
            }
        }

        // 屏幕布局（每秒；全屏状态、任务栏变了马上）：插拔显示器、改分辨率/缩放/排列、挪任务栏
        let mut next_area = geo.area;
        let mut next_screens = None;
        if viewport_changed
            || fullscreen_changed
            || screens_changed
            || last_layout_check.map_or(true, |t| now - t >= Duration::from_secs(1))
        {
            last_layout_check = Some(now);
            let list = sampled_now.unwrap_or_else(platform::screens);
            screens_applied = list.clone();
            match desktop::layout(&list, &fullscreen_monitors) {
                None => all_fullscreen = true,
                Some(l) => {
                    #[cfg(target_os = "macos")]
                    let l = Layout { rect: desktop::viewport(&l.screens, geo.area, anchor), ..l };
                    all_fullscreen = false;
                    // 被别的东西改了位置/大小（比如系统调整）也摆回去
                    let moved = platform::frame_bounds(overlay_id).is_some_and(|r| {
                        (r.left - l.rect.left).abs() > 2
                            || (r.top - l.rect.top).abs() > 2
                            || (r.right - l.rect.right).abs() > 2
                            || (r.bottom - l.rect.bottom).abs() > 2
                    });
                    if (l.rect == geo.area && !moved) || platform::place_overlay(&win, l.rect).is_ok() {
                        next_area = l.rect;
                        next_screens = Some(l.screens);
                    }
                }
            }
        }

        // Text scaling can change the CSS viewport while the native window stays put.
        let next = Geometry { area: next_area, scale: platform::window_scale(overlay_id, webview_dpr) };
        if next != geo || next_screens.as_ref().is_some_and(|screens| screens != &active) {
            let (k, dx, dy) = desktop::remap(geo.area, geo.scale, next.area, next.scale);
            geo = next;
            if let Some(screens) = next_screens {
                active = screens;
            }
            revision += 1;
            {
                let mut s = shared.lock().unwrap();
                for r in &mut s.hits {
                    *r = [r[0] * k + dx, r[1] * k + dy, r[2] * k + dx, r[3] * k + dy];
                }
                hits = s.hits.clone();
                s.geometry_revision = revision;
                s.overlay = Some(overlay_geo(geo.area, geo.scale, &active));
                s.input_resync = true;
            }
            if !resync {
                let _ = app.emit_to(
                    OVERLAY,
                    "desk-screens",
                    geo.screens(&active, Some(RemapMsg { k, dx, dy }), revision),
                );
            }
            force_platforms = true;
            last_cursor = (i32::MIN, i32::MIN);
            carrier_rect = None;
        }

        if resync {
            // 前端重新加载过：不能信任之前的穿透状态，强制重设
            hover = false;
            last_cursor = (i32::MIN, i32::MIN);
            ignoring = win.set_ignore_cursor_events(true).is_ok();
            let _ = app.emit_to(OVERLAY, "desk-screens", geo.screens(&active, None, revision));
            let _ = app.emit_to(OVERLAY, "desk-dnd", DndMsg { hidden, reason: "sync" });
            let _ = app.emit_to(OVERLAY, "desk-hover", hover);
            carrier_rect = None;
        }

        // 全屏免打扰：所有屏幕都被全屏程序占了才整个藏起来（只占了一块的话，那块已经不在覆盖层里了）
        let want_hidden = all_fullscreen || manual_hidden;
        if want_hidden != hidden {
            hidden = want_hidden;
            let _ = if hidden { win.hide() } else { win.show() };
            let reason = if all_fullscreen { "fullscreen" } else { "manual" };
            let _ = app.emit_to(OVERLAY, "desk-dnd", DndMsg { hidden, reason });
        }
        if hidden {
            thread::sleep(Duration::from_millis(100));
            continue;
        }

        // 置顶守卫：拖着的时候不动 Z 序
        if !dragging && last_topmost_check.map_or(true, |t| now - t >= Duration::from_secs(1)) {
            last_topmost_check = Some(now);
            let pet = hits.first().map(|r| Rect {
                left: geo.area.left + (r[0] * geo.scale).round() as i32,
                top: geo.area.top + (r[1] * geo.scale).round() as i32,
                right: geo.area.left + (r[2] * geo.scale).round() as i32,
                bottom: geo.area.top + (r[3] * geo.scale).round() as i32,
            });
            if let Some(reason) = platform::keep_on_top(overlay_id, pet) {
                // 和别的"总在最前"程序抢的话每秒都会来一次，日志只记前几次
                if topmost_logs < 5 {
                    topmost_logs += 1;
                    let _ = crate::startup::log(&format!("Raised the overlay back to the top: {reason}"));
                }
            }
        }

        let pressed = platform::mouse_pressed();
        let mut distance = f64::INFINITY;
        // 光标：决定点击穿透，顺便给眼睛跟随用（限 15Hz，且只在宠物附近）
        if let Some((cx, cy)) = platform::cursor_pos() {
            let (x, y) = (geo.x(cx), geo.y(cy));
            distance = hits.iter().map(|r| distance_to(r, x, y)).fold(f64::INFINITY, f64::min);
            let over = distance <= 0.0;
            if (cx, cy) != cursor_at {
                cursor_at = (cx, cy);
                cursor_moved = now;
            }
            let want_ignore = !(over || dragging);
            if want_ignore != ignoring && win.set_ignore_cursor_events(want_ignore).is_ok() {
                ignoring = want_ignore;
            }
            if over != hover {
                hover = over;
                let _ = app.emit_to(OVERLAY, "desk-hover", hover);
            }
            let near = hits.first().is_none_or(|r| {
                let (mx, my) = ((r[0] + r[2]) / 2.0, (r[1] + r[3]) / 2.0);
                (x - mx).hypot(y - my) < 1400.0
            });
            if (cx, cy) != last_cursor && near && now - last_cursor_emit >= Duration::from_millis(66) {
                last_cursor = (cx, cy);
                last_cursor_emit = now;
                let _ = app.emit_to(OVERLAY, "desk-cursor", PointMsg { x, y });
            }
        }

        // 脚下的窗口：高频追踪，用来算窗口速度（甩飞）
        match carrier {
            Some(id) => match platform::frame_bounds(id) {
                Some(r) => {
                    if carrier_rect != Some((id, r)) {
                        carrier_rect = Some((id, r));
                        carrier_moved = now;
                        let _ = app.emit_to(
                            OVERLAY,
                            "desk-carrier",
                            CarrierMsg {
                                id: id as i64,
                                t: ms(),
                                left: geo.x(r.left),
                                top: geo.y(r.top),
                                right: geo.x(r.right),
                                gone: false,
                            },
                        );
                    }
                }
                None => {
                    // 窗口被关掉/最小化/切到别的桌面
                    shared.lock().unwrap().carrier = None;
                    carrier_rect = None;
                    let _ = app.emit_to(
                        OVERLAY,
                        "desk-carrier",
                        CarrierMsg { id: id as i64, t: ms(), left: 0.0, top: 0.0, right: 0.0, gone: true },
                    );
                    force_platforms = true;
                }
            },
            None => carrier_rect = None,
        }

        // 可站立的窗口顶边（有窗口在动时 10Hz，平时 4Hz）
        if force_platforms || last_enum.map_or(true, |t| now - t >= enum_interval(now - windows_moved, pressed)) {
            last_enum = Some(now);
            let wins = platform::visible_windows(overlay_id, &screens_sampled);
            let world_area = active.iter().map(|s| s.work).reduce(|a, b| a.union(&b)).unwrap_or(geo.area);
            let segs = desktop::platform_segments(&wins, world_area, (40.0 * geo.scale) as i32);
            if segs != segments {
                windows_moved = now;
            }
            if force_platforms || segs != segments {
                segments = segs;
                let msg: Vec<PlatformMsg> = segments
                    .iter()
                    .map(|s| PlatformMsg { id: s.id as i64, x0: geo.x(s.x0), x1: geo.x(s.x1), y: geo.y(s.y) })
                    .collect();
                let _ = app.emit_to(OVERLAY, "desk-platforms", msg);
            }
        }

        let pace = Pace {
            dragging,
            carried: carrier.is_some(),
            pressed,
            hover,
            distance,
            cursor_still: now - cursor_moved,
            carrier_still: now - carrier_moved,
        };
        thread::sleep(pace.interval());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reload_releases_drag_and_forgets_old_webview_targets() {
        let mut state = DeskState {
            dragging: true,
            hits: vec![[1., 2., 3., 4.]],
            carrier: Some(42),
            manual_hidden: true,
            ..DeskState::default()
        };
        assert!(!state.take_resync());
        assert!(state.dragging);
        state.resync = true;
        assert!(state.take_resync());
        assert!(!state.dragging && state.hits.is_empty() && state.carrier.is_none());
        assert!(state.manual_hidden);
        assert!(!state.take_resync());
    }

    #[test]
    fn polls_fast_only_while_something_is_moving() {
        let ms = |p: Pace| p.interval().as_millis();
        let still = Duration::from_secs(5);
        let calm = Pace { distance: 900.0, cursor_still: still, carrier_still: still, ..Pace::default() };
        assert_eq!(ms(calm), 33);
        // 站在不动的窗口上不用追；一按下鼠标或者窗口动了就全速追
        assert_eq!(ms(Pace { carried: true, ..calm }), 33);
        assert_eq!(ms(Pace { carried: true, pressed: true, ..calm }), 8);
        assert_eq!(ms(Pace { carried: true, carrier_still: Duration::ZERO, ..calm }), 8);
        assert_eq!(ms(Pace { dragging: true, ..calm }), 8);
        // 光标在远处晃不用管，在附近动、停在宠物上时要跟紧
        assert_eq!(ms(Pace { cursor_still: Duration::ZERO, ..calm }), 33);
        assert_eq!(ms(Pace { cursor_still: Duration::ZERO, distance: 100.0, ..calm }), 16);
        assert_eq!(ms(Pace { hover: true, distance: 0.0, ..calm }), 16);
        // 还没有宠物的位置
        assert_eq!(ms(Pace { distance: f64::INFINITY, ..calm }), 33);
    }

    #[test]
    fn distance_is_zero_inside_and_on_the_edge_of_a_hit_rect() {
        let r = [10.0, 20.0, 30.0, 40.0];
        assert_eq!(distance_to(&r, 20.0, 30.0), 0.0);
        assert_eq!(distance_to(&r, 30.0, 40.0), 0.0);
        assert_eq!(distance_to(&r, 33.0, 44.0), 5.0);
        assert_eq!(distance_to(&r, 0.0, 30.0), 10.0);
    }

    #[test]
    fn only_macos_marks_the_screen_covered_by_its_single_viewport() {
        let a = Rect { left: 0, top: 0, right: 800, bottom: 600 };
        let b = Rect { left: 800, right: 1600, ..a };
        let geo = Geometry { area: b, scale: 1.0 };
        let list = [
            Screen { monitor: a, work: a, dock: None, primary: true },
            Screen { monitor: b, work: b, dock: None, primary: false },
        ];
        let msg = geo.screens(&list, None, 1);
        assert!(!msg.screens[0].viewport);
        assert_eq!(msg.screens[1].viewport, cfg!(target_os = "macos"));
    }

    #[cfg(windows)]
    #[test]
    fn text_scaling_keeps_the_work_area_and_cursor_in_webview_css_pixels() {
        let area = Rect { left: 0, top: 0, right: 2560, bottom: 1528 };
        let monitor = Rect { bottom: 1600, ..area };
        let dpr = 1.65;
        let geo = Geometry { area, scale: platform::window_scale(0, Some(dpr)) };
        let screens = geo.screens(&[Screen { monitor, work: area, dock: None, primary: true }], None, 0);
        let screen = &screens.screens[0];

        assert!((screen.right - 1552.0).abs() < 1.0);
        assert!((screen.bottom - 927.0).abs() < 1.0);
        assert_eq!(geo.y(1487), 1487.0 / dpr);

        // A pet at the issue's old y position stays under the same physical pointer.
        let (k, _, dy) = desktop::remap(area, 1.5, area, geo.scale);
        let pet_y = 991.39 * k + dy;
        assert!((pet_y - geo.y(1487)).abs() < 1.0);
        assert!(pet_y < screen.bottom);
    }
}
