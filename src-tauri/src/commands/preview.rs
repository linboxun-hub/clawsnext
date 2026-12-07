// preview.rs — 文件预览命令（桌面端 AI 回复路径点击预览）
// read_file：读取文本内容（≤2MB）供前端内联渲染
// open_path：系统默认程序打开
// reveal_path：文件管理器定位

use serde::Serialize;
use std::path::Path;
use std::time::UNIX_EPOCH;

/// 文本内联预览上限（read_file）
const TEXT_PREVIEW_MAX_BYTES: u64 = 2 * 1024 * 1024;
/// 图片等二进制 base64 内联预览上限（read_file_base64）；base64 膨胀后仍远小于 WebView data URL 实用上限
const BINARY_PREVIEW_MAX_BYTES: u64 = 8 * 1024 * 1024;

/// 读取文件文本内容（≤2MB），供前端预览覆盖层渲染。
/// 超过 2MB 或读取失败时返回错误信息，前端提示改用「系统打开」。
/// 中文 Windows 环境常见 GBK/GB18030 与 UTF-16 BOM，不能只按 UTF-8 解码。
#[tauri::command(async)]
pub fn read_file(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("文件不存在：{}", path));
    }
    if !p.is_file() {
        return Err(format!("不是文件（可能是文件夹）：{}", path));
    }
    let meta = std::fs::metadata(p).map_err(|e| format!("读取文件信息失败：{}", e))?;
    if meta.len() > TEXT_PREVIEW_MAX_BYTES {
        return Err(format!(
            "文件超过 {}MB，无法内联预览，请用「系统打开」查看",
            TEXT_PREVIEW_MAX_BYTES / 1024 / 1024
        ));
    }
    let bytes = std::fs::read(p).map_err(|e| format!("读取文件失败：{}", e))?;
    decode_text_bytes(&bytes)
}

/// 文本解码顺序：UTF-8 → GB18030；带 BOM 的 UTF-16 先按 BOM 解码。
/// UTF-8 解码无替换字符才接受，避免把 GBK 字节误判成乱码 UTF-8。
fn decode_text_bytes(bytes: &[u8]) -> Result<String, String> {
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return Ok(encoding_rs::UTF_16LE.decode(&bytes[2..]).0.into_owned());
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return Ok(encoding_rs::UTF_16BE.decode(&bytes[2..]).0.into_owned());
    }
    let (utf8, _, had_errors) = encoding_rs::UTF_8.decode(bytes);
    if !had_errors {
        return Ok(utf8.into_owned());
    }
    Ok(encoding_rs::GB18030.decode(bytes).0.into_owned())
}

/// 读取文件为 base64 字符串（≤8MB），供前端内联预览图片等二进制内容。
/// 超过 8MB 或读取失败时返回错误信息，前端提示改用「系统打开」。
#[tauri::command(async)]
pub fn read_file_base64(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("文件不存在：{}", path));
    }
    if !p.is_file() {
        return Err(format!("不是文件（可能是文件夹）：{}", path));
    }
    let meta = std::fs::metadata(p).map_err(|e| format!("读取文件信息失败：{}", e))?;
    if meta.len() > BINARY_PREVIEW_MAX_BYTES {
        return Err(format!(
            "文件超过 {}MB，无法内联预览，请用「系统打开」查看",
            BINARY_PREVIEW_MAX_BYTES / 1024 / 1024
        ));
    }
    let bytes = std::fs::read(p).map_err(|e| format!("读取文件失败：{}", e))?;
    use base64::Engine as _;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// 通用文件元信息：所有文件都能在 Agent 预览里至少看到名称、类型、大小、时间与位置。
#[derive(Serialize)]
pub struct FileMetadata {
    pub name: String,
    pub path: String,
    pub extension: String,
    pub size: u64,
    pub modified_ms: Option<u64>,
    pub is_dir: bool,
}

#[tauri::command(async)]
pub fn file_metadata(path: String) -> Result<FileMetadata, String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("路径不存在：{}", path));
    }
    let meta = std::fs::metadata(p).map_err(|e| format!("读取文件信息失败：{}", e))?;
    let name = p
        .file_name()
        .map(|v| v.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.clone());
    let extension = p
        .extension()
        .map(|v| v.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|v| v.duration_since(UNIX_EPOCH).ok())
        .map(|v| v.as_millis() as u64);
    Ok(FileMetadata {
        name,
        path,
        extension,
        size: meta.len(),
        modified_ms,
        is_dir: meta.is_dir(),
    })
}

/// Office 文本预览：复用 core 的 docx/pptx/xls/ods/odt/odp 与 xlsx 解析器。
/// 前端只拿截断后的文本，避免把整本工作簿或几十页幻灯片塞进 WebView。
#[derive(Debug, Serialize)]
pub struct OfficePreviewResult {
    pub text: String,
    pub truncated: bool,
}

