use std::fs::File;
use std::io::BufWriter;
use std::path::Path;

#[derive(Debug, Clone)]
pub struct CaptureResult {
    pub width: u32,
    pub height: u32,
    pub used_magpie: bool,
    #[allow(dead_code)]
    pub mode_used: &'static str,
}

#[cfg(target_os = "windows")]
mod win {
    use super::*;
    use std::ffi::c_void;

    type HWND = isize;
    type HDC = isize;
    type HBITMAP = isize;
    type HGDIOBJ = isize;
    type HMONITOR = isize;
    type BOOL = i32;

    const SRCCOPY: u32 = 0x00CC0020;
    const DIB_RGB_COLORS: u32 = 0;
    const BI_RGB: u32 = 0;
    const SM_CXSCREEN: i32 = 0;
    const SM_CYSCREEN: i32 = 1;
    const MONITOR_DEFAULTTONEAREST: u32 = 2;
    const SPI_GETWORKAREA: u32 = 0x0030;
    const WS_EX_TRANSPARENT: isize = 0x00000020;
    const WS_EX_TOOLWINDOW: isize = 0x00000080;
    const WS_EX_TOPMOST: isize = 0x00000008;
    const WS_EX_NOACTIVATE: isize = 0x08000000;
    const WS_EX_LAYERED: isize = 0x00080000;
    const WS_POPUP: u32 = 0x80000000;
    const SW_HIDE: i32 = 0;
    const SW_SHOWNOACTIVATE: i32 = 4;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const LWA_ALPHA: u32 = 0x00000002;
    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
    const DWMWCP_ROUND: u32 = 2;
    const WM_PAINT: u32 = 0x000F;
    const WM_DESTROY: u32 = 0x0002;
    const WM_TIMER: u32 = 0x0113;
    const WM_ERASEBKGND: u32 = 0x0014;
    const TRANSPARENT_BK: i32 = 1;
    const DT_LEFT: u32 = 0x00000000;
    const DT_SINGLELINE: u32 = 0x00000020;
    const DT_END_ELLIPSIS: u32 = 0x00008000;
    const DT_NOPREFIX: u32 = 0x00000800;
    const FW_SEMIBOLD: i32 = 600;
    const FW_NORMAL: i32 = 400;
    const DEFAULT_CHARSET: u32 = 1;
    const CLEARTYPE_QUALITY: u32 = 5;
    const PS_SOLID: i32 = 0;

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct RECT {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct POINT {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    struct MONITORINFO {
        cb_size: u32,
        rc_monitor: RECT,
        rc_work: RECT,
        dw_flags: u32,
    }

    #[repr(C)]
    struct BITMAPINFOHEADER {
        bi_size: u32,
        bi_width: i32,
        bi_height: i32,
        bi_planes: u16,
        bi_bit_count: u16,
        bi_compression: u32,
        bi_size_image: u32,
        bi_x_pels_per_meter: i32,
        bi_y_pels_per_meter: i32,
        bi_clr_used: u32,
        bi_clr_important: u32,
    }

    #[repr(C)]
    struct RGBQUAD {
        rgb_blue: u8,
        rgb_green: u8,
        rgb_red: u8,
        rgb_reserved: u8,
    }

    #[repr(C)]
    struct BITMAPINFO {
        bmi_header: BITMAPINFOHEADER,
        bmi_colors: [RGBQUAD; 1],
    }

    #[repr(C)]
    struct PAINTSTRUCT {
        hdc: HDC,
        f_erase: BOOL,
        rc_paint: RECT,
        f_restore: BOOL,
        f_inc_update: BOOL,
        rgb_reserved: [u8; 32],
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

    #[repr(C)]
    struct WNDCLASSW {
        style: u32,
        lpfn_wnd_proc: Option<unsafe extern "system" fn(HWND, u32, usize, isize) -> isize>,
        cb_cls_extra: i32,
        cb_wnd_extra: i32,
        h_instance: isize,
        h_icon: isize,
        h_cursor: isize,
        hbr_background: isize,
        lpsz_menu_name: *const u16,
        lpsz_class_name: *const u16,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetModuleHandleW(lp_module_name: *const u16) -> isize;
    }

    #[repr(C)]
    struct GUID {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    struct GdiplusStartupInput {
        gdiplus_version: u32,
        debug_event_callback: usize,
        suppress_background_thread: BOOL,
        suppress_external_codecs: BOOL,
    }

    #[repr(C)]
    struct EncoderParameter {
        guid: GUID,
        number_of_values: u32,
        value_type: u32,
        value: *const c_void,
    }

    #[repr(C)]
    struct EncoderParameters {
        count: u32,
        parameter: [EncoderParameter; 1],
    }

    const CLSID_JPEG_ENCODER: GUID = GUID {
        data1: 0x557CF401,
        data2: 0x1A04,
        data3: 0x11D3,
        data4: [0x9A, 0x73, 0x00, 0x00, 0xF8, 0x1E, 0xF3, 0x2E],
    };

    const ENCODER_QUALITY_GUID: GUID = GUID {
        data1: 0x1D5BE4B5,
        data2: 0xFA4A,
        data3: 0x452D,
        data4: [0x9C, 0xDD, 0x5D, 0xB3, 0x51, 0x05, 0xE7, 0xEB],
    };

    const ENCODER_VALUE_TYPE_LONG: u32 = 4;

    #[link(name = "gdiplus")]
    unsafe extern "system" {
        fn GdiplusStartup(
            token: *mut usize,
            input: *const GdiplusStartupInput,
            output: *mut c_void,
        ) -> i32;
        fn GdiplusShutdown(token: usize);
        fn GdipCreateBitmapFromHBITMAP(
            hbm: HBITMAP,
            hpal: isize,
            bitmap: *mut *mut c_void,
        ) -> i32;
        fn GdipSaveImageToFile(
            image: *mut c_void,
            filename: *const u16,
            clsid_encoder: *const GUID,
            encoder_params: *const EncoderParameters,
        ) -> i32;
        fn GdipDisposeImage(image: *mut c_void) -> i32;
    }

    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: HWND,
            dw_attribute: u32,
            pv_attribute: *const c_void,
            cb_attribute: u32,
        ) -> i32;
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetDC(hwnd: HWND) -> HDC;
        fn ReleaseDC(hwnd: HWND, hdc: HDC) -> i32;
        fn GetForegroundWindow() -> HWND;
        fn GetClassNameW(hwnd: HWND, class_name: *mut u16, max_count: i32) -> i32;
        fn FindWindowW(lp_class_name: *const u16, lp_window_name: *const u16) -> HWND;
        fn IsWindowVisible(hwnd: HWND) -> BOOL;
        fn IsIconic(hwnd: HWND) -> BOOL;
        fn GetClientRect(hwnd: HWND, lp_rect: *mut RECT) -> BOOL;
        fn ClientToScreen(hwnd: HWND, lp_point: *mut POINT) -> BOOL;
        fn GetWindowThreadProcessId(hwnd: HWND, lpdw_process_id: *mut u32) -> u32;
        fn MonitorFromWindow(hwnd: HWND, dw_flags: u32) -> HMONITOR;
        fn GetMonitorInfoW(hmonitor: HMONITOR, lpmi: *mut MONITORINFO) -> BOOL;
        fn GetSystemMetrics(n_index: i32) -> i32;
        fn GetDpiForWindow(hwnd: HWND) -> u32;
        fn SystemParametersInfoW(
            ui_action: u32,
            ui_param: u32,
            pv_param: *mut c_void,
            f_win_ini: u32,
        ) -> BOOL;
        fn SetWindowPos(
            hwnd: HWND,
            hwnd_insert_after: HWND,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            u_flags: u32,
        ) -> BOOL;
        fn ShowWindow(hwnd: HWND, n_cmd_show: i32) -> BOOL;
        fn RegisterClassW(lp_wnd_class: *const WNDCLASSW) -> u16;
        fn CreateWindowExW(
            dw_ex_style: u32,
            lp_class_name: *const u16,
            lp_window_name: *const u16,
            dw_style: u32,
            x: i32,
            y: i32,
            n_width: i32,
            n_height: i32,
            h_wnd_parent: HWND,
            h_menu: isize,
            h_instance: isize,
            lp_param: *mut c_void,
        ) -> HWND;
        fn DestroyWindow(hwnd: HWND) -> BOOL;
        fn DefWindowProcW(hwnd: HWND, msg: u32, w_param: usize, l_param: isize) -> isize;
        fn PostQuitMessage(n_exit_code: i32);
        fn GetMessageW(lp_msg: *mut MSG, hwnd: HWND, min: u32, max: u32) -> BOOL;
        fn TranslateMessage(lp_msg: *const MSG) -> BOOL;
        fn DispatchMessageW(lp_msg: *const MSG) -> isize;
        fn SetTimer(hwnd: HWND, id_event: usize, u_elapse: u32, lp_timer_func: isize) -> usize;
        fn KillTimer(hwnd: HWND, id_event: usize) -> BOOL;
        fn BeginPaint(hwnd: HWND, lp_paint: *mut PAINTSTRUCT) -> HDC;
        fn EndPaint(hwnd: HWND, lp_paint: *const PAINTSTRUCT) -> BOOL;
        fn SetLayeredWindowAttributes(hwnd: HWND, cr_key: u32, b_alpha: u8, dw_flags: u32) -> BOOL;
        fn FillRect(hdc: HDC, lprc: *const RECT, hbr: HGDIOBJ) -> i32;
        fn DrawTextW(
            hdc: HDC,
            lpch_text: *const u16,
            cch_text: i32,
            lprc: *mut RECT,
            format: u32,
        ) -> i32;
        fn InvalidateRect(hwnd: HWND, lp_rect: *const RECT, b_erase: BOOL) -> BOOL;
    }

    #[link(name = "gdi32")]
    unsafe extern "system" {
        fn CreateCompatibleDC(hdc: HDC) -> HDC;
        fn DeleteDC(hdc: HDC) -> BOOL;
        fn CreateCompatibleBitmap(hdc: HDC, cx: i32, cy: i32) -> HBITMAP;
        fn SelectObject(hdc: HDC, h: HGDIOBJ) -> HGDIOBJ;
        fn DeleteObject(ho: HGDIOBJ) -> BOOL;
        fn BitBlt(
            hdc: HDC,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            hdc_src: HDC,
            x1: i32,
            y1: i32,
            rop: u32,
        ) -> BOOL;
        fn GetDIBits(
            hdc: HDC,
            hbm: HBITMAP,
            start: u32,
            c_lines: u32,
            lpv_bits: *mut c_void,
            lpbmi: *mut BITMAPINFO,
            usage: u32,
        ) -> i32;
        fn CreateSolidBrush(color: u32) -> HGDIOBJ;
        fn CreatePen(i_style: i32, c_width: i32, color: u32) -> HGDIOBJ;
        fn RoundRect(
            hdc: HDC,
            left: i32,
            top: i32,
            right: i32,
            bottom: i32,
            width: i32,
            height: i32,
        ) -> BOOL;
        fn MoveToEx(hdc: HDC, x: i32, y: i32, lppt: *mut POINT) -> BOOL;
        fn LineTo(hdc: HDC, x: i32, y: i32) -> BOOL;
        fn SetBkMode(hdc: HDC, mode: i32) -> i32;
        fn SetTextColor(hdc: HDC, color: u32) -> u32;
        fn CreateFontW(
            c_height: i32,
            c_width: i32,
            c_escapement: i32,
            c_orientation: i32,
            c_weight: i32,
            b_italic: u32,
            b_underline: u32,
            b_strike_out: u32,
            i_char_set: u32,
            i_out_precision: u32,
            i_clip_precision: u32,
            i_quality: u32,
            i_pitch_and_family: u32,
            psz_face_name: *const u16,
        ) -> HGDIOBJ;
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn monitor_rect_for_window(hwnd: HWND) -> Option<RECT> {
        unsafe {
            let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            if mon == 0 {
                return None;
            }
            let mut info = MONITORINFO {
                cb_size: std::mem::size_of::<MONITORINFO>() as u32,
                rc_monitor: RECT::default(),
                rc_work: RECT::default(),
                dw_flags: 0,
            };
            if GetMonitorInfoW(mon, &mut info) != 0 {
                let w = info.rc_monitor.right - info.rc_monitor.left;
                let h = info.rc_monitor.bottom - info.rc_monitor.top;
                if w > 0 && h > 0 {
                    return Some(info.rc_monitor);
                }
            }
            None
        }
    }

    fn primary_screen_rect() -> RECT {
        unsafe {
            RECT {
                left: 0,
                top: 0,
                right: GetSystemMetrics(SM_CXSCREEN).max(1),
                bottom: GetSystemMetrics(SM_CYSCREEN).max(1),
            }
        }
    }

    // Magpie v0.9 ~ v0.11+ 标准缩放宿主窗口类名
    const MAGPIE_CLASSES: [&str; 2] = [
        "Window_Magpie_967EB565-6F73-4E94-AE53-00CC42592A22",
        "Magpie.ScalingWindow",
    ];

    fn window_pid(hwnd: HWND) -> Option<u32> {
        let mut pid = 0;
        let thread_id = unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        (thread_id != 0 && pid != 0 && pid != std::process::id()).then_some(pid)
    }

    fn is_magpie_scaling_window(hwnd: HWND) -> bool {
        let mut name = [0u16; 256];
        let len = unsafe { GetClassNameW(hwnd, name.as_mut_ptr(), name.len() as i32) };
        len > 0
            && MAGPIE_CLASSES.iter().any(|class| {
                class
                    .encode_utf16()
                    .eq(name[..len as usize].iter().copied())
            })
    }

    pub fn foreground_window_owner() -> (isize, Option<u32>, bool) {
        let hwnd = unsafe { GetForegroundWindow() };
        match window_pid(hwnd) {
            Some(pid) => (hwnd, Some(pid), is_magpie_scaling_window(hwnd)),
            None => (hwnd, None, false),
        }
    }

    fn detect_magpie_rect() -> Option<RECT> {
        unsafe {
            for cls in MAGPIE_CLASSES {
                let wide = to_wide(cls);
                let hwnd = FindWindowW(wide.as_ptr(), std::ptr::null());
                if hwnd != 0 && IsWindowVisible(hwnd) != 0 {
                    if let Some(rc) = monitor_rect_for_window(hwnd) {
                        return Some(rc);
                    }
                }
            }
        }
        None
    }

    fn foreground_client_rect() -> Option<RECT> {
        let hwnd = unsafe { GetForegroundWindow() };
        let client = window_client_rect(hwnd)?;
        unsafe {
            let mut top_left = POINT { x: 0, y: 0 };
            if ClientToScreen(hwnd, &mut top_left) == 0 {
                return None;
            }
            Some(RECT {
                left: top_left.x,
                top: top_left.y,
                right: top_left.x + client.right,
                bottom: top_left.y + client.bottom,
            })
        }
    }

    fn window_client_rect(hwnd: HWND) -> Option<RECT> {
        window_pid(hwnd)?;
        unsafe {
            if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
                return None;
            }
            let mut client = RECT::default();
            if GetClientRect(hwnd, &mut client) == 0 || client.right < 160 || client.bottom < 120 {
                return None;
            }
            Some(client)
        }
    }

    unsafe fn save_hbitmap_as_jpeg(hbm: HBITMAP, dest_path: &Path, quality: u32) -> Result<(), String> {
        let mut token: usize = 0;
        let startup = GdiplusStartupInput {
            gdiplus_version: 1,
            debug_event_callback: 0,
            suppress_background_thread: 0,
            suppress_external_codecs: 0,
        };
        let status = unsafe { GdiplusStartup(&mut token, &startup, std::ptr::null_mut()) };
        if status != 0 {
            return Err(format!("GDI+ 初始化失败: {}", status));
        }

        let mut gp_bitmap: *mut c_void = std::ptr::null_mut();
        let st_create = unsafe { GdipCreateBitmapFromHBITMAP(hbm, 0, &mut gp_bitmap) };
        if st_create != 0 || gp_bitmap.is_null() {
            unsafe { GdiplusShutdown(token) };
            return Err(format!("GDI+ 创建位图失败: {}", st_create));
        }

        let q = quality.clamp(60, 100);
        let params = EncoderParameters {
            count: 1,
            parameter: [EncoderParameter {
                guid: ENCODER_QUALITY_GUID,
                number_of_values: 1,
                value_type: ENCODER_VALUE_TYPE_LONG,
                value: &q as *const u32 as *const c_void,
            }],
        };

        let wide_path = to_wide(&dest_path.to_string_lossy());
        let st_save = unsafe {
            GdipSaveImageToFile(
                gp_bitmap,
                wide_path.as_ptr(),
                &CLSID_JPEG_ENCODER,
                &params,
            )
        };

        unsafe {
            GdipDisposeImage(gp_bitmap);
            GdiplusShutdown(token);
        }

        if st_save != 0 {
            return Err(format!("GDI+ 保存 JPG 失败: {}", st_save));
        }
        Ok(())
    }

    pub fn capture_screen_to_file(
        dest_path: &Path,
        mode: &str,
        format: &str,
    ) -> Result<CaptureResult, String> {
        let (rect, used_magpie, mode_used) = match mode {
            "screen" => {
                let fg = unsafe { GetForegroundWindow() };
                let r = if fg != 0 {
                    monitor_rect_for_window(fg).unwrap_or_else(primary_screen_rect)
                } else {
                    primary_screen_rect()
                };
                (r, false, "screen")
            }
            "window" => {
                if let Some(r) = foreground_client_rect() {
                    (r, false, "window")
                } else {
                    (primary_screen_rect(), false, "screen")
                }
            }
            _ => {
                // auto 模式：优先检测 Magpie 超分全屏，其次前台游戏窗口客户区，最后兜底主屏
                if let Some(r) = detect_magpie_rect() {
                    (r, true, "magpie_screen")
                } else if let Some(r) = foreground_client_rect() {
                    (r, false, "window")
                } else {
                    let fg = unsafe { GetForegroundWindow() };
                    let r = if fg != 0 {
                        monitor_rect_for_window(fg).unwrap_or_else(primary_screen_rect)
                    } else {
                        primary_screen_rect()
                    };
                    (r, false, "screen")
                }
            }
        };

        capture_rect_to_file(dest_path, format, rect, 0, used_magpie, mode_used)
    }

    pub fn capture_window_to_file(
        dest_path: &Path,
        hwnd: isize,
        expected_pid: u32,
        is_magpie: bool,
        mode: &str,
        format: &str,
    ) -> Result<CaptureResult, String> {
        if window_pid(hwnd) != Some(expected_pid)
            || is_magpie_scaling_window(hwnd) != is_magpie
            || unsafe { IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 }
        {
            return Err("已确认的游戏窗口不可用".into());
        }

        let used_magpie = is_magpie && !matches!(mode, "screen" | "window");
        if mode == "screen" || used_magpie {
            let rect = monitor_rect_for_window(hwnd).ok_or("无法获取游戏窗口所在屏幕")?;
            let mode_used = if used_magpie { "magpie_screen" } else { "screen" };
            capture_rect_to_file(dest_path, format, rect, 0, used_magpie, mode_used)
        } else {
            let rect = window_client_rect(hwnd).ok_or("无法获取已确认的游戏窗口客户区")?;
            capture_rect_to_file(dest_path, format, rect, hwnd, false, "window")
        }
    }

    fn capture_rect_to_file(
        dest_path: &Path,
        format: &str,
        rect: RECT,
        source_window: HWND,
        used_magpie: bool,
        mode_used: &'static str,
    ) -> Result<CaptureResult, String> {
        let width = (rect.right - rect.left).max(1) as u32;
        let height = (rect.bottom - rect.top).max(1) as u32;
        let use_jpeg = format != "png";

        if let Some(parent) = dest_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }

        unsafe {
            let screen_dc = GetDC(source_window);
            if screen_dc == 0 {
                return Err("获取屏幕上下文失败".to_string());
            }
            let mem_dc = CreateCompatibleDC(screen_dc);
            if mem_dc == 0 {
                ReleaseDC(source_window, screen_dc);
                return Err("创建内存画布失败".to_string());
            }
            let hbm = CreateCompatibleBitmap(screen_dc, width as i32, height as i32);
            if hbm == 0 {
                DeleteDC(mem_dc);
                ReleaseDC(source_window, screen_dc);
                return Err("创建位图缓冲失败".to_string());
            }
            let old_obj = SelectObject(mem_dc, hbm);
            let ok = BitBlt(
                mem_dc,
                0,
                0,
                width as i32,
                height as i32,
                screen_dc,
                rect.left,
                rect.top,
                SRCCOPY,
            );
            if ok == 0 {
                SelectObject(mem_dc, old_obj);
                DeleteObject(hbm);
                DeleteDC(mem_dc);
                ReleaseDC(source_window, screen_dc);
                return Err("截屏 BitBlt 失败".to_string());
            }

            if use_jpeg {
                // 先将 hbm 从 mem_dc 选出再交给 GDI+ 编码，直接省去像素拷贝，2K 仅 ~400KB 且极快
                SelectObject(mem_dc, old_obj);
                let jpg_res = save_hbitmap_as_jpeg(hbm, dest_path, 92);
                DeleteObject(hbm);
                DeleteDC(mem_dc);
                ReleaseDC(source_window, screen_dc);
                jpg_res?;
                return Ok(CaptureResult {
                    width,
                    height,
                    used_magpie,
                    mode_used,
                });
            }

            let mut bgra = vec![0u8; (width as usize) * (height as usize) * 4];
            let mut bmi = BITMAPINFO {
                bmi_header: BITMAPINFOHEADER {
                    bi_size: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    bi_width: width as i32,
                    bi_height: -(height as i32), // top-down
                    bi_planes: 1,
                    bi_bit_count: 32,
                    bi_compression: BI_RGB,
                    bi_size_image: 0,
                    bi_x_pels_per_meter: 0,
                    bi_y_pels_per_meter: 0,
                    bi_clr_used: 0,
                    bi_clr_important: 0,
                },
                bmi_colors: [RGBQUAD {
                    rgb_blue: 0,
                    rgb_green: 0,
                    rgb_red: 0,
                    rgb_reserved: 0,
                }],
            };

            let scanlines = GetDIBits(
                mem_dc,
                hbm,
                0,
                height,
                bgra.as_mut_ptr() as *mut c_void,
                &mut bmi,
                DIB_RGB_COLORS,
            );

            SelectObject(mem_dc, old_obj);
            DeleteObject(hbm);
            DeleteDC(mem_dc);
            ReleaseDC(source_window, screen_dc);

            if scanlines == 0 {
                return Err("读取截屏像素数据失败".to_string());
            }

            // BGRA -> RGB
            let pixel_count = (width as usize) * (height as usize);
            let mut rgb = Vec::with_capacity(pixel_count * 3);
            for chunk in bgra.chunks_exact(4) {
                rgb.push(chunk[2]);
                rgb.push(chunk[1]);
                rgb.push(chunk[0]);
            }

            let file = File::create(dest_path).map_err(|e| format!("创建截图文件失败: {}", e))?;
            let writer = BufWriter::new(file);
            let mut encoder = png::Encoder::new(writer, width, height);
            encoder.set_color(png::ColorType::Rgb);
            encoder.set_depth(png::BitDepth::Eight);
            encoder.set_compression(png::Compression::Fast);
            encoder.set_filter(png::Filter::Sub);
            let mut png_writer = encoder
                .write_header()
                .map_err(|e| format!("写入 PNG 头失败: {}", e))?;
            png_writer
                .write_image_data(&rgb)
                .map_err(|e| format!("写入 PNG 像素失败: {}", e))?;
        }

        Ok(CaptureResult {
            width,
            height,
            used_magpie,
            mode_used,
        })
    }

    pub fn hide_window_native(hwnd: isize) {
        unsafe {
            ShowWindow(hwnd, SW_HIDE);
        }
    }

    pub fn get_primary_work_area() -> (i32, i32, i32, i32) {
        unsafe {
            let mut rc = RECT::default();
            if SystemParametersInfoW(
                SPI_GETWORKAREA,
                0,
                &mut rc as *mut RECT as *mut c_void,
                0,
            ) != 0
            {
                return (rc.left, rc.top, rc.right, rc.bottom);
            }
            let r = primary_screen_rect();
            (r.left, r.top, r.right, r.bottom)
        }
    }

    struct ToastState {
        title: String,
        subtitle: String,
        light: bool,
        started_at: std::time::Instant,
        target_x: i32,
        target_y: i32,
        scale: f32,
    }

    static TOAST_STATE: std::sync::Mutex<Option<ToastState>> = std::sync::Mutex::new(None);
    static TOAST_CLASS_ONCE: std::sync::Once = std::sync::Once::new();
    const TOAST_CLASS_NAME: &str = "GalManagerNativeToastClass";

    const ANIM_IN_MS: f32 = 220.0;
    const ANIM_HOLD_MS: f32 = 1400.0;
    const ANIM_OUT_MS: f32 = 220.0;
    const ANIM_TOTAL_MS: f32 = ANIM_IN_MS + ANIM_HOLD_MS + ANIM_OUT_MS;

    fn rgb(r: u8, g: u8, b: u8) -> u32 {
        (r as u32) | ((g as u32) << 8) | ((b as u32) << 16)
    }

    fn ease_out_cubic(t: f32) -> f32 {
        let u = 1.0 - t.clamp(0.0, 1.0);
        1.0 - u * u * u
    }

    fn ease_in_cubic(t: f32) -> f32 {
        let c = t.clamp(0.0, 1.0);
        c * c * c
    }

    unsafe extern "system" fn toast_wnd_proc(
        hwnd: HWND,
        msg: u32,
        w_param: usize,
        l_param: isize,
    ) -> isize {
        match msg {
            WM_ERASEBKGND => 1,
            WM_TIMER => unsafe {
                let snap = TOAST_STATE.lock().ok().and_then(|g| {
                    g.as_ref().map(|s| {
                        (
                            s.started_at.elapsed().as_secs_f32() * 1000.0,
                            s.target_x,
                            s.target_y,
                            s.scale,
                        )
                    })
                });
                let Some((elapsed_ms, tx, ty, scale)) = snap else {
                    KillTimer(hwnd, 1);
                    DestroyWindow(hwnd);
                    return 0;
                };

                if elapsed_ms >= ANIM_TOTAL_MS {
                    KillTimer(hwnd, 1);
                    DestroyWindow(hwnd);
                    return 0;
                }

                let slide_in_dist = 24.0 * scale;
                let slide_out_dist = 18.0 * scale;
                let (offset_x, alpha) = if elapsed_ms < ANIM_IN_MS {
                    let p = ease_out_cubic(elapsed_ms / ANIM_IN_MS);
                    (((1.0 - p) * slide_in_dist).round() as i32, (p * 244.0) as u8)
                } else if elapsed_ms < ANIM_IN_MS + ANIM_HOLD_MS {
                    (0, 244u8)
                } else {
                    let p = ease_in_cubic((elapsed_ms - ANIM_IN_MS - ANIM_HOLD_MS) / ANIM_OUT_MS);
                    ((p * slide_out_dist).round() as i32, ((1.0 - p) * 244.0) as u8)
                };

                SetWindowPos(
                    hwnd,
                    0,
                    tx + offset_x,
                    ty,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
                SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA);
                InvalidateRect(hwnd, std::ptr::null(), 0);
                0
            },
            WM_DESTROY => {
                unsafe { PostQuitMessage(0) };
                0
            }
            WM_PAINT => unsafe {
                let mut ps = std::mem::zeroed::<PAINTSTRUCT>();
                let screen_hdc = BeginPaint(hwnd, &mut ps);
                let mut rc = RECT::default();
                GetClientRect(hwnd, &mut rc);
                let w = (rc.right - rc.left).max(1);
                let h = (rc.bottom - rc.top).max(1);

                // 双缓冲离屏绘制，60fps 零闪烁
                let hdc = CreateCompatibleDC(screen_hdc);
                let hbm = CreateCompatibleBitmap(screen_hdc, w, h);
                let old_bm = SelectObject(hdc, hbm);

                let (title, subtitle, light, progress, scale) = TOAST_STATE
                    .lock()
                    .ok()
                    .and_then(|g| {
                        g.as_ref().map(|c| {
                            let elapsed = c.started_at.elapsed().as_secs_f32() * 1000.0;
                            let hold_p = if elapsed <= ANIM_IN_MS {
                                1.0
                            } else if elapsed >= ANIM_IN_MS + ANIM_HOLD_MS {
                                0.0
                            } else {
                                1.0 - (elapsed - ANIM_IN_MS) / ANIM_HOLD_MS
                            };
                            (
                                c.title.clone(),
                                c.subtitle.clone(),
                                c.light,
                                hold_p.clamp(0.0, 1.0),
                                c.scale,
                            )
                        })
                    })
                    .unwrap_or_else(|| ("已保存截图".to_string(), String::new(), false, 1.0, 1.0));

                let s = |v: f32| (v * scale).round() as i32;

                let bg_color = if light { rgb(255, 255, 255) } else { rgb(24, 29, 42) };
                let border_color = if light { rgb(240, 212, 226) } else { rgb(56, 66, 94) };
                let accent_color = if light { rgb(236, 72, 153) } else { rgb(139, 148, 252) };
                let badge_bg = if light { rgb(252, 231, 243) } else { rgb(42, 48, 74) };
                let title_color = if light { rgb(24, 18, 22) } else { rgb(243, 246, 252) };
                let sub_color = if light { rgb(122, 104, 114) } else { rgb(156, 168, 198) };

                // 实体背景 + 1px 细腻边框（Win11 DWM 会自动做真圆角裁剪与柔和阴影）
                let bg_brush = CreateSolidBrush(bg_color);
                FillRect(hdc, &rc, bg_brush);
                let border_pen = CreatePen(PS_SOLID, 1, border_color);
                let old_br = SelectObject(hdc, bg_brush);
                let old_pen = SelectObject(hdc, border_pen);
                RoundRect(hdc, 0, 0, w, h, s(12.0), s(12.0));
                SelectObject(hdc, old_br);
                SelectObject(hdc, old_pen);
                DeleteObject(bg_brush);
                DeleteObject(border_pen);

                // 左侧柔和圆角图标徽章
                let badge_size = s(34.0);
                let bx = s(14.0);
                let by = (h - s(3.0) - badge_size) / 2;
                let badge_brush = CreateSolidBrush(badge_bg);
                let badge_pen = CreatePen(PS_SOLID, 1, badge_bg);
                let ob = SelectObject(hdc, badge_brush);
                let op = SelectObject(hdc, badge_pen);
                RoundRect(
                    hdc,
                    bx,
                    by,
                    bx + badge_size,
                    by + badge_size,
                    s(10.0),
                    s(10.0),
                );
                SelectObject(hdc, ob);
                SelectObject(hdc, op);
                DeleteObject(badge_brush);
                DeleteObject(badge_pen);

                // 徽章内精致勾选符号
                let check_pen = CreatePen(PS_SOLID, s(2.2).max(2), accent_color);
                let ocp = SelectObject(hdc, check_pen);
                let cx = bx + badge_size / 2;
                let cy = by + badge_size / 2;
                let mut pt = POINT::default();
                MoveToEx(hdc, cx - s(6.0), cy, &mut pt);
                LineTo(hdc, cx - s(1.5), cy + s(4.5));
                LineTo(hdc, cx + s(6.5), cy - s(4.5));
                SelectObject(hdc, ocp);
                DeleteObject(check_pen);

                // 清晰 DPI 自适应微软雅黑双行文字
                SetBkMode(hdc, TRANSPARENT_BK);
                let font_name = to_wide("Microsoft YaHei UI");
                let title_font = CreateFontW(
                    -s(13.5).max(12),
                    0,
                    0,
                    0,
                    FW_SEMIBOLD,
                    0,
                    0,
                    0,
                    DEFAULT_CHARSET,
                    0,
                    0,
                    CLEARTYPE_QUALITY,
                    0,
                    font_name.as_ptr(),
                );
                let sub_font = CreateFontW(
                    -s(11.5).max(11),
                    0,
                    0,
                    0,
                    FW_NORMAL,
                    0,
                    0,
                    0,
                    DEFAULT_CHARSET,
                    0,
                    0,
                    CLEARTYPE_QUALITY,
                    0,
                    font_name.as_ptr(),
                );

                let text_left = bx + badge_size + s(12.0);
                let flags = DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS | DT_NOPREFIX;
                let old_font = SelectObject(hdc, title_font);
                SetTextColor(hdc, title_color);
                let mut t_rc = RECT {
                    left: text_left,
                    top: if subtitle.is_empty() {
                        (h - s(20.0)) / 2
                    } else {
                        s(13.0)
                    },
                    right: w - s(14.0),
                    bottom: h - s(8.0),
                };
                let t_wide = to_wide(&title);
                DrawTextW(hdc, t_wide.as_ptr(), (t_wide.len() - 1) as i32, &mut t_rc, flags);

                if !subtitle.is_empty() {
                    SelectObject(hdc, sub_font);
                    SetTextColor(hdc, sub_color);
                    let mut s_rc = RECT {
                        left: text_left,
                        top: s(34.0),
                        right: w - s(14.0),
                        bottom: h - s(6.0),
                    };
                    let s_wide = to_wide(&subtitle);
                    DrawTextW(hdc, s_wide.as_ptr(), (s_wide.len() - 1) as i32, &mut s_rc, flags);
                }

                SelectObject(hdc, old_font);
                DeleteObject(title_font);
                DeleteObject(sub_font);

                // 底部 2.5px 细光倒计时进度条
                let bar_h = s(2.5).max(2);
                let bar_w = ((w as f32) * progress).round() as i32;
                if bar_w > 0 {
                    let bar_rc = RECT {
                        left: 0,
                        top: h - bar_h,
                        right: bar_w,
                        bottom: h,
                    };
                    let bar_brush = CreateSolidBrush(accent_color);
                    FillRect(hdc, &bar_rc, bar_brush);
                    DeleteObject(bar_brush);
                }

                BitBlt(screen_hdc, 0, 0, w, h, hdc, 0, 0, SRCCOPY);
                SelectObject(hdc, old_bm);
                DeleteObject(hbm);
                DeleteDC(hdc);

                EndPaint(hwnd, &ps);
                0
            },
            _ => unsafe { DefWindowProcW(hwnd, msg, w_param, l_param) },
        }
    }

    /// 纯原生 Win32 60fps 丝滑动画无焦点提示条（Win11 真圆角 + DPI 锐利字体 + 底部进度条，零 WebView2 进程）
    /// 根据有效主题（slate / midnight / forest / sakura）为 Windows 原生标题栏染色：
    /// - Windows 10 1903+：切换深/浅色标题栏（DWMWA_USE_IMMERSIVE_DARK_MODE）
    /// - Windows 11 22000+：额外精确匹配当前主题底色与文字色（DWMWA_CAPTION_COLOR / DWMWA_TEXT_COLOR）
    pub fn apply_window_titlebar_theme(hwnd: isize, effective_theme: &str) {
        if hwnd == 0 {
            return;
        }
        const DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1: u32 = 19;
        const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
        const DWMWA_CAPTION_COLOR: u32 = 35;
        const DWMWA_TEXT_COLOR: u32 = 36;

        // Win32 COLORREF 为 0x00BBGGRR
        let rgb = |r: u8, g: u8, b: u8| -> u32 {
            (r as u32) | ((g as u32) << 8) | ((b as u32) << 16)
        };

        let (dark_mode, caption_color, text_color): (i32, u32, u32) = match effective_theme {
            "sakura" => (0, rgb(0xfa, 0xf6, 0xf8), rgb(0x18, 0x12, 0x16)),
            "midnight" => (1, rgb(0x09, 0x09, 0x0b), rgb(0xf4, 0xf4, 0xf5)),
            "forest" => (1, rgb(0x0e, 0x16, 0x13), rgb(0xef, 0xf6, 0xf3)),
            _ => (1, rgb(0x13, 0x16, 0x1f), rgb(0xf1, 0xf4, 0xfb)), // slate 默认
        };

        unsafe {
            let hr = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                &dark_mode as *const i32 as *const c_void,
                std::mem::size_of::<i32>() as u32,
            );
            if hr != 0 {
                let _ = DwmSetWindowAttribute(
                    hwnd,
                    DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1,
                    &dark_mode as *const i32 as *const c_void,
                    std::mem::size_of::<i32>() as u32,
                );
            }
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_CAPTION_COLOR,
                &caption_color as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_TEXT_COLOR,
                &text_color as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }

    pub fn show_native_toast(title: String, subtitle: String, light: bool) {
        std::thread::spawn(move || unsafe {
            let class_wide = to_wide(TOAST_CLASS_NAME);
            let hinst = GetModuleHandleW(std::ptr::null());

            TOAST_CLASS_ONCE.call_once(|| {
                let wc = WNDCLASSW {
                    style: 0,
                    lpfn_wnd_proc: Some(toast_wnd_proc),
                    cb_cls_extra: 0,
                    cb_wnd_extra: 0,
                    h_instance: hinst,
                    h_icon: 0,
                    h_cursor: 0,
                    hbr_background: 0,
                    lpsz_menu_name: std::ptr::null(),
                    lpsz_class_name: class_wide.as_ptr(),
                };
                RegisterClassW(&wc);
            });

            // 如果已有正在显示的提示窗，直接刷新文案并续期停留时间
            let existing = FindWindowW(class_wide.as_ptr(), std::ptr::null());
            if existing != 0 {
                if let Ok(mut guard) = TOAST_STATE.lock() {
                    if let Some(st) = guard.as_mut() {
                        st.title = title;
                        st.subtitle = subtitle;
                        st.light = light;
                        st.started_at = std::time::Instant::now()
                            - std::time::Duration::from_millis(ANIM_IN_MS as u64);
                    }
                }
                InvalidateRect(existing, std::ptr::null(), 0);
                return;
            }

            let ex_style = (WS_EX_TOPMOST
                | WS_EX_TOOLWINDOW
                | WS_EX_NOACTIVATE
                | WS_EX_TRANSPARENT
                | WS_EX_LAYERED) as u32;

            let hwnd = CreateWindowExW(
                ex_style,
                class_wide.as_ptr(),
                std::ptr::null(),
                WS_POPUP,
                -2000,
                -2000,
                332,
                64,
                0,
                0,
                hinst,
                std::ptr::null_mut(),
            );
            if hwnd == 0 {
                return;
            }

            // Win11 原生抗锯齿圆角与系统柔和阴影
            let corner_pref = DWMWCP_ROUND;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &corner_pref as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );

            let dpi = GetDpiForWindow(hwnd);
            let scale = if dpi >= 72 { dpi as f32 / 96.0 } else { 1.0 };
            let w = (332.0 * scale).round() as i32;
            let h = (64.0 * scale).round() as i32;
            let margin = (20.0 * scale).round() as i32;
            let (_wl, _wt, wr, wb) = get_primary_work_area();
            let target_x = (wr - w - margin).max(0);
            let target_y = (wb - h - margin).max(0);
            let start_x = target_x + (24.0 * scale).round() as i32;

            if let Ok(mut guard) = TOAST_STATE.lock() {
                *guard = Some(ToastState {
                    title,
                    subtitle,
                    light,
                    started_at: std::time::Instant::now(),
                    target_x,
                    target_y,
                    scale,
                });
            }

            SetWindowPos(
                hwnd,
                0,
                start_x,
                target_y,
                w,
                h,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
            SetLayeredWindowAttributes(hwnd, 0, 0, LWA_ALPHA);
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            SetTimer(hwnd, 1, 16, 0);

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, 0, 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
    }
}

#[cfg(not(target_os = "windows"))]
mod win {
    use super::*;

    pub fn capture_screen_to_file(
        _dest_path: &Path,
        _mode: &str,
        _format: &str,
    ) -> Result<CaptureResult, String> {
        Err("当前仅支持在 Windows 平台使用全局截屏".to_string())
    }

    pub fn apply_window_titlebar_theme(_hwnd: isize, _effective_theme: &str) {}
    pub fn hide_window_native(_hwnd: isize) {}
    pub fn show_native_toast(_title: String, _subtitle: String, _light: bool) {}
    pub fn foreground_window_owner() -> (isize, Option<u32>, bool) {
        (0, None, false)
    }

    pub fn capture_window_to_file(
        dest_path: &Path,
        _hwnd: isize,
        _expected_pid: u32,
        _is_magpie: bool,
        mode: &str,
        format: &str,
    ) -> Result<CaptureResult, String> {
        capture_screen_to_file(dest_path, mode, format)
    }
}

pub use win::{
    apply_window_titlebar_theme, capture_screen_to_file, capture_window_to_file,
    foreground_window_owner, hide_window_native, show_native_toast,
};

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;

    #[test]
    fn confirmed_capture_rejects_invalid_window_without_fallback() {
        let dest = std::env::temp_dir().join(format!("galmanager_cap_test_{}.jpg", uuid::Uuid::new_v4()));
        for (mode, is_magpie) in [("auto", false), ("auto", true), ("window", false), ("screen", false)] {
            assert!(capture_window_to_file(&dest, 0, u32::MAX, is_magpie, mode, "jpg").is_err());
            assert!(!dest.exists());
        }
    }

    #[test]
    fn gdiplus_jpeg_capture_produces_valid_compact_file() {
        let dest = std::env::temp_dir().join(format!(
            "galmanager_cap_test_{}.jpg",
            uuid::Uuid::new_v4()
        ));
        let res = capture_screen_to_file(&dest, "screen", "jpg").unwrap();
        assert!(res.width > 0 && res.height > 0);
        let bytes = std::fs::read(&dest).unwrap();
        // JPEG 魔数 FF D8 FF
        assert!(bytes.len() > 1024);
        assert_eq!(&bytes[0..3], &[0xFF, 0xD8, 0xFF]);
        let _ = std::fs::remove_file(&dest);
    }
}
