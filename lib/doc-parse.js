import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SUPPORTED_DOC_TYPES = Object.freeze(['pdf', 'docx', 'md', 'markdown', 'pptx', 'doc', 'pptx']);

const PY_SCRIPT = `
import sys, json, os, re

def read_pdf(path):
    from pypdf import PdfReader
    reader = PdfReader(path)
    return "\\n".join((page.extract_text() or "") for page in reader.pages)

def read_docx(path):
    import docx
    doc = docx.Document(path)
    parts = []
    for p in doc.paragraphs:
        if p.text.strip():
            parts.append(p.text)
    for table in doc.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells]
            if any(cells):
                parts.append(" | ".join(cells))
    return "\\n".join(parts)

def read_pptx(path):
    from pptx import Presentation
    prs = Presentation(path)
    parts = []
    for i, slide in enumerate(prs.slides):
        parts.append(f"--- 第 {i+1} 页 ---")
        for shape in slide.shapes:
            if hasattr(shape, "text") and shape.text.strip():
                parts.append(shape.text.strip())
    return "\\n".join(parts)

def read_md(path):
    with open(path, "r", encoding="utf-8", errors="ignore") as f:
        return f.read()

path, ext = sys.argv[1], sys.argv[2].lower()
try:
    if ext == "pdf":
        text = read_pdf(path)
    elif ext in ("docx",):
        text = read_docx(path)
    elif ext in ("pptx",):
        text = read_pptx(path)
    elif ext in ("md", "markdown", "txt"):
        text = read_md(path)
    else:
        text = ""
    print(json.dumps({"ok": True, "text": text[:200000], "chars": len(text)}))
except Exception as e:
    print(json.dumps({"ok": False, "error": str(e)[:300]}))
`;

/**
 * Parse an uploaded document in a child Python process (uses the workspace
 * python with python-docx / python-pptx / pypdf available in the DSH runtime).
 *
 * @param {{ buffer: Buffer, fileName: string }} input
 * @param {(name: string) => string | undefined} resolvePython
 */
export async function parseDocument({ buffer, fileName }, resolvePython) {
  const ext = extensionOf(fileName);
  if (!SUPPORTED_DOC_TYPES.includes(ext)) {
    throw new Error(`不支持的文件类型：${ext || '未知'}，仅支持 PDF、Word（docx）、Markdown、PPTX。`);
  }
  const python = resolvePython('python');
  if (!python || !fs.existsSync(python)) {
    throw new Error('未找到可用的 Python 运行时，无法解析文档。');
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hive-doc-'));
  const docPath = path.join(tmpDir, `upload.${ext}`);
  fs.writeFileSync(docPath, buffer);
  try {
    const result = await runPython(python, PY_SCRIPT, [docPath, ext]);
    if (!result.ok) throw new Error(result.error || '文档解析失败。');
    return { text: result.text || '', chars: result.chars || 0, ext };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

/**
 * Deterministic local embedding: hash character n-grams into a fixed-size
 * vector and normalize. No network call, good enough for simple similarity.
 */
export function embedText(text, dimensions = 64) {
  const vector = new Array(dimensions).fill(0);
  const clean = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!clean) return vector;
  const grams = [];
  for (let i = 0; i < clean.length; i += 1) {
    grams.push(clean.slice(i, i + 2));
    if (i % 3 === 0) grams.push(clean.slice(i, i + 3));
  }
  for (const gram of grams) {
    let hash = 2166136261;
    for (let i = 0; i < gram.length; i += 1) {
      hash ^= gram.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % dimensions;
    vector[idx] += 1;
  }
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => Number((v / norm).toFixed(6)));
}

/** Split text into chunks for the knowledge base, each with its embedding. */
export function buildKnowledgeChunks(text, { size = 600, max = 200 } = {}) {
  const clean = String(text || '').replace(/\r/g, '').trim();
  if (!clean) return [];
  const chunks = [];
  let i = 0;
  while (i < clean.length && chunks.length < max) {
    const piece = clean.slice(i, i + size).trim();
    if (piece) chunks.push({ text: piece, vector: embedText(piece) });
    i += size;
  }
  return chunks;
}

export function extensionOf(fileName) {
  const name = String(fileName || '');
  const idx = name.lastIndexOf('.');
  return idx === -1 ? '' : name.slice(idx + 1).toLowerCase();
}

function runPython(python, script, args) {
  return new Promise((resolve) => {
    const child = spawn(python, ['-c', script, ...args], { windowsHide: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, 60000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (error) => { clearTimeout(timer); resolve({ ok: false, error: error.message }); });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const line = out.trim().split(/\r?\n/).pop() || '';
        const parsed = JSON.parse(line);
        resolve(parsed);
      } catch {
        resolve({ ok: false, error: (err || out || '解析失败').slice(0, 300) });
      }
    });
  });
}