#[tauri::command(async)]
pub fn read_office_preview(
    path: String,
    max_chars: Option<usize>,
) -> Result<OfficePreviewResult, String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("文件不存在：{}", path));
    }
    if !p.is_file() {
        return Err(format!("不是文件（可能是文件夹）：{}", path));
    }
    let lower = path.to_lowercase();
    let text = if lower.ends_with(".xlsx") || lower.ends_with(".xlsm") {
        nuphus::utils::xlsx::read_xlsx_to_markdown(&path)
    } else {
        nuphus::utils::office::read_office(&path)
            .ok_or_else(|| "此文件类型不支持 Office 文本预览".to_string())?
    }?;
    let max_chars = max_chars.unwrap_or(200_000).max(1);
    let truncated = text.chars().count() > max_chars;
    let text = if truncated {
        text.chars().take(max_chars).collect::<String>()
    } else {
        text
    };
    Ok(OfficePreviewResult { text, truncated })
}

/// 用系统默认程序打开文件/文件夹。
/// 先做存在性检查：路径不存在时直接报错（而非让系统弹框/静默），
/// 避免「点了打不开」无反馈的体验。
#[tauri::command(async)]
pub fn open_path(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("路径不存在，无法打开：{}", path));
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/c", "start", "", &path])
            .spawn()
            .map_err(|e| format!("系统打开失败：{}", e))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("系统打开失败：{}", e))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("系统打开失败：{}", e))?;
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        return Err("当前平台不支持系统打开".to_string());
    }
    Ok(())
}

/// 在文件管理器中定位文件。
/// Windows 用 explorer /select,<path>（合并为单参数以正确处理含空格路径）。
/// 同样先做存在性检查（explorer 对不存在路径会静默打开默认目录，具误导性）。
#[tauri::command(async)]
pub fn reveal_path(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("路径不存在，无法定位：{}", path));
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", path))
            .spawn()
            .map_err(|e| format!("在文件夹中显示失败：{}", e))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("在文件夹中显示失败：{}", e))?;
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(dir) = Path::new(&path).parent() {
            std::process::Command::new("xdg-open")
                .arg(dir)
                .spawn()
                .map_err(|e| format!("在文件夹中显示失败：{}", e))?;
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        return Err("当前平台不支持在文件夹中显示".to_string());
    }
    Ok(())
}

// ── Stata .dta 内联预览（dta-118/119）─────────────────────────────────
//
// 为什么在后端解析：.dta 是二进制，且体积可以很大（用户的 FS_Combas.dta 753.9MB）——
// 前端 base64 整文件读取会被 BINARY_PREVIEW_MAX_BYTES(8MB) 挡死，也不该为预览
// 付这个代价。这里只读「元数据区 + 前 N 行数据」，中间用 seek 跳过。
//
// 格式依据（2026-11-29 拿用户 15 个真实 .dta 实测反推，非凭记忆）：
//   分节结构（XML 标签是 ASCII，可直接定位；K/N 在头里是**二进制**整数）：
//     <stata_dta><header>…</header>
//     <map>…各 section 字节偏移表…</map>
//     <variable_types>…K × i16 类型码…</variable_types>
//     <varnames>…K × 129 字节定宽（null 填充）…</varnames>
//     <sortlist>…K × i16…</sortlist>
//     <formats>…K 个 null 结尾字符串…</formats>
//     <value_label_names>…K 个 null 结尾字符串…</value_label_names>
//     <variable_labels>…K 个 null 结尾字符串…</variable_labels>
//     <characteristics>…</characteristics>
//     <data>…N 行 × 行宽…</data>
//   类型码（i16，字节序随 <byteorder>）：
//     > 0   : str#（字节宽 = 值）
//     -10   : double（8 字节）——实测：22 个 -10 变量时 9391×(22×8+6) 精确对账文件尾
//     -8    : int32（4 字节）——实测：soe/audit/dual 读出 0/1，4B 假设下剩余字节恰为尾部小节
//     -6/-4/-2 : float / int16 / byte（用户数据未出现，按同表推断）
//   行宽自校验：row_width × N ≤ 文件剩余字节；不成立说明撞上未知类型码，
//   直接报错而不是吐乱码——预览可以打不开，不可以看错数。

/// 元数据区读取窗口：<data> 之前的全部小节（含 characteristics）通常只有几十 KB。
const DTA_META_READ_BYTES: u64 = 8 * 1024 * 1024;
/// 预览默认行数上限（.dta 动辄上万行，全量渲染没有意义）。
const DTA_PREVIEW_MAX_ROWS: usize = 200;

#[derive(serde::Serialize, Debug)]
pub struct DtaColumn {
    pub name: String,
    pub label: String,
    pub format: String,
    /// 展示用类型名（double / int / str6 …）
    pub type_label: String,
}

#[derive(serde::Serialize, Debug)]
pub struct DtaPreview {
    pub columns: Vec<DtaColumn>,
    pub rows: Vec<Vec<String>>,
    pub total_rows: u64,
    pub shown_rows: usize,
    pub truncated: bool,
    pub dataset_label: String,
    pub byteorder: String,
}

