//! 試験用の画面なし Wayland コンポジタ。Saya のコンポジタ（tawc の fork）が守る規則を同じ Smithay で実装し、
//! 本物の Chrome に当てて確かめる。描画はせず、制御ソケットから大きさ・倍率・状態・タッチ・キーを指示する。
//!
//! 規則:
//! - 表示領域の大きさと全画面の状態は、常にコンポジタが決める。Chrome からの全画面・最大化・大きさ変更の
//!   要求は受け付けず、configure を送り直す（受け付けると kiosk が解けて窓が縮む）。
//! - タッチした面にキーボードのフォーカスを渡す（無いとページの全画面要求が拒否される）。
//!
//! usage: testcomp <wayland-socket-name> <control-socket-path>
//! 制御は 1 行 1 命令で、応答も 1 行:
//!   size W H | scale F | state normal|maximized|fullscreen | tap X Y | down SLOT X Y | move SLOT X Y | up SLOT
//!   key EVDEV_CODE | preedit TEXT | commit TEXT | ime | info | requests     （座標と大きさは論理ピクセル）
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixListener;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use smithay::input::keyboard::{FilterResult, XkbConfig};
use smithay::input::touch::{DownEvent, MotionEvent, UpEvent};
use smithay::input::{Seat, SeatHandler, SeatState};
use smithay::output::{Mode, Output, PhysicalProperties, Scale, Subpixel};
use smithay::reexports::calloop::{channel, timer, EventLoop, Interest, PostAction};
use smithay::reexports::wayland_protocols::xdg::decoration::zv1::server::zxdg_toplevel_decoration_v1::Mode as DecoMode;
use smithay::reexports::wayland_protocols::xdg::shell::server::xdg_toplevel::State as XdgState;
use smithay::reexports::wayland_server::backend::{ClientData, ClientId, DisconnectReason};
use smithay::reexports::wayland_server::protocol::wl_callback::WlCallback;
use smithay::reexports::wayland_server::protocol::{wl_buffer, wl_output, wl_seat, wl_surface::WlSurface};
use smithay::reexports::wayland_server::{Client, Display, DisplayHandle};
use smithay::utils::{Logical, Point, Serial, SERIAL_COUNTER};
use smithay::wayland::buffer::BufferHandler;
use smithay::wayland::compositor::{
    self, BufferAssignment, CompositorClientState, CompositorHandler, CompositorState, SurfaceAttributes,
};
use smithay::wayland::fractional_scale::{self, FractionalScaleHandler, FractionalScaleManagerState};
use smithay::wayland::output::{OutputHandler, OutputManagerState};
use smithay::wayland::shell::xdg::decoration::{XdgDecorationHandler, XdgDecorationState};
use smithay::wayland::shell::xdg::{
    PopupSurface, PositionerState, SurfaceCachedState, ToplevelSurface, XdgShellHandler, XdgShellState,
};
use smithay::wayland::shm::{self, ShmHandler, ShmState};
use smithay::wayland::socket::ListeningSocketSource;
use smithay::reexports::wayland_protocols::wp::text_input::zv3::server::{
    zwp_text_input_manager_v3::{self, ZwpTextInputManagerV3},
    zwp_text_input_v3::{self, ZwpTextInputV3},
};
use smithay::reexports::wayland_server::{DataInit, Dispatch, GlobalDispatch, New, Resource};
use std::sync::Mutex;
use smithay::wayland::viewporter::{ViewportCachedState, ViewporterState};
use smithay::{
    delegate_compositor, delegate_fractional_scale, delegate_output, delegate_seat, delegate_shm,
    delegate_viewporter, delegate_xdg_decoration, delegate_xdg_shell,
};

struct State {
    dh: DisplayHandle,
    compositor_state: CompositorState,
    xdg_shell_state: XdgShellState,
    shm_state: ShmState,
    seat_state: SeatState<State>,
    seat: Seat<State>,
    output: Output,
    toplevel: Option<ToplevelSurface>,
    size: (i32, i32),
    scale: f64,
    fullscreen: bool,
    maximized: bool, // 全画面でないときに最大化の状態を付ける（本家 tawc の挙動）
    buffer: Option<(i32, i32, i32)>, // 最後に受け取った窓のバッファ（幅、高さ、buffer_scale）
    callbacks: Vec<WlCallback>,
    text_inputs: Vec<ZwpTextInputV3>,
    requests: Vec<String>, // Chrome からの要求の記録（試験で確かめる）
    start: Instant,
}

#[derive(Default)]
struct ClientState(CompositorClientState);
impl ClientData for ClientState {
    fn initialized(&self, _: ClientId) {}
    fn disconnected(&self, _: ClientId, _: DisconnectReason) {}
}

