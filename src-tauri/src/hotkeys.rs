use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HotkeyAction {
    SilentScreenshot,
    QuickNote,
}

#[derive(Debug, Clone)]
pub struct HotkeyConfig {
    pub enabled: bool,
    pub screenshot_hotkey: String,
    pub quick_note_hotkey: String,
}

/// 将类似 "Ctrl+Alt+S" 的快捷键文本解析为 Win32 (modifiers, virtual_key)
pub fn parse_hotkey(spec: &str) -> Result<(u32, u32), String> {
    const MOD_ALT: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_SHIFT: u32 = 0x0004;
    const MOD_WIN: u32 = 0x0008;
    const MOD_NOREPEAT: u32 = 0x4000;

    let mut mods: u32 = MOD_NOREPEAT;
    let mut vk: Option<u32> = None;

    for raw in spec.split('+') {
        let token = raw.trim();
        if token.is_empty() {
            continue;
        }
        let upper = token.to_ascii_uppercase();
        match upper.as_str() {
            "CTRL" | "CONTROL" => mods |= MOD_CONTROL,
            "ALT" => mods |= MOD_ALT,
            "SHIFT" => mods |= MOD_SHIFT,
            "WIN" | "SUPER" | "META" => mods |= MOD_WIN,
            _ => {
                if vk.is_some() {
                    return Err(format!("快捷键包含多个主键: {}", spec));
                }
                vk = Some(parse_vk(&upper).ok_or_else(|| format!("不支持的按键: {}", token))?);
            }
        }
    }

    let key = vk.ok_or_else(|| format!("快捷键缺少主键: {}", spec))?;
    if (mods & (MOD_ALT | MOD_CONTROL | MOD_SHIFT | MOD_WIN)) == 0 {
        return Err("全局快捷键至少需要包含 Ctrl / Alt / Shift / Win 修饰键之一".to_string());
    }
    Ok((mods, key))
}

fn parse_vk(upper: &str) -> Option<u32> {
    if upper.len() == 1 {
        let b = upper.as_bytes()[0];
        if b.is_ascii_uppercase() || b.is_ascii_digit() {
            return Some(b as u32);
        }
    }
    if let Some(num_str) = upper.strip_prefix('F') {
        if let Ok(n) = num_str.parse::<u32>() {
            if (1..=12).contains(&n) {
                return Some(0x70 + (n - 1));
            }
        }
    }
    match upper {
        "SPACE" => Some(0x20),
        "INSERT" | "INS" => Some(0x2D),
        "DELETE" | "DEL" => Some(0x2E),
        "HOME" => Some(0x24),
        "END" => Some(0x23),
        "PAGEUP" | "PGUP" => Some(0x21),
        "PAGEDOWN" | "PGDN" => Some(0x22),
        "PRINTSCREEN" | "PRTSC" => Some(0x2C),
        "PAUSE" => Some(0x13),
        "OEM_3" | "`" | "~" => Some(0xC0),
        "-" | "MINUS" => Some(0xBD),
        "=" | "EQUAL" => Some(0xBB),
        "[" => Some(0xDB),
        "]" => Some(0xDD),
        ";" => Some(0xBA),
        "'" => Some(0xDE),
        "," => Some(0xBC),
        "." => Some(0xBE),
        "/" => Some(0xBF),
        "\\" => Some(0xDC),
        _ => None,
    }
}

#[cfg(target_os = "windows")]
mod win_manager {
    use super::*;
    use std::sync::mpsc;

    type HWND = isize;
    type BOOL = i32;

    const WM_HOTKEY: u32 = 0x0312;
    const WM_APP_RELOAD: u32 = 0x8001;
    const ID_SILENT_SCREENSHOT: i32 = 1001;
    const ID_QUICK_NOTE: i32 = 1002;

    #[repr(C)]
    #[derive(Default)]
    struct POINT {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct MSG {
        hwnd: HWND,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        pt: POINT,
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn RegisterHotKey(hwnd: HWND, id: i32, fs_modifiers: u32, vk: u32) -> BOOL;
        fn UnregisterHotKey(hwnd: HWND, id: i32) -> BOOL;
        fn GetMessageW(lp_msg: *mut MSG, hwnd: HWND, min: u32, max: u32) -> BOOL;
        fn PeekMessageW(
            lp_msg: *mut MSG,
            hwnd: HWND,
            min: u32,
            max: u32,
            remove_msg: u32,
        ) -> BOOL;
        fn PostThreadMessageW(
            id_thread: u32,
            msg: u32,
            w_param: usize,
            l_param: isize,
        ) -> BOOL;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentThreadId() -> u32;
    }

    pub struct HotkeyManager {
        thread_id: u32,
        pending_config: Arc<Mutex<HotkeyConfig>>,
        last_status: Arc<Mutex<Vec<String>>>,
    }

