import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type ArtifactCategory =
  | "image"
  | "pptx"
  | "docx"
  | "pdf"
  | "latex"
  | "spreadsheet"
  | "markdown"
  | "code"
  | "other";

export interface ArtifactSummary {
  path: string;
  relPath: string;
  name: string;
  ext: string;
  category: ArtifactCategory;
  sizeBytes: number;
  modifiedAt: string;
  source?: "file_change" | "image_view" | "image_gen" | "command" | "workspace";
}

export interface PreviewSlide {
  index: number;
  title: string;
  bullets: string[];
  notes: string;
  imageCount: number;
}

export interface PreviewTable {
  headers: string[];
  rows: string[][];
  totalRows: number;
  sheetName?: string;
}

export interface ArtifactPreviewResult {
  path: string;
  relPath: string;
  name: string;
  ext: string;
  category: ArtifactCategory;
  sizeBytes: number;
  modifiedAt: string;
  // Visual preview payloads (base64 data URIs, strictly size-capped)
  imageDataUrl?: string;
  thumbnailDataUrl?: string;
  pageImages?: Array<{ page: number; dataUrl: string }>;
  // Structured document previews
  slides?: PreviewSlide[];
  docBlocks?: Array<{ kind: "heading" | "paragraph" | "table"; level?: number; text?: string; rows?: string[][] }>;
  latexOutline?: {
    title: string | null;
    sections: Array<{ level: string; title: string; line: number }>;
    figures: string[];
    compiledPdfPath: string | null;
  };
  table?: PreviewTable;
  textPreview?: string;
  pageCount?: number | null;
  truncated?: boolean;
  warnings: string[];
}

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp"]);
const CODE_EXTS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".r", ".do", ".ado",
  ".go", ".rs", ".java", ".cpp", ".c", ".h", ".sh", ".zsh", ".sql", ".css",
  ".html", ".htm", ".json", ".yaml", ".yml", ".toml", ".xml", ".bib",
]);
const MARKDOWN_EXTS = new Set([".md", ".mdx", ".txt", ".qmd", ".rmd", ".rst"]);
const MAX_PREVIEW_BYTES = 25 * 1024 * 1024; // 25 MB hard cap
const MAX_INLINE_IMAGE_BYTES = 1_500_000; // 1.5 MB raw before resize (<= 2 MB base64)
const MAX_TEXT_READ_BYTES = 256 * 1024; // 256 KB streaming cap for text/CSV/LaTeX
const MAX_TEXT_CHARS = 18_000;

const SENSITIVE_BASENAMES = new Set([".env", ".npmrc", ".netrc", "id_rsa", "id_ed25519", "id_ecdsa", "credentials.json"]);
const SENSITIVE_PATTERNS = [/^\.env\./i, /\.(pem|key|p12|pfx|keystore)$/i, /secret/i, /credential/i, /private[_-]?key/i];

function isSensitiveFile(absPath: string): boolean {
  const base = path.basename(absPath).toLowerCase();
  if (SENSITIVE_BASENAMES.has(base)) return true;
  if (absPath.includes(`${path.sep}.git${path.sep}config`)) return true;
  return SENSITIVE_PATTERNS.some((p) => p.test(base));
}