/// 定位 `<tag>…</tag>` 的内容区间（返回内容起止，不含标签自身）。
fn dta_section(buf: &[u8], tag: &[u8], close: &[u8]) -> Option<(usize, usize)> {
    let start = find_subslice(buf, tag)? + tag.len();
    let end = find_subslice(&buf[start..], close)? + start;
    Some((start, end))
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// 读一个 null 结尾字符串，推进 pos；越界即停。
fn dta_cstr(buf: &[u8], pos: &mut usize) -> String {
    let start = *pos;
    while *pos < buf.len() && buf[*pos] != 0 {
        *pos += 1;
    }
    let s = String::from_utf8_lossy(&buf[start..*pos]).to_string();
    if *pos < buf.len() {
        *pos += 1; // skip null
    }
    s
}

/// 从 XML 头里取**二进制**标量字段（`<K>`/`<N>` 的内容是裸整数，不是 ASCII）。
fn dta_header_int(buf: &[u8], tag: &[u8], size: usize, little: bool) -> Option<i64> {
    let s = find_subslice(buf, tag)? + tag.len();
    if s + size > buf.len() {
        return None;
    }
    let bytes = &buf[s..s + size];
    let mut v: i64 = 0;
    if little {
        for (i, b) in bytes.iter().enumerate() {
            v |= (*b as i64) << (8 * i);
        }
    } else {
        for b in bytes.iter() {
            v = (v << 8) | (*b as i64);
        }
    }
    Some(v)
}

/// double 的展示格式：整数形态走整数、其余最多 6 位小数去尾零；NaN = Stata 缺测。
fn dta_fmt_f64(v: f64) -> String {
    if v.is_nan() {
        return ".".to_string();
    }
    if v.is_infinite() {
        return if v > 0.0 {
            "+Inf".into()
        } else {
            "-Inf".into()
        };
    }
    if v == v.trunc() && v.abs() < 1e15 {
        return format!("{}", v as i64);
    }
    let s = format!("{v:.6}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s.is_empty() || s == "-" {
        "0".into()
    } else {
        s.to_string()
    }
}

/// 读取 .dta 的元数据 + 前 max_rows 行（默认 200）。
#[tauri::command(async)]
pub fn read_dta_preview(path: String, max_rows: Option<usize>) -> Result<DtaPreview, String> {
    use std::io::{Read, Seek, SeekFrom};

    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("文件不存在：{}", path));
    }
    let file_len = std::fs::metadata(p)
        .map_err(|e| format!("读取文件信息失败：{}", e))?
        .len();
    let mut f = std::fs::File::open(p).map_err(|e| format!("读取文件失败：{}", e))?;

    // ── 1. 元数据窗口 ──
    let want = file_len.min(DTA_META_READ_BYTES) as usize;
    let mut head = vec![0u8; want];
    f.read_exact(&mut head)
        .map_err(|e| format!("读取 dta 头失败：{}", e))?;

    if !head.starts_with(b"<stata_dta><header>") {
        return Err("旧版 Stata 数据格式（dta-117 及更早），请用 Stata 打开".to_string());
    }
    let hdr_end = find_subslice(&head, b"</header>")
        .map(|i| i + b"</header>".len())
        .ok_or_else(|| "dta 文件头损坏".to_string())?;
    let header = &head[..hdr_end];

    let little = if find_subslice(header, b"LSF<").is_some() {
        true
    } else if find_subslice(header, b"MSF<").is_some() {
        false
    } else {
        return Err("dta 字节序字段缺失".to_string());
    };

    // release 决定 K 的宽度：118 是 2 字节，119 起是 4 字节（2026-11-29 拿用户
    // 33 个真实文件实测：地区中介那批是 118，<K> 内容只有 2 字节）。
    let release = find_subslice(header, b"<release>")
        .and_then(|s| {
            let s = s + b"<release>".len();
            let e = find_subslice(&header[s..], b"</release>")? + s;
            std::str::from_utf8(&header[s..e])
                .ok()?
                .trim()
                .parse::<u32>()
                .ok()
        })
        .ok_or("dta release 字段缺失".to_string())?;
    if !(118..=119).contains(&release) {
        return Err(format!(
            "不支持的 dta 版本 release={}（仅支持 118/119），请用 Stata 打开",
            release
        ));
    }
    let k_size = if release == 118 { 2 } else { 4 };

    let k = dta_header_int(header, b"<K>", k_size, little)
        .filter(|v| *v > 0 && *v <= 100_000)
        .ok_or("dta 变量数解析失败".to_string())? as usize;
    let n = dta_header_int(header, b"<N>", 8, little)
        .filter(|v| *v >= 0)
        .ok_or("dta 观测数解析失败".to_string())? as u64;

    // 数据集标签（<label> 内容 = 2 字节长度 + 字节）
    let dataset_label = (|| -> Option<String> {
        let s = find_subslice(header, b"<label>")? + b"<label>".len();
        if s + 2 > header.len() {
            return None;
        }
        let len = if little {
            u16::from_le_bytes([header[s], header[s + 1]]) as usize
        } else {
            u16::from_be_bytes([header[s], header[s + 1]]) as usize
        };
        if len == 0 || s + 2 + len > header.len() {
            return Some(String::new());
        }
        Some(
            String::from_utf8_lossy(&header[s + 2..s + 2 + len])
                .trim()
                .to_string(),
        )
    })()
    .unwrap_or_default();

    // ── 2. 类型码 / 变量名 / 格式 / 变量标签 ──
    let (vs, ve) = dta_section(&head, b"<variable_types>", b"</variable_types>")
        .ok_or("dta 缺少 variable_types 小节".to_string())?;
    if ve - vs < k * 2 {
        return Err("dta variable_types 小节长度异常".to_string());
    }
    let mut widths: Vec<usize> = Vec::with_capacity(k);
    let mut type_labels: Vec<String> = Vec::with_capacity(k);
    let mut codes: Vec<i16> = Vec::with_capacity(k);
    for j in 0..k {
        let b = [head[vs + j * 2], head[vs + j * 2 + 1]];
        let code = if little {
            i16::from_le_bytes(b)
        } else {
            i16::from_be_bytes(b)
        };
        let (w, label) = if code > 0 {
            (code as usize, format!("str{}", code))
        } else {
            // 类型码 = Stata 类型序（byte/int/long/float/double）取负偏移：
            // -6 byte(1B) / -7 int(2B) / -8 long(4B) / -9 float(4B) / -10 double(8B)。
            // 2026-11-29 拿用户 33 个真实 .dta 全量对账验证（行宽×N 精确等于
            // data 小节长度），-6/-7/-9 在真实数据里都出现了。
            match code {
                -10 => (8, "double".to_string()),
                -9 => (4, "float".to_string()),
                -8 => (4, "int".to_string()),
                -7 => (2, "int".to_string()),
                -6 => (1, "byte".to_string()),
                other => {
                    return Err(format!(
                        "dta 含未支持的类型码 {}（变量 #{}），请用 Stata 打开",
                        other,
                        j + 1
                    ));
                }
            }
        };
        widths.push(w);
        type_labels.push(label);
        codes.push(code);
    }

    let (ns, ne) = dta_section(&head, b"<varnames>", b"</varnames>")
        .ok_or("dta 缺少 varnames 小节".to_string())?;
    let mut names: Vec<String> = Vec::with_capacity(k);
    for j in 0..k {
        let base = ns + j * 129;
        if base + 129 > ne.min(head.len()) {
            return Err("dta varnames 小节长度异常".to_string());
        }
        let raw = &head[base..base + 129];
        let cut = raw.iter().position(|&b| b == 0).unwrap_or(raw.len());
        names.push(String::from_utf8_lossy(&raw[..cut]).to_string());
    }

    let formats = (|| -> Option<Vec<String>> {
        let (fs, fe) = dta_section(&head, b"<formats>", b"</formats>")?;
        let mut pos = fs;
        let mut out = Vec::with_capacity(k);
        for _ in 0..k {
            if pos >= fe {
                break;
            }
            out.push(dta_cstr(&head[..fe], &mut pos));
        }
        while out.len() < k {
            out.push(String::new());
        }
        Some(out)
    })()
    .unwrap_or_else(|| vec![String::new(); k]);

    // <variable_labels> 是 **K × 321 字节定宽**（不是 null 结尾变长！）——
    // 2026-11-29 实测：dim_panel 7383=23×321、地区中介 3210=10×321。
    // 按 null 结尾读会在「有标签的文件」上错位（第一个标签读对，之后全偏）。
    let labels = (|| -> Option<Vec<String>> {
        let (ls, le) = dta_section(&head, b"<variable_labels>", b"</variable_labels>")?;
        if le - ls < k * 321 {
            return None;
        }
        let mut out = Vec::with_capacity(k);
        for j in 0..k {
            let entry = &head[ls + j * 321..ls + (j + 1) * 321];
            let cut = entry.iter().position(|&b| b == 0).unwrap_or(entry.len());
            out.push(String::from_utf8_lossy(&entry[..cut]).trim().to_string());
        }
        Some(out)
    })()
    .unwrap_or_else(|| vec![String::new(); k]);

    let columns: Vec<DtaColumn> = (0..k)
        .map(|j| DtaColumn {
            name: names[j].clone(),
            label: labels[j].clone(),
            format: formats[j].clone(),
            type_label: type_labels[j].clone(),
        })
        .collect();

    // ── 3. data 段定位 + 行宽自校验 ──
    let row_width: u64 = widths.iter().map(|w| *w as u64).sum();
    if row_width == 0 {
        return Err("dta 行宽为 0，格式异常".to_string());
    }
    // 只找 <data> **开标签**：data 段动辄几 MB（41240 行 × 265B = 10.9MB），
    // 闭标签 </data> 在文件尾，远超元数据读取窗口（8MB）——在窗口里找它会
    // 直接把大文件误判成「缺少 data 小节」（2026-11-29 实测踩到）。
    let data_start = (find_subslice(&head[hdr_end..], b"<data>")
        .ok_or("dta 缺少 data 小节（元数据窗口内未找到开标签）")?
        + hdr_end
        + b"<data>".len()) as u64;
    // data 段长度由类型表权威给出（row_width × N），不依赖闭标签位置。
    let data_len = row_width.saturating_mul(n);
    if data_start + data_len + b"</data>".len() as u64 > file_len {
        return Err(format!(
            "dta 数据段超出文件范围（计算 {} 字节，文件仅 {}）",
            data_len,
            file_len.saturating_sub(data_start)
        ));
    }
    // 结构性验证：数据段结束处必须是 </data> 标签。一次 7 字节 seek 读，
    // 任何文件大小都恒定成本；对不上说明类型码猜错（宁可打不开，不可看错数）。
    f.seek(SeekFrom::Start(data_start + data_len))
        .map_err(|e| format!("定位 dta 数据段失败：{}", e))?;
    let mut tail = [0u8; 7];
    f.read_exact(&mut tail)
        .map_err(|e| format!("校验 dta 数据段失败：{}", e))?;
    if &tail != b"</data>" {
        return Err(
            "dta 行宽校验失败（数据段结束处不是 </data> 标签），可能是未支持的类型码，请用 Stata 打开"
                .to_string(),
        );
    }

    // ── 4. 只读前 shown 行 ──
    let shown = max_rows
        .unwrap_or(DTA_PREVIEW_MAX_ROWS)
        .min(1000)
        .min(n as usize);
    let mut rows: Vec<Vec<String>> = Vec::with_capacity(shown);
    if shown > 0 {
        let read_len = (shown as u64).saturating_mul(row_width) as usize;
        f.seek(SeekFrom::Start(data_start))
            .map_err(|e| format!("定位 dta 数据段失败：{}", e))?;
        let mut buf = vec![0u8; read_len];
        f.read_exact(&mut buf)
            .map_err(|e| format!("读取 dta 数据失败：{}", e))?;
        for r in 0..shown {
            let base = r * row_width as usize;
            let mut row: Vec<String> = Vec::with_capacity(k);
            let mut pos = base;
            for j in 0..k {
                let w = widths[j];
                let cell = &buf[pos..pos + w];
                pos += w;
                let code = codes[j];
                if code > 0 {
                    let cut = cell.iter().position(|&b| b == 0).unwrap_or(cell.len());
                    row.push(String::from_utf8_lossy(&cell[..cut]).trim().to_string());
                } else if code == -8 {
                    let v = if little {
                        i32::from_le_bytes([cell[0], cell[1], cell[2], cell[3]])
                    } else {
                        i32::from_be_bytes([cell[0], cell[1], cell[2], cell[3]])
                    };
                    row.push(if v == i32::MAX {
                        ".".into()
                    } else {
                        v.to_string()
                    });
                } else if code == -7 {
                    let v = if little {
                        i16::from_le_bytes([cell[0], cell[1]])
                    } else {
                        i16::from_be_bytes([cell[0], cell[1]])
                    };
                    row.push(if v == i16::MAX {
                        ".".into()
                    } else {
                        v.to_string()
                    });
                } else if code == -6 {
                    let v = cell[0] as i8;
                    row.push(if v == i8::MAX {
                        ".".into()
                    } else {
                        v.to_string()
                    });
                } else if code == -9 {
                    let v = if little {
                        f32::from_le_bytes([cell[0], cell[1], cell[2], cell[3]])
                    } else {
                        f32::from_be_bytes([cell[0], cell[1], cell[2], cell[3]])
                    };
                    row.push(dta_fmt_f64(v as f64));
                } else {
                    // -10 double
                    let v = if little {
                        f64::from_le_bytes(cell.try_into().unwrap_or([0; 8]))
                    } else {
                        f64::from_be_bytes(cell.try_into().unwrap_or([0; 8]))
                    };
                    row.push(dta_fmt_f64(v));
                }
            }
            rows.push(row);
        }
    }

    Ok(DtaPreview {
        columns,
        rows,
        total_rows: n,
        shown_rows: shown,
        truncated: n as usize > shown,
        dataset_label,
        byteorder: if little { "LSF".into() } else { "MSF".into() },
    })
}