impl State {
    fn now(&self) -> u32 {
        self.start.elapsed().as_millis() as u32
    }

    fn configure(&mut self) {
        let Some(t) = &self.toplevel else { return };
        let (size, fullscreen, maximized) = (self.size, self.fullscreen, self.maximized);
        t.with_pending_state(|s| {
            s.size = Some(size.into());
            s.states.set(XdgState::Activated);
            if fullscreen { s.states.set(XdgState::Fullscreen); } else { s.states.unset(XdgState::Fullscreen); }
            if maximized && !fullscreen { s.states.set(XdgState::Maximized); } else { s.states.unset(XdgState::Maximized); }
        });
        t.send_configure();
    }

    fn set_output(&mut self) {
        let (w, h) = self.size;
        let mode = Mode { size: ((w as f64 * self.scale).round() as i32, (h as f64 * self.scale).round() as i32).into(), refresh: 60_000 };
        self.output.change_current_state(Some(mode), None, Some(Scale::Fractional(self.scale)), Some((0, 0).into()));
        self.output.set_preferred(mode);
        if let Some(t) = &self.toplevel {
            let scale = self.scale;
            compositor::with_states(t.wl_surface(), |st| {
                fractional_scale::with_fractional_scale(st, |f| f.set_preferred_scale(scale));
                compositor::send_surface_state(t.wl_surface(), st, scale.ceil() as i32, smithay::utils::Transform::Normal);
            });
        }
    }

    fn root(&self) -> Result<WlSurface, String> {
        self.toplevel.as_ref().map(|t| t.wl_surface().clone()).ok_or_else(|| "no window".into())
    }

    fn touch(&mut self, kind: &str, slot: u32, pos: Point<f64, Logical>) -> Result<(), String> {
        let touch = self.seat.get_touch().unwrap();
        let (serial, time) = (SERIAL_COUNTER.next_serial(), self.now());
        match kind {
            "down" => {
                let root = self.root()?;
                // tawc と同じく、触れた面にキーボードのフォーカスを渡す
                let kb = self.seat.get_keyboard().unwrap();
                let first = kb.current_focus().is_none();
                kb.set_focus(self, Some(root.clone()), serial);
                // Android の入力欄（tawc の InputConnection）の代わり。入力メソッドが無いと Smithay は enter を送らない
                if first {
                    for ti in self.text_inputs.iter().filter(|t| t.id().same_client_as(&root.id())) {
                        ti.enter(&root);
                    }
                }
                touch.down(self, Some((root, (0.0, 0.0).into())), &DownEvent { slot: Some(slot).into(), location: pos, serial, time });
            }
            "move" => touch.motion(self, None, &MotionEvent { slot: Some(slot).into(), location: pos, time }),
            _ => touch.up(self, &UpEvent { slot: Some(slot).into(), serial, time }),
        }
        touch.frame(self);
        Ok(())
    }