    impl HotkeyManager {
        pub fn start<F>(initial: HotkeyConfig, on_trigger: F) -> Self
        where
            F: Fn(HotkeyAction) + Send + Sync + 'static,
        {
            let pending_config = Arc::new(Mutex::new(initial));
            let last_status = Arc::new(Mutex::new(Vec::new()));
            let cfg_clone = pending_config.clone();
            let status_clone = last_status.clone();
            let (tx, rx) = mpsc::channel::<u32>();

            std::thread::spawn(move || unsafe {
                // 创建线程消息队列
                let mut init_msg = MSG::default();
                PeekMessageW(&mut init_msg, 0, 0, 0, 0);
                let tid = GetCurrentThreadId();
                let _ = tx.send(tid);

                let apply = |cfg: &HotkeyConfig| -> Vec<String> {
                    let _ = UnregisterHotKey(0, ID_SILENT_SCREENSHOT);
                    let _ = UnregisterHotKey(0, ID_QUICK_NOTE);
                    let mut warnings = Vec::new();
                    if !cfg.enabled {
                        return warnings;
                    }
                    match parse_hotkey(&cfg.screenshot_hotkey) {
                        Ok((mods, vk)) => {
                            if RegisterHotKey(0, ID_SILENT_SCREENSHOT, mods, vk) == 0 {
                                warnings.push(format!(
                                    "静默截图快捷键 {} 注册失败（可能被其他程序占用）",
                                    cfg.screenshot_hotkey
                                ));
                            }
                        }
                        Err(e) => warnings.push(e),
                    }
                    if cfg.quick_note_hotkey.eq_ignore_ascii_case(&cfg.screenshot_hotkey) {
                        warnings.push("悬浮速记快捷键不能与静默截图快捷键相同".to_string());
                    } else {
                        match parse_hotkey(&cfg.quick_note_hotkey) {
                            Ok((mods, vk)) => {
                                if RegisterHotKey(0, ID_QUICK_NOTE, mods, vk) == 0 {
                                    warnings.push(format!(
                                        "悬浮速记快捷键 {} 注册失败（可能被其他程序占用）",
                                        cfg.quick_note_hotkey
                                    ));
                                }
                            }
                            Err(e) => warnings.push(e),
                        }
                    }
                    warnings
                };

                {
                    let cfg = cfg_clone.lock().unwrap().clone();
                    let w = apply(&cfg);
                    *status_clone.lock().unwrap() = w;
                }

                let mut msg = MSG::default();
                while GetMessageW(&mut msg, 0, 0, 0) > 0 {
                    if msg.message == WM_APP_RELOAD {
                        let cfg = cfg_clone.lock().unwrap().clone();
                        let w = apply(&cfg);
                        *status_clone.lock().unwrap() = w;
                    } else if msg.message == WM_HOTKEY {
                        match msg.w_param as i32 {
                            ID_SILENT_SCREENSHOT => on_trigger(HotkeyAction::SilentScreenshot),
                            ID_QUICK_NOTE => on_trigger(HotkeyAction::QuickNote),
                            _ => {}
                        }
                    }
                }
            });

            let thread_id = rx.recv().unwrap_or(0);
            Self {
                thread_id,
                pending_config,
                last_status,
            }
        }

        pub fn reload(&self, config: HotkeyConfig) {
            *self.pending_config.lock().unwrap() = config;
            if self.thread_id != 0 {
                unsafe {
                    PostThreadMessageW(self.thread_id, WM_APP_RELOAD, 0, 0);
                }
            }
        }

        pub fn warnings(&self) -> Vec<String> {
            self.last_status.lock().unwrap().clone()
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win_manager {
    use super::*;

    pub struct HotkeyManager;

    impl HotkeyManager {
        pub fn start<F>(_initial: HotkeyConfig, _on_trigger: F) -> Self
        where
            F: Fn(HotkeyAction) + Send + Sync + 'static,
        {
            Self
        }
        pub fn reload(&self, _config: HotkeyConfig) {}
        pub fn warnings(&self) -> Vec<String> {
            Vec::new()
        }
    }
}

pub use win_manager::HotkeyManager;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_valid_hotkeys() {
        let (m1, k1) = parse_hotkey("Ctrl+Alt+S").unwrap();
        assert_eq!(k1, b'S' as u32);
        assert_ne!(m1 & 0x0002, 0);
        assert_ne!(m1 & 0x0001, 0);

        let (m2, k2) = parse_hotkey("Shift+Ctrl+F9").unwrap();
        assert_eq!(k2, 0x78);
        assert_ne!(m2 & 0x0004, 0);
    }

    #[test]
    fn reject_modifierless_hotkey() {
        assert!(parse_hotkey("F9").is_err());
        assert!(parse_hotkey("Ctrl+").is_err());
    }
}