#[cfg(test)]
mod dta_tests {
    use super::*;

    /// 合成 dta-119 文件（K=4 字节；类型 double/int32/str6）。
    fn write_synthetic_dta119() -> std::path::PathBuf {
        let mut b: Vec<u8> = Vec::new();
        b.extend_from_slice(b"<stata_dta><header><release>119</release><byteorder>LSF</byteorder>");
        b.extend_from_slice(b"<K>");
        b.extend_from_slice(&4i32.to_le_bytes());
        b.extend_from_slice(b"</K><N>");
        b.extend_from_slice(&3i64.to_le_bytes());
        b.extend_from_slice(b"</N><label>");
        let label = "合成测试面板";
        b.extend_from_slice(&(label.len() as u16).to_le_bytes());
        b.extend_from_slice(label.as_bytes());
        b.extend_from_slice(b"</label><timestamp>2026-11-29 00:00</timestamp></header>");
        b.extend_from_slice(b"<map></map>");
        b.extend_from_slice(b"<variable_types>");
        for code in [-10i16, -10, -8, 6] {
            b.extend_from_slice(&code.to_le_bytes());
        }
        b.extend_from_slice(b"</variable_types>");
        b.extend_from_slice(b"<varnames>");
        for name in ["id", "value", "year", "firm_id"] {
            let mut entry = [0u8; 129];
            entry[..name.len()].copy_from_slice(name.as_bytes());
            b.extend_from_slice(&entry);
        }
        b.extend_from_slice(b"</varnames>");
        b.extend_from_slice(b"<sortlist>");
        for _ in 0..4 {
            b.extend_from_slice(&0i16.to_le_bytes());
        }
        b.extend_from_slice(b"</sortlist>");
        b.extend_from_slice(b"<formats>");
        for f in ["%9.0g\0", "%9.0g\0", "%8.0g\0", "%6s\0"] {
            b.extend_from_slice(f.as_bytes());
        }
        b.extend_from_slice(b"</formats>");
        b.extend_from_slice(b"<value_label_names>");
        for _ in 0..4 {
            b.extend_from_slice(&[0u8; 129]);
        }
        b.extend_from_slice(b"</value_label_names>");
        // <variable_labels>：K × 321 定宽（含真实标签文本，验证定宽读法）
        b.extend_from_slice(b"<variable_labels>");
        for l in ["企业编号\0", "被解释变量\0", "年度\0", "股票代码\0"] {
            let mut entry = [0u8; 321];
            entry[..l.len()].copy_from_slice(l.as_bytes());
            b.extend_from_slice(&entry);
        }
        b.extend_from_slice(b"</variable_labels>");
        b.extend_from_slice(b"<characteristics></characteristics>");
        b.extend_from_slice(b"<data>");
        let rows: [(f64, f64, i32, &str); 3] = [
            (1.0, 0.315142, 2020, "000948"),
            (2.0, f64::NAN, 2021, "300235"),
            (3.0, -12.5, 2022, "002362"),
        ];
        for (id, value, year, firm) in rows {
            b.extend_from_slice(&id.to_le_bytes());
            b.extend_from_slice(&value.to_le_bytes());
            b.extend_from_slice(&year.to_le_bytes());
            let mut s = [0u8; 6];
            s[..firm.len()].copy_from_slice(firm.as_bytes());
            b.extend_from_slice(&s);
        }
        b.extend_from_slice(b"</data><strls></strls><value_labels></value_labels></stata_dta>");

        let dir = std::env::temp_dir().join("nuphus-dta-test-119");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("synthetic.dta");
        std::fs::write(&path, &b).unwrap();
        path
    }