function readBoundedUtf8(absPath: string, maxBytes = MAX_TEXT_READ_BYTES): { text: string; truncated: boolean; isBinary: boolean } {
  const fd = fs.openSync(absPath, "r");
  try {
    const stat = fs.fstatSync(fd);
    const toRead = Math.min(stat.size, maxBytes);
    const buf = Buffer.alloc(toRead);
    const bytesRead = fs.readSync(fd, buf, 0, toRead, 0);
    const slice = buf.subarray(0, bytesRead);
    const probe = slice.subarray(0, Math.min(slice.length, 8192));
    if (probe.includes(0)) {
      return { text: "", truncated: false, isBinary: true };
    }
    return {
      text: slice.toString("utf8"),
      truncated: stat.size > maxBytes,
      isBinary: false,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function classifyArtifactCategory(filePath: string): ArtifactCategory {
  const ext = path.extname(filePath).toLowerCase();
  if (IMAGE_EXTS.has(ext)) return "image";
  if (ext === ".pptx" || ext === ".ppt") return "pptx";
  if (ext === ".docx" || ext === ".doc") return "docx";
  if (ext === ".pdf") return "pdf";
  if (ext === ".tex" || ext === ".ltx") return "latex";
  if (ext === ".csv" || ext === ".tsv" || ext === ".xlsx" || ext === ".xls") return "spreadsheet";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (CODE_EXTS.has(ext)) return "code";
  return "other";
}

function getExtendedPath(): string {
  const extras = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
  const parts = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const e of extras) {
    if (!parts.includes(e)) parts.push(e);
  }
  return parts.join(path.delimiter);
}

function execSafe(cmd: string, args: string[], timeoutMs = 8000): { ok: boolean; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(cmd, args, {
      encoding: "utf8",
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, PATH: getExtendedPath() },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, stdout, stderr: "" };
  } catch (err) {
    const e = err as { stdout?: Buffer | string; stderr?: Buffer | string; message?: string };
    return {
      ok: false,
      stdout: typeof e.stdout === "string" ? e.stdout : e.stdout?.toString("utf8") ?? "",
      stderr: typeof e.stderr === "string" ? e.stderr : e.stderr?.toString("utf8") ?? e.message ?? "",
    };
  }
}

function fileToDataUrl(filePath: string, mime: string): string {
  const buf = fs.readFileSync(filePath);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function mimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    case ".gif": return "image/gif";
    case ".webp": return "image/webp";
    case ".svg": return "image/svg+xml";
    case ".bmp": return "image/bmp";
    default: return "application/octet-stream";
  }
}