    fn command(&mut self, line: &str) -> Result<String, String> {
        let a: Vec<&str> = line.split_whitespace().collect();
        let num = |i: usize| a.get(i).and_then(|s| s.parse::<f64>().ok()).ok_or(format!("bad arg {i}: {line}"));
        match a.first().copied() {
            Some("size") => {
                self.size = (num(1)? as i32, num(2)? as i32);
                self.set_output();
                self.configure();
            }
            Some("scale") => {
                self.scale = num(1)?;
                self.set_output();
                self.configure();
            }
            Some("state") => {
                self.fullscreen = a.get(1) == Some(&"fullscreen");
                self.maximized = a.get(1) == Some(&"maximized");
                self.configure();
            }
            Some("tap") => {
                let p = (num(1)?, num(2)?).into();
                self.touch("down", 0, p)?;
                self.touch("up", 0, p)?;
            }
            Some(k @ ("down" | "move")) => self.touch(k, num(1)? as u32, (num(2)?, num(3)?).into())?,
            Some("up") => self.touch("up", num(1)? as u32, (0.0, 0.0).into())?,
            Some("key") => {
                let code = num(1)? as u32 + 8; // evdev → xkb
                let kb = self.seat.get_keyboard().unwrap();
                for st in [smithay::backend::input::KeyState::Pressed, smithay::backend::input::KeyState::Released] {
                    let (serial, time) = (SERIAL_COUNTER.next_serial(), self.now());
                    kb.input::<(), _>(self, code.into(), st, serial, time, |_, _, _| FilterResult::Forward);
                }
            }
            Some(k @ ("preedit" | "commit")) => {
                let text = line.splitn(2, ' ').nth(1).unwrap_or("").to_string();
                let t = self.active_text_input().ok_or("no active text input")?;
                if k == "preedit" {
                    t.preedit_string(Some(text.clone()), text.len() as i32, text.len() as i32);
                } else {
                    t.preedit_string(None, 0, 0);
                    t.commit_string(Some(text));
                }
                t.done(t.data::<TextInput>().unwrap().0.lock().unwrap().serial);
            }
            Some("ime") => {
                return Ok(format!(r#"{{"active":{}}}"#, self.active_text_input().is_some()));
            }
            Some("info") => {
                let geo = self.toplevel.as_ref().map(|t| {
                    compositor::with_states(t.wl_surface(), |st| {
                        let g = st.cached_state.get::<SurfaceCachedState>().current().geometry;
                        let vp = st.cached_state.get::<ViewportCachedState>().current().dst;
                        (g.map(|g| [g.loc.x, g.loc.y, g.size.w, g.size.h]), vp.map(|s| [s.w, s.h]))
                    })
                });
                let focus = self.seat.get_keyboard().unwrap().current_focus().is_some();
                return Ok(format!(
                    r#"{{"window":{},"geometry":{:?},"viewport":{:?},"buffer":{:?},"size":{:?},"scale":{},"fullscreen":{},"focus":{}}}"#,
                    self.toplevel.is_some(),
                    geo.as_ref().and_then(|g| g.0).map(|v| v.to_vec()).unwrap_or_default(),
                    geo.as_ref().and_then(|g| g.1).map(|v| v.to_vec()).unwrap_or_default(),
                    self.buffer.map(|(w, h, s)| vec![w, h, s]).unwrap_or_default(),
                    [self.size.0, self.size.1],
                    self.scale,
                    self.fullscreen,
                    focus
                ));
            }
            Some("requests") => return Ok(std::mem::take(&mut self.requests).join(",")),
            _ => return Err(format!("unknown command: {line}")),
        }
        Ok("ok".into())
    }

    fn active_text_input(&self) -> Option<ZwpTextInputV3> {
        self.text_inputs.iter().find(|t| t.data::<TextInput>().unwrap().0.lock().unwrap().enabled).cloned()
    }

    /// 受け付けない要求を記録し、コンポジタの決めた状態を送り直す
    fn refuse(&mut self, what: &str) {
        self.requests.push(what.into());
        self.configure();
    }
}

impl CompositorHandler for State {
    fn compositor_state(&mut self) -> &mut CompositorState {
        &mut self.compositor_state
    }
    fn client_compositor_state<'a>(&self, client: &'a Client) -> &'a CompositorClientState {
        &client.get_data::<ClientState>().unwrap().0
    }
    fn commit(&mut self, surface: &WlSurface) {
        let is_root = self.toplevel.as_ref().is_some_and(|t| t.wl_surface() == surface);
        let mut got = None;
        compositor::with_states(surface, |st| {
            let mut attrs = st.cached_state.get::<SurfaceAttributes>();
            let cur = attrs.current();
            self.callbacks.extend(cur.frame_callbacks.drain(..));
            if let Some(BufferAssignment::NewBuffer(buf)) = cur.buffer.take() {
                if is_root {
                    got = shm::with_buffer_contents(&buf, |_, _, d| (d.width, d.height, cur.buffer_scale)).ok();
                }
                buf.release(); // 中身は使わない。返さないと Chrome が次を描けない
            }
        });
        if got.is_some() {
            self.buffer = got;
        }
        // 最初の commit には、コンポジタの決めた大きさで configure を返す
        if let Some(t) = self.toplevel.clone().filter(|_| is_root) {
            if !t.is_initial_configure_sent() {
                self.output.enter(surface);
                self.set_output();
                self.configure();
            }
        }
    }
}

impl BufferHandler for State {
    fn buffer_destroyed(&mut self, _: &wl_buffer::WlBuffer) {}
}
impl ShmHandler for State {
    fn shm_state(&self) -> &ShmState {
        &self.shm_state
    }
}
impl SeatHandler for State {
    type KeyboardFocus = WlSurface;
    type PointerFocus = WlSurface;
    type TouchFocus = WlSurface;
    fn seat_state(&mut self) -> &mut SeatState<Self> {
        &mut self.seat_state
    }
}
impl OutputHandler for State {}
impl FractionalScaleHandler for State {
    fn new_fractional_scale(&mut self, surface: WlSurface) {
        let scale = self.scale;
        compositor::with_states(&surface, |st| fractional_scale::with_fractional_scale(st, |f| f.set_preferred_scale(scale)));
    }
}
impl XdgDecorationHandler for State {
    fn new_decoration(&mut self, t: ToplevelSurface) {
        t.with_pending_state(|s| s.decoration_mode = Some(DecoMode::ServerSide));
    }
    fn request_mode(&mut self, t: ToplevelSurface, _: DecoMode) {
        self.new_decoration(t)
    }
    fn unset_mode(&mut self, t: ToplevelSurface) {
        self.new_decoration(t)
    }
}