    /// 合成 dta-118 文件（**K 只有 2 字节**；类型覆盖 byte/int16/float/double/str，
    /// 变量标签带真实文本——这三样都是 2026-11-29 拿用户真实文件实测出来的差异点）。
    fn write_synthetic_dta118() -> std::path::PathBuf {
        let mut b: Vec<u8> = Vec::new();
        b.extend_from_slice(b"<stata_dta><header><release>118</release><byteorder>LSF</byteorder>");
        b.extend_from_slice(b"<K>");
        b.extend_from_slice(&5u16.to_le_bytes()); // 118：2 字节
        b.extend_from_slice(b"</K><N>");
        b.extend_from_slice(&2i64.to_le_bytes());
        b.extend_from_slice(b"</N><label>");
        b.extend_from_slice(&0u16.to_le_bytes());
        b.extend_from_slice(b"</label><timestamp>2026-11-29 00:00</timestamp></header>");
        b.extend_from_slice(b"<map></map>");
        // byte(-6) / int16(-7) / float(-9) / double(-10) / str3(+3)
        b.extend_from_slice(b"<variable_types>");
        for code in [-6i16, -7, -9, -10, 3] {
            b.extend_from_slice(&code.to_le_bytes());
        }
        b.extend_from_slice(b"</variable_types>");
        b.extend_from_slice(b"<varnames>");
        for name in ["flag", "cnt", "ratio", "value", "code"] {
            let mut entry = [0u8; 129];
            entry[..name.len()].copy_from_slice(name.as_bytes());
            b.extend_from_slice(&entry);
        }
        b.extend_from_slice(b"</varnames>");
        b.extend_from_slice(b"<sortlist>");
        for _ in 0..5 {
            b.extend_from_slice(&0i16.to_le_bytes());
        }
        b.extend_from_slice(b"</sortlist>");
        b.extend_from_slice(b"<formats>");
        for f in ["%8.0g\0", "%8.0g\0", "%9.0g\0", "%10.0g\0", "%3s\0"] {
            b.extend_from_slice(f.as_bytes());
        }
        b.extend_from_slice(b"</formats>");
        b.extend_from_slice(b"<value_label_names>");
        for _ in 0..5 {
            b.extend_from_slice(&[0u8; 129]);
        }
        b.extend_from_slice(b"</value_label_names>");
        b.extend_from_slice(b"<variable_labels>");
        for l in ["标志位\0", "计数\0", "比率\0", "数值\0", "代码\0"] {
            let mut entry = [0u8; 321];
            entry[..l.len()].copy_from_slice(l.as_bytes());
            b.extend_from_slice(&entry);
        }
        b.extend_from_slice(b"</variable_labels>");
        b.extend_from_slice(b"<characteristics></characteristics>");
        b.extend_from_slice(b"<data>");
        // 行宽 = 1 + 2 + 4 + 8 + 3 = 18
        let rows: [(i8, i16, f32, f64, &str); 2] =
            [(1, 300, 0.5, 1.25, "abc"), (0, -7, -1.5, 100.0, "xyz")];
        for (flag, cnt, ratio, value, code) in rows {
            b.push(flag as u8);
            b.extend_from_slice(&cnt.to_le_bytes());
            b.extend_from_slice(&ratio.to_le_bytes());
            b.extend_from_slice(&value.to_le_bytes());
            let mut s = [0u8; 3];
            s[..code.len()].copy_from_slice(code.as_bytes());
            b.extend_from_slice(&s);
        }
        b.extend_from_slice(b"</data><strls></strls><value_labels></value_labels></stata_dta>");

        let dir = std::env::temp_dir().join("nuphus-dta-test-118");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("synthetic118.dta");
        std::fs::write(&path, &b).unwrap();
        path
    }