function tryQuickLookThumbnail(absPath: string): string | undefined {
  if (process.platform !== "darwin") return undefined;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "duo-ql-"));
  try {
    const res = execSafe("qlmanage", ["-t", "-s", "1000", "-o", tmpDir, absPath], 6000);
    if (!res.ok) return undefined;
    const pngs = fs.readdirSync(tmpDir).filter((f) => f.toLowerCase().endsWith(".png"));
    if (pngs.length === 0) return undefined;
    const thumbPath = path.join(tmpDir, pngs[0]);
    const st = fs.statSync(thumbPath);
    if (st.size > 0 && st.size <= MAX_INLINE_IMAGE_BYTES) {
      return fileToDataUrl(thumbPath, "image/png");
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Strictly verify that targetPath resolves inside one of the allowed roots or exact allowlisted artifact paths.
 */
export function resolveAllowedArtifactPath(
  requestedPath: string,
  allowedRoots: string[],
  allowlistedFiles: string[] = []
): { absPath: string; relPath: string } {
  if (!requestedPath || /[\0\r\n]/.test(requestedPath)) {
    throw new Error("非法文件路径参数");
  }
  const primaryRoot = allowedRoots[0] ? path.resolve(allowedRoots[0]) : process.cwd();
  const candidate = path.isAbsolute(requestedPath) ? requestedPath : path.resolve(primaryRoot, requestedPath);
  if (!fs.existsSync(candidate)) {
    throw new Error(`文件不存在: ${requestedPath}`);
  }
  const realTarget = fs.realpathSync(candidate);
  const stat = fs.statSync(realTarget);
  if (!stat.isFile()) {
    throw new Error(`目标不是可预览的普通文件: ${requestedPath}`);
  }
  if (isSensitiveFile(realTarget)) {
    throw new Error("安全拦截：禁止在工作台预览密钥、环境变量或敏感凭证文件。");
  }

  const realAllowFiles = new Set<string>();
  for (const f of allowlistedFiles) {
    try {
      if (fs.existsSync(f)) realAllowFiles.add(fs.realpathSync(f));
    } catch {
      // ignore
    }
  }

  let matchedRoot: string | null = null;
  for (const root of allowedRoots) {
    try {
      if (!fs.existsSync(root)) continue;
      const realRoot = fs.realpathSync(root);
      const rel = path.relative(realRoot, realTarget);
      if (rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel)) {
        matchedRoot = realRoot;
        break;
      }
    } catch {
      // ignore
    }
  }

  if (!matchedRoot && !realAllowFiles.has(realTarget)) {
    throw new Error("安全拦截：仅允许预览当前项目工作区或本次任务关联的产出/图片文件。");
  }

  const relPath = matchedRoot ? path.relative(matchedRoot, realTarget) : path.basename(realTarget);
  return { absPath: realTarget, relPath };
}

function parsePptxWithPython(absPath: string): { slides: PreviewSlide[]; warning?: string } {
  const pyCode = `
import sys, json, zipfile, re
import xml.etree.ElementTree as ET

path = sys.argv[1]
slides = []
with zipfile.ZipFile(path, 'r') as z:
    infos = z.infolist()
    if len(infos) > 1500:
        raise ValueError("压缩包条目过多，出于安全已中止解析")
    total_xml = 0
    names = [n for n in z.namelist() if re.match(r'^ppt/slides/slide\\d+\\.xml$', n)]
    names.sort(key=lambda n: int(re.search(r'slide(\\d+)\\.xml$', n).group(1)))
    for idx, name in enumerate(names[:60], 1):
        zi = z.getinfo(name)
        if zi.file_size > 2 * 1024 * 1024 or total_xml + zi.file_size > 10 * 1024 * 1024:
            break
        total_xml += zi.file_size
        root = ET.fromstring(z.read(name))
        title = ""
        bullets = []
        # Extract text per shape
        for sp in root.iter():
            tag = sp.tag.split('}')[-1]
            if tag == 'sp':
                texts = []
                is_title = False
                for el in sp.iter():
                    et = el.tag.split('}')[-1]
                    if et == 'ph':
                        ph_type = el.attrib.get('type', '')
                        if ph_type in ('title', 'ctrTitle', 'subTitle'):
                            is_title = True
                    elif et == 'p':
                        p_txt = ''.join((t.text or '') for t in el.iter() if t.tag.split('}')[-1] == 't').strip()
                        if p_txt:
                            texts.append(p_txt)
                if texts:
                    if is_title and not title:
                        title = ' '.join(texts)[:200]
                    else:
                        bullets.extend(texts)
        if not title and bullets:
            title = bullets[0][:200]
            bullets = bullets[1:]
        img_count = sum(1 for el in root.iter() if el.tag.split('}')[-1] == 'blip')
        notes = ""
        note_name = f"ppt/notesSlides/notesSlide{idx}.xml"
        if note_name in z.namelist():
            try:
                nroot = ET.fromstring(z.read(note_name))
                ntexts = [t.text.strip() for t in nroot.iter() if t.tag.split('}')[-1] == 't' and t.text and t.text.strip()]
                notes = ' '.join(ntexts)[:600]
            except Exception:
                pass
        slides.append({
            "index": idx,
            "title": title or f"第 {idx} 页",
            "bullets": [b[:300] for b in bullets[:20]],
            "notes": notes,
            "imageCount": img_count,
        })
print(json.dumps({"slides": slides}, ensure_ascii=False))
`;
  const res = execSafe("python3", ["-c", pyCode, absPath], 8000);
  if (!res.ok) {
    return { slides: [], warning: `PPTX 文本解析失败: ${res.stderr.slice(0, 200)}` };
  }
  try {
    const parsed = JSON.parse(res.stdout) as { slides?: PreviewSlide[] };
    return { slides: parsed.slides ?? [] };
  } catch {
    return { slides: [], warning: "PPTX 解析输出异常" };
  }
}

function parseDocxWithPython(absPath: string): {
  blocks: Array<{ kind: "heading" | "paragraph" | "table"; level?: number; text?: string; rows?: string[][] }>;
  warning?: string;
} {
  const pyCode = `
import sys, json, zipfile
import xml.etree.ElementTree as ET

path = sys.argv[1]
blocks = []
with zipfile.ZipFile(path, 'r') as z:
    if len(z.infolist()) > 1500 or 'word/document.xml' not in z.namelist():
        print(json.dumps({"blocks": []}))
        sys.exit(0)
    zi = z.getinfo('word/document.xml')
    if zi.file_size > 6 * 1024 * 1024:
        raise ValueError("DOCX 正文 XML 过大（>6MB），出于内存保护已中止解析")
    root = ET.fromstring(z.read('word/document.xml'))
    body = None
    for el in root.iter():
        if el.tag.split('}')[-1] == 'body':
            body = el
            break
    if body is not None:
        for child in body:
            if len(blocks) >= 120:
                break
            tag = child.tag.split('}')[-1]
            if tag == 'p':
                style = ""
                for el in child.iter():
                    if el.tag.split('}')[-1] == 'pStyle':
                        for k, v in el.attrib.items():
                            if k.endswith('val'):
                                style = v
                txt = ''.join((t.text or '') for t in child.iter() if t.tag.split('}')[-1] == 't').strip()
                if not txt:
                    continue
                if 'Heading' in style or 'Title' in style or '标题' in style:
                    lvl = 1
                    for ch in style:
                        if ch.isdigit():
                            lvl = int(ch)
                            break
                    blocks.append({"kind": "heading", "level": lvl, "text": txt[:300]})
                else:
                    blocks.append({"kind": "paragraph", "text": txt[:1200]})
            elif tag == 'tbl':
                rows = []
                for tr in child:
                    if tr.tag.split('}')[-1] != 'tr':
                        continue
                    row = []
                    for tc in tr:
                        if tc.tag.split('}')[-1] != 'tc':
                            continue
                        cell_txt = ''.join((t.text or '') for t in tc.iter() if t.tag.split('}')[-1] == 't').strip()
                        row.append(cell_txt[:120])
                    if row:
                        rows.append(row[:12])
                    if len(rows) >= 25:
                        break
                if rows:
                    blocks.append({"kind": "table", "rows": rows})
print(json.dumps({"blocks": blocks}, ensure_ascii=False))
`;
  const res = execSafe("python3", ["-c", pyCode, absPath], 8000);
  if (!res.ok) {
    return { blocks: [], warning: `DOCX 解析失败: ${res.stderr.slice(0, 200)}` };
  }
  try {
    const parsed = JSON.parse(res.stdout) as { blocks?: ArtifactPreviewResult["docBlocks"] };
    return { blocks: parsed.blocks ?? [] };
  } catch {
    return { blocks: [], warning: "DOCX 解析输出异常" };
  }
}

function parseXlsxWithPython(absPath: string): { table?: PreviewTable; warning?: string } {
  const pyCode = `
import sys, json, zipfile
import xml.etree.ElementTree as ET

path = sys.argv[1]
with zipfile.ZipFile(path, 'r') as z:
    shared = []
    if 'xl/sharedStrings.xml' in z.namelist():
        sroot = ET.fromstring(z.read('xl/sharedStrings.xml'))
        for si in sroot:
            if si.tag.split('}')[-1] == 'si':
                txt = ''.join((t.text or '') for t in si.iter() if t.tag.split('}')[-1] == 't')
                shared.append(txt)
    sheets = sorted([n for n in z.namelist() if n.startswith('xl/worksheets/sheet') and n.endswith('.xml')])
    if not sheets:
        print(json.dumps({}))
        sys.exit(0)
    root = ET.fromstring(z.read(sheets[0]))
    all_rows = []
    for row_el in root.iter():
        if row_el.tag.split('}')[-1] != 'row':
            continue
        vals = []
        for c in row_el:
            if c.tag.split('}')[-1] != 'c':
                continue
            ctype = c.attrib.get('t', '')
            v = ''
            for ch in c:
                ctag = ch.tag.split('}')[-1]
                if ctag == 'v' and ch.text is not None:
                    if ctype == 's':
                        idx = int(ch.text)
                        v = shared[idx] if 0 <= idx < len(shared) else ch.text
                    else:
                        v = ch.text
                elif ctag == 'is':
                    v = ''.join((t.text or '') for t in ch.iter() if t.tag.split('}')[-1] == 't')
            vals.append(v[:100])
        if any(x.strip() for x in vals):
            all_rows.append(vals[:16])
    headers = all_rows[0] if all_rows else []
    body = all_rows[1:51] if len(all_rows) > 1 else []
    print(json.dumps({"headers": headers, "rows": body, "totalRows": max(0, len(all_rows) - 1), "sheetName": sheets[0].split('/')[-1]}, ensure_ascii=False))
`;
  const res = execSafe("python3", ["-c", pyCode, absPath], 8000);
  if (!res.ok) return { warning: `XLSX 解析失败: ${res.stderr.slice(0, 200)}` };
  try {
    const parsed = JSON.parse(res.stdout) as PreviewTable;
    if (Array.isArray(parsed.headers)) return { table: parsed };
    return {};
  } catch {
    return { warning: "XLSX 解析输出异常" };
  }
}

function parseCsvPreview(absPath: string, delimiter: string): PreviewTable {
  const bounded = readBoundedUtf8(absPath, MAX_TEXT_READ_BYTES);
  const raw = bounded.text;
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const splitLine = (line: string): string[] => {
    const cols: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cols.push(cur.trim().slice(0, 100));
        cur = "";
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim().slice(0, 100));
    return cols.slice(0, 16);
  };
  const headers = lines.length > 0 ? splitLine(lines[0]) : [];
  const rows = lines.slice(1, 51).map(splitLine);
  return { headers, rows, totalRows: Math.max(0, lines.length - 1) };
}