impl XdgShellHandler for State {
    fn xdg_shell_state(&mut self) -> &mut XdgShellState {
        &mut self.xdg_shell_state
    }
    fn new_toplevel(&mut self, surface: ToplevelSurface) {
        // shortcut: 窓は 1 枚だけ扱う。Chrome の小窓（拡張のポップアップなど）を扱うときに広げる
        if self.toplevel.as_ref().is_some_and(|t| t.alive()) {
            self.requests.push("extra_toplevel".into());
            return;
        }
        self.toplevel = Some(surface);
    }
    fn toplevel_destroyed(&mut self, surface: ToplevelSurface) {
        if self.toplevel.as_ref() == Some(&surface) {
            self.toplevel = None;
            self.buffer = None;
        }
    }
    fn new_popup(&mut self, surface: PopupSurface, _: PositionerState) {
        let _ = surface.send_configure();
    }
    fn grab(&mut self, _: PopupSurface, _: wl_seat::WlSeat, _: Serial) {}
    fn reposition_request(&mut self, surface: PopupSurface, positioner: PositionerState, token: u32) {
        surface.with_pending_state(|s| s.geometry = positioner.get_geometry());
        surface.send_repositioned(token);
    }
    fn fullscreen_request(&mut self, _: ToplevelSurface, _: Option<wl_output::WlOutput>) {
        self.refuse("fullscreen")
    }
    fn unfullscreen_request(&mut self, _: ToplevelSurface) {
        self.refuse("unfullscreen")
    }
    fn maximize_request(&mut self, _: ToplevelSurface) {
        self.refuse("maximize")
    }
    fn unmaximize_request(&mut self, _: ToplevelSurface) {
        self.refuse("unmaximize")
    }
    fn minimize_request(&mut self, _: ToplevelSurface) {
        self.requests.push("minimize".into())
    }
    fn resize_request(&mut self, _: ToplevelSurface, _: wl_seat::WlSeat, _: Serial, _: smithay::reexports::wayland_protocols::xdg::shell::server::xdg_toplevel::ResizeEdge) {
        self.refuse("resize")
    }
    fn move_request(&mut self, _: ToplevelSurface, _: wl_seat::WlSeat, _: Serial) {
        self.requests.push("move".into())
    }
}

delegate_compositor!(State);
delegate_shm!(State);
delegate_seat!(State);
delegate_output!(State);
delegate_xdg_shell!(State);
delegate_xdg_decoration!(State);
delegate_fractional_scale!(State);
delegate_viewporter!(State);

// 日本語入力の経路（tawc の text_input.rs と同じ text-input-v3）。Smithay 版は入力メソッドのクライアントを前提にするので自前で持つ
#[derive(Default)]
struct TextInput(Mutex<TiState>);
#[derive(Default)]
struct TiState {
    pending: Option<bool>,
    enabled: bool,
    serial: u32,
}

impl GlobalDispatch<ZwpTextInputManagerV3, ()> for State {
    fn bind(_: &mut Self, _: &DisplayHandle, _: &Client, r: New<ZwpTextInputManagerV3>, _: &(), init: &mut DataInit<'_, Self>) {
        init.init(r, ());
    }
}
impl Dispatch<ZwpTextInputManagerV3, ()> for State {
    fn request(st: &mut Self, _: &Client, _: &ZwpTextInputManagerV3, req: zwp_text_input_manager_v3::Request, _: &(), _: &DisplayHandle, init: &mut DataInit<'_, Self>) {
        if let zwp_text_input_manager_v3::Request::GetTextInput { id, .. } = req {
            let ti = init.init(id, TextInput::default());
            // 後から作られた入力にも、フォーカス中なら enter を送る
            if let Some(f) = st.seat.get_keyboard().unwrap().current_focus().filter(|f| f.id().same_client_as(&ti.id())) {
                ti.enter(&f);
            }
            st.text_inputs.push(ti);
        }
    }
}
impl Dispatch<ZwpTextInputV3, TextInput> for State {
    fn request(st: &mut Self, _: &Client, r: &ZwpTextInputV3, req: zwp_text_input_v3::Request, d: &TextInput, _: &DisplayHandle, _: &mut DataInit<'_, Self>) {
        let mut s = d.0.lock().unwrap();
        match req {
            zwp_text_input_v3::Request::Enable => s.pending = Some(true),
            zwp_text_input_v3::Request::Disable => s.pending = Some(false),
            zwp_text_input_v3::Request::Commit => {
                s.serial += 1;
                if let Some(on) = s.pending.take() {
                    if on != s.enabled {
                        st.requests.push(if on { "ime_on" } else { "ime_off" }.into());
                    }
                    s.enabled = on;
                }
            }
            zwp_text_input_v3::Request::Destroy => st.text_inputs.retain(|t| t != r),
            _ => {}
        }
    }
}