    #[test]
    fn read_dta_preview_parses_synthetic_dta119() {
        let path = write_synthetic_dta119();
        let p = read_dta_preview(path.to_string_lossy().to_string(), None)
            .expect("合成 dta-119 应解析成功");

        assert_eq!(p.columns.len(), 4);
        assert_eq!(
            p.columns
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>(),
            vec!["id", "value", "year", "firm_id"]
        );
        assert_eq!(p.columns[2].type_label, "int");
        assert_eq!(p.columns[3].type_label, "str6");
        // 321 定宽标签必须读对（null 结尾读法会在第二个标签起错位）
        assert_eq!(p.columns[0].label, "企业编号");
        assert_eq!(p.columns[1].label, "被解释变量");
        assert_eq!(p.columns[3].label, "股票代码");
        assert_eq!(p.columns[2].format, "%8.0g");
        assert_eq!(p.total_rows, 3);
        assert!(!p.truncated);
        assert_eq!(p.dataset_label, "合成测试面板");
        assert_eq!(p.byteorder, "LSF");

        assert_eq!(p.rows[0], vec!["1", "0.315142", "2020", "000948"]);
        assert_eq!(p.rows[1], vec!["2", ".", "2021", "300235"]); // NaN → "."
        assert_eq!(p.rows[2], vec!["3", "-12.5", "2022", "002362"]);

        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn read_dta_preview_parses_synthetic_dta118() {
        // 118：K 是 2 字节；类型表 -6/-7/-9 只在 118 真实数据里出现过
        let path = write_synthetic_dta118();
        let p = read_dta_preview(path.to_string_lossy().to_string(), None)
            .expect("合成 dta-118 应解析成功");

        assert_eq!(p.columns.len(), 5);
        assert_eq!(
            p.columns
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>(),
            vec!["flag", "cnt", "ratio", "value", "code"]
        );
        assert_eq!(p.columns[0].type_label, "byte");
        assert_eq!(p.columns[1].type_label, "int");
        assert_eq!(p.columns[2].type_label, "float");
        assert_eq!(p.columns[3].type_label, "double");
        assert_eq!(p.columns[4].type_label, "str3");
        assert_eq!(p.columns[0].label, "标志位");
        assert_eq!(p.columns[4].label, "代码");
        assert_eq!(p.total_rows, 2);

        assert_eq!(p.rows[0], vec!["1", "300", "0.5", "1.25", "abc"]);
        assert_eq!(p.rows[1], vec!["0", "-7", "-1.5", "100", "xyz"]);

        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn read_dta_preview_truncates_to_max_rows() {
        let path = write_synthetic_dta119();
        let p = read_dta_preview(path.to_string_lossy().to_string(), Some(2)).unwrap();
        assert_eq!(p.shown_rows, 2);
        assert!(p.truncated);
        assert_eq!(p.rows.len(), 2);

        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn read_dta_preview_rejects_legacy_format() {
        let dir = std::env::temp_dir().join("nuphus-dta-legacy");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("old.dta");
        std::fs::write(&path, [0x71u8, 0x02, 0x01, 0x01, 0x05, 0x00]).unwrap();
        let err = read_dta_preview(path.to_string_lossy().to_string(), None)
            .expect_err("旧格式必须报错而不是吐乱码");
        assert!(err.contains("旧版"), "错误句应说明是旧格式：{err}");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_dta_preview_rejects_unsupported_release() {
        let dir = std::env::temp_dir().join("nuphus-dta-rel");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("r120.dta");
        let mut b = Vec::new();
        b.extend_from_slice(b"<stata_dta><header><release>120</release><byteorder>LSF</byteorder>");
        b.extend_from_slice(b"<K>");
        b.extend_from_slice(&1i32.to_le_bytes());
        b.extend_from_slice(b"</K><N>");
        b.extend_from_slice(&1i64.to_le_bytes());
        b.extend_from_slice(b"</N><label>");
        b.extend_from_slice(&0u16.to_le_bytes());
        b.extend_from_slice(b"</label></header></stata_dta>");
        std::fs::write(&path, &b).unwrap();
        let err = read_dta_preview(path.to_string_lossy().to_string(), None)
            .expect_err("未知 release 必须报错");
        assert!(err.contains("120"), "错误句应点名版本：{err}");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_dta_preview_rejects_corrupted_row_width() {
        // 行宽自校验：类型表说 8 字节/行 × 3 行 = 24，但 data 段只有 10 字节
        // （后面补 filler 让文件足够长，使校验走到「结构比对」而不是「越界」）——
        // 数据段结束处不是 </data> → 报错。修复前用「到文件尾」算剩余字节，
        // 尾部小节会把校验撑过，10 字节数据 + 19 字节标签 = 29 ≥ 24 放行，
        // 然后把 XML 标签当 double 读出来（2026-11-29 实测踩到）。
        let mut b: Vec<u8> = Vec::new();
        b.extend_from_slice(b"<stata_dta><header><release>119</release><byteorder>LSF</byteorder>");
        b.extend_from_slice(b"<K>");
        b.extend_from_slice(&1i32.to_le_bytes());
        b.extend_from_slice(b"</K><N>");
        b.extend_from_slice(&3i64.to_le_bytes());
        b.extend_from_slice(b"</N><label>");
        b.extend_from_slice(&0u16.to_le_bytes());
        b.extend_from_slice(b"</label><timestamp>t</timestamp></header>");
        b.extend_from_slice(b"<map></map><variable_types>");
        b.extend_from_slice(&(-10i16).to_le_bytes());
        b.extend_from_slice(b"</variable_types><varnames>");
        let mut entry = [0u8; 129];
        entry[..2].copy_from_slice(b"id");
        b.extend_from_slice(&entry);
        b.extend_from_slice(b"</varnames><formats>");
        b.extend_from_slice(b"%9.0g\0");
        b.extend_from_slice(b"</formats><value_label_names>");
        b.extend_from_slice(&[0u8; 129]);
        b.extend_from_slice(b"</value_label_names><variable_labels>");
        b.extend_from_slice(&[0u8; 321]);
        b.extend_from_slice(b"</variable_labels><characteristics></characteristics><data>");
        b.extend_from_slice(&[0u8; 10]); // 远不够 3×8
        b.extend_from_slice(&[0xAAu8; 40]); // filler：让 data_start+24 落在 filler 里
        b.extend_from_slice(b"</data></stata_dta>");

        let dir = std::env::temp_dir().join("nuphus-dta-corrupt");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("corrupt.dta");
        std::fs::write(&path, &b).unwrap();
        let err = read_dta_preview(path.to_string_lossy().to_string(), None)
            .expect_err("行宽对不上必须报错");
        assert!(err.contains("行宽校验失败"), "错误句应点名行宽校验：{err}");

        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod file_preview_tests {
    use super::*;

    #[test]
    fn decode_text_bytes_handles_gbk_and_utf16_bom() {
        let (gbk, _, _) = encoding_rs::GBK.encode("中文预览");
        assert_eq!(decode_text_bytes(&gbk).unwrap(), "中文预览");

        let utf16: Vec<u8> = "中文预览"
            .encode_utf16()
            .flat_map(|v| v.to_le_bytes())
            .collect();
        let mut bom = vec![0xFF, 0xFE];
        bom.extend(utf16);
        assert_eq!(decode_text_bytes(&bom).unwrap(), "中文预览");
    }

    #[test]
    fn file_metadata_reports_real_file_fields() {
        let dir = std::env::temp_dir().join(format!("nuphus-file-meta-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sample.csv");
        std::fs::write(&path, b"a,b\n1,2\n").unwrap();

        let meta = file_metadata(path.to_string_lossy().to_string()).unwrap();
        assert_eq!(meta.name, "sample.csv");
        assert_eq!(meta.extension, "csv");
        assert_eq!(meta.size, 8);
        assert!(!meta.is_dir);

        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn office_preview_reads_real_xlsx_through_core_parser() {
        let dir = std::env::temp_dir().join(format!("nuphus-office-xlsx-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sample.xlsx");
        nuphus::utils::xlsx_write::write_text_to_xlsx(
            path.to_string_lossy().as_ref(),
            "城市,年份\n北京,2024",
            "Sheet1",
        )
        .unwrap();

        let preview = read_office_preview(path.to_string_lossy().to_string(), None).unwrap();
        assert!(preview.text.contains("Sheet1"));
        assert!(preview.text.contains("北京"));
        assert!(!preview.truncated);

        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn office_preview_rejects_unknown_type_without_opening_it() {
        let dir = std::env::temp_dir().join(format!("nuphus-office-meta-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sample.bin");
        std::fs::write(&path, b"not office").unwrap();

        let err = read_office_preview(path.to_string_lossy().to_string(), None).unwrap_err();
        assert!(err.contains("不支持 Office"));

        let _ = std::fs::remove_dir_all(dir);
    }
}