function parseLatexOutline(absPath: string, text: string) {
  const titleMatch = text.match(/\\title(?:\[[^\]]*\])?\{([^}]{1,200})\}/);
  const sections: Array<{ level: string; title: string; line: number }> = [];
  const figures: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sec = line.match(/\\(chapter|section|subsection|subsubsection)\*?\{([^}]{1,140})\}/);
    if (sec && sections.length < 60) {
      sections.push({ level: sec[1], title: sec[2].trim(), line: i + 1 });
    }
    const figMatches = line.matchAll(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g);
    for (const fm of figMatches) {
      const rawFig = fm[1].trim();
      if (rawFig && !figures.includes(rawFig) && figures.length < 30) {
        figures.push(rawFig);
      }
    }
  }
  const siblingPdf = absPath.replace(/\.tex$/i, ".pdf");
  const compiledPdfPath = fs.existsSync(siblingPdf) ? siblingPdf : null;
  return {
    title: titleMatch ? titleMatch[1].trim() : null,
    sections,
    figures,
    compiledPdfPath,
  };
}

function previewPdf(absPath: string): {
  pageImages: Array<{ page: number; dataUrl: string }>;
  textPreview?: string;
  pageCount: number | null;
  warnings: string[];
} {
  const warnings: string[] = [];
  const pageImages: Array<{ page: number; dataUrl: string }> = [];
  let textPreview: string | undefined;
  let pageCount: number | null = null;

  // Render first 4 pages as PNG via pdftoppm if installed
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "duo-pdf-"));
  try {
    const prefix = path.join(tmpDir, "page");
    const render = execSafe("pdftoppm", ["-png", "-r", "125", "-f", "1", "-l", "4", absPath, prefix], 10_000);
    if (render.ok) {
      const pngs = fs
        .readdirSync(tmpDir)
        .filter((f) => f.endsWith(".png"))
        .sort();
      pngs.forEach((f, idx) => {
        const p = path.join(tmpDir, f);
        if (fs.statSync(p).size <= MAX_INLINE_IMAGE_BYTES) {
          pageImages.push({ page: idx + 1, dataUrl: fileToDataUrl(p, "image/png") });
        }
      });
    } else {
      const ql = tryQuickLookThumbnail(absPath);
      if (ql) {
        pageImages.push({ page: 1, dataUrl: ql });
      } else {
        warnings.push("未检测到 pdftoppm，已降级为文本预览（可在侧栏直接打开原 PDF）");
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Extract text excerpt via pdftotext if available
  const txt = execSafe("pdftotext", ["-f", "1", "-l", "6", absPath, "-"], 6000);
  if (txt.ok && txt.stdout.trim()) {
    textPreview = txt.stdout.trim().slice(0, MAX_TEXT_CHARS);
  }
  const info = execSafe("pdfinfo", [absPath], 3000);
  if (info.ok) {
    const m = info.stdout.match(/Pages:\s+(\d+)/i);
    if (m) pageCount = Number(m[1]);
  }

  return { pageImages, textPreview, pageCount, warnings };
}

export function previewArtifactFile(params: {
  requestedPath: string;
  allowedRoots: string[];
  allowlistedFiles?: string[];
}): ArtifactPreviewResult {
  const { absPath, relPath } = resolveAllowedArtifactPath(
    params.requestedPath,
    params.allowedRoots,
    params.allowlistedFiles ?? []
  );
  const stat = fs.statSync(absPath);
  const name = path.basename(absPath);
  const ext = path.extname(absPath).toLowerCase();
  const category = classifyArtifactCategory(absPath);
  const warnings: string[] = [];

  if (stat.size > MAX_PREVIEW_BYTES) {
    return {
      path: absPath,
      relPath,
      name,
      ext,
      category,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      warnings: [`文件过大（${(stat.size / 1024 / 1024).toFixed(1)} MB > 25 MB 上限），请点击「在侧栏打开」查看原文件。`],
    };
  }

  const base: ArtifactPreviewResult = {
    path: absPath,
    relPath,
    name,
    ext,
    category,
    sizeBytes: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    warnings,
  };

  if (category === "image") {
    if (stat.size <= MAX_INLINE_IMAGE_BYTES || ext === ".svg") {
      base.imageDataUrl = fileToDataUrl(absPath, mimeForExt(ext));
    } else if (process.platform === "darwin") {
      // Resize large raster image safely via macOS sips into a temporary PNG
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "duo-img-"));
      try {
        const outPng = path.join(tmpDir, "preview.png");
        const r = execSafe("sips", ["-s", "format", "png", "-Z", "1600", absPath, "--out", outPng], 6000);
        if (r.ok && fs.existsSync(outPng)) {
          base.imageDataUrl = fileToDataUrl(outPng, "image/png");
          warnings.push("原图较大，已自动压缩至 1600px 高清预览");
        } else {
          warnings.push("原图超过 4MB 且压缩失败，请点击「在侧栏打开」查看");
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    } else {
      warnings.push("图片超过 4MB，请点击「在侧栏打开」查看原图");
    }
    return base;
  }

  if (category === "pptx") {
    if (ext === ".pptx") {
      const parsed = parsePptxWithPython(absPath);
      base.slides = parsed.slides;
      base.pageCount = parsed.slides.length;
      if (parsed.warning) warnings.push(parsed.warning);
    } else {
      warnings.push("旧版 .ppt 二进制格式仅支持封面缩略图，建议使用 .pptx 或在侧栏打开");
    }
    base.thumbnailDataUrl = tryQuickLookThumbnail(absPath);
    return base;
  }

  if (category === "docx") {
    if (ext === ".docx") {
      const parsed = parseDocxWithPython(absPath);
      base.docBlocks = parsed.blocks;
      if (parsed.warning) warnings.push(parsed.warning);
    } else {
      warnings.push("旧版 .doc 二进制格式仅支持缩略图预览");
    }
    base.thumbnailDataUrl = tryQuickLookThumbnail(absPath);
    return base;
  }

  if (category === "pdf") {
    const pdf = previewPdf(absPath);
    base.pageImages = pdf.pageImages;
    base.textPreview = pdf.textPreview;
    base.pageCount = pdf.pageCount;
    warnings.push(...pdf.warnings);
    return base;
  }

  if (category === "latex") {
    const bounded = readBoundedUtf8(absPath, MAX_TEXT_READ_BYTES);
    base.latexOutline = parseLatexOutline(absPath, bounded.text);
    base.truncated = bounded.truncated || bounded.text.length > MAX_TEXT_CHARS;
    base.textPreview = bounded.text.slice(0, MAX_TEXT_CHARS);
    return base;
  }

  if (category === "spreadsheet") {
    if (ext === ".csv" || ext === ".tsv") {
      base.table = parseCsvPreview(absPath, ext === ".tsv" ? "\t" : ",");
    } else if (ext === ".xlsx") {
      const x = parseXlsxWithPython(absPath);
      if (x.table) base.table = x.table;
      if (x.warning) warnings.push(x.warning);
    } else {
      warnings.push("旧版 .xls 二进制格式请在侧栏打开");
    }
    return base;
  }

  // Markdown / code / plain text (strictly bounded read to prevent OOM on large files)
  try {
    const bounded = readBoundedUtf8(absPath, MAX_TEXT_READ_BYTES);
    if (bounded.isBinary) {
      warnings.push("检测到二进制文件，请点击「在侧栏打开」查看");
      return base;
    }
    base.truncated = bounded.truncated || bounded.text.length > MAX_TEXT_CHARS;
    base.textPreview = bounded.text.slice(0, MAX_TEXT_CHARS);
  } catch (err) {
    warnings.push(`读取文件失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return base;
}

/**
 * Scan workspace for prominent deliverables (PPT / Word / PDF / LaTeX / Images / Spreadsheets) sorted by mtime DESC.
 */
export function scanWorkspaceDeliverables(rootPath: string, limit = 30): ArtifactSummary[] {
  const results: ArtifactSummary[] = [];
  const resolved = path.resolve(rootPath);
  const IGNORE = new Set([
    ".git", "node_modules", "dist", "build", "__pycache__", ".venv", "venv",
    ".next", ".nuxt", "target", ".cache", ".pytest_cache",
  ]);
  const DELIVERABLE_CATS = new Set<ArtifactCategory>(["pptx", "docx", "pdf", "latex", "image", "spreadsheet"]);

  const walk = (dir: string, depth: number) => {
    if (depth > 4 || results.length >= 250) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (IGNORE.has(ent.name)) continue;
      if (ent.name.startsWith(".") && ent.name !== ".duo-team") continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === "worktrees" || ent.name === "projects") continue;
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        const cat = classifyArtifactCategory(full);
        if (!DELIVERABLE_CATS.has(cat)) continue;
        try {
          const st = fs.statSync(full);
          if (st.size === 0) continue;
          results.push({
            path: full,
            relPath: path.relative(resolved, full),
            name: ent.name,
            ext: path.extname(ent.name).toLowerCase(),
            category: cat,
            sizeBytes: st.size,
            modifiedAt: st.mtime.toISOString(),
            source: "workspace",
          });
        } catch {
          // ignore
        }
      }
    }
  };

  walk(resolved, 0);
  results.sort((a, b) => Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt));
  return results.slice(0, limit);
}