type Reply = mpsc::Sender<String>;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (Some(wl_name), Some(ctl_path)) = (args.get(1), args.get(2)) else {
        eprintln!("usage: testcomp <wayland-socket-name> <control-socket-path>");
        std::process::exit(2);
    };
    let mut event_loop: EventLoop<State> = EventLoop::try_new().unwrap();
    let display: Display<State> = Display::new().unwrap();
    let dh = display.handle();

    let mut seat_state = SeatState::new();
    let mut seat = seat_state.new_wl_seat(&dh, "seat0");
    seat.add_keyboard(XkbConfig::default(), 600, 25).unwrap();
    seat.add_touch();
    let output = Output::new(
        "SAYA-1".into(),
        PhysicalProperties { size: (70, 160).into(), subpixel: Subpixel::Unknown, make: "Saya".into(), model: "test".into() },
    );
    output.create_global::<State>(&dh);

    let mut state = State {
        compositor_state: CompositorState::new::<State>(&dh),
        xdg_shell_state: XdgShellState::new::<State>(&dh),
        shm_state: ShmState::new::<State>(&dh, vec![]),
        seat_state,
        seat,
        output,
        toplevel: None,
        size: (412, 892),
        scale: 2.625,
        maximized: false,
        fullscreen: true, // kiosk の Chrome は、全画面の状態でないと通常の窓（最小幅 500）に戻る
        buffer: None,
        callbacks: vec![],
        text_inputs: vec![],
        requests: vec![],
        start: Instant::now(),
        dh: dh.clone(),
    };
    OutputManagerState::new_with_xdg_output::<State>(&dh);
    XdgDecorationState::new::<State>(&dh);
    FractionalScaleManagerState::new::<State>(&dh);
    ViewporterState::new::<State>(&dh);
    dh.create_global::<State, ZwpTextInputManagerV3, ()>(1, ());
    state.set_output();

    let lh = event_loop.handle();
    let socket = ListeningSocketSource::with_name(wl_name).expect("wayland socket");
    lh.insert_source(socket, |stream, _, st| {
        st.dh.insert_client(stream, std::sync::Arc::new(ClientState::default())).unwrap();
    })
    .unwrap();
    lh.insert_source(
        smithay::reexports::calloop::generic::Generic::new(display, Interest::READ, smithay::reexports::calloop::Mode::Level),
        |_, d, st| {
            unsafe { d.get_mut().dispatch_clients(st).unwrap() };
            Ok(PostAction::Continue)
        },
    )
    .unwrap();
    // 60Hz の画面更新として、溜まった frame callback を返す
    lh.insert_source(timer::Timer::immediate(), |_, _, st| {
        let t = st.now();
        for cb in st.callbacks.drain(..) {
            cb.done(t);
        }
        timer::TimeoutAction::ToDuration(Duration::from_millis(16))
    })
    .unwrap();

    let (tx, rx) = channel::channel::<(String, Reply)>();
    lh.insert_source(rx, |ev, _, st| {
        if let channel::Event::Msg((line, reply)) = ev {
            let r = st.command(&line).unwrap_or_else(|e| format!("error: {e}"));
            let _ = reply.send(r);
        }
    })
    .unwrap();
    let _ = std::fs::remove_file(ctl_path);
    let listener = UnixListener::bind(ctl_path).expect("control socket");
    std::thread::spawn(move || {
        for conn in listener.incoming().flatten() {
            let tx = tx.clone();
            std::thread::spawn(move || {
                let mut w = conn.try_clone().unwrap();
                for line in BufReader::new(conn).lines().map_while(Result::ok) {
                    let (rtx, rrx) = mpsc::channel();
                    if tx.send((line, rtx)).is_err() { return; }
                    let r = rrx.recv().unwrap_or_default();
                    if writeln!(w, "{r}").is_err() { return; }
                }
            });
        }
    });
    eprintln!("testcomp: wayland={wl_name} control={ctl_path}");
    event_loop
        .run(None, &mut state, |st| {
            let _ = st.dh.flush_clients();
        })
        .unwrap();
}
