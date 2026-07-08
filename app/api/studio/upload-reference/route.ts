// POST /api/studio/upload-reference
//
// Server-side parser for PDF / DOCX reference attachments. Accepts a single
// file via multipart/form-data, runs the appropriate parser (pdf-parse for
// PDF, mammoth for Word), returns extracted plain text.
//
// Why this lives separately from /api/studio/chat/stream:
//   - chat/stream is JSON-only (the parsed text gets POSTed back as an
//     `attachments[]` entry). Decoupling means the chat turn payload stays
//     small + cacheable, and parsing failures don't crash the agent turn.
//   - File-bytes-through-SSE would force base64 overhead + memory pressure.
//
// Auth: admin only (same as chat).
// Limits: 10MB upload, 200KB extracted text retained (caller can re-request
// if they want more, but the studio prompt budget doesn't justify more).

import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { check } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Bump the body parser limit since we accept up to 10MB files. Next.js 14
// App Router defaults to 1MB which would silently 413 our PDFs.
export const maxDuration = 30;

const MAX_FILE_BYTES = 10 * 1024 * 1024;     // 10 MB upload cap
const MAX_EXTRACTED_BYTES = 200_000;          // 200 KB retained text cap

type ParseKind = 'pdf-text' | 'docx-text';

interface ParseSuccess {
  ok: true;
  name: string;
  kind: ParseKind;
  text: string;
  bytes_raw: number;       // original file size
  bytes_extracted: number; // extracted text length (truncated to MAX_EXTRACTED_BYTES)
  truncated: boolean;
}
interface ParseError {
  ok: false;
  error: string;
  hint?: string;
}

function jsonError(status: number, error: string, hint?: string): Response {
  const body: ParseError = { ok: false, error, ...(hint ? { hint } : {}) };
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return jsonError(401, 'unauthorized');
  // v2026-05-28 · 开放给 user role(剧本工作台全开)— rate limit 已经按 username 节流

  const csrfBlock = csrfGuard(req);
  if (csrfBlock) return csrfBlock;

  // Stricter rate limit than chat stream — file parsing is CPU+memory heavy
  // (pdf-parse + mammoth both do full doc walks). 20 / 5min per user keeps
  // accidental drag-and-drop floods from pinning the mac mini.
  const rl = check(`studio-upload:${session.username}`, 20, 5 * 60_000);
  if (!rl.allowed) {
    return new Response(
      JSON.stringify({ ok: false, error: 'rate_limited', retry_after_ms: rl.retryAfterMs }),
      { status: 429, headers: { 'content-type': 'application/json' } },
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch (e) {
    return jsonError(400, 'invalid multipart body', (e as Error).message);
  }

  const file = form.get('file');
  if (!(file instanceof File)) {
    return jsonError(400, 'missing "file" field (must be a File)');
  }
  if (file.size === 0) {
    return jsonError(400, 'file is empty');
  }
  if (file.size > MAX_FILE_BYTES) {
    return jsonError(
      413,
      `file too large: ${(file.size / 1024 / 1024).toFixed(1)}MB > ${MAX_FILE_BYTES / 1024 / 1024}MB`,
      'Split the document or extract just the section you need.',
    );
  }

  const lower = (file.name || '').toLowerCase();
  const mime = file.type || '';
  const isPdf = lower.endsWith('.pdf') || mime === 'application/pdf';
  const isDocx =
    lower.endsWith('.docx') ||
    mime.includes('officedocument.wordprocessingml');

  if (!isPdf && !isDocx) {
    return jsonError(
      400,
      `unsupported file type: ${file.name} (mime=${mime || 'unknown'})`,
      'This endpoint only handles .pdf and .docx. Plain text / markdown / html should be read in-browser (frontend file.text()), no upload needed.',
    );
  }

  const buf = Buffer.from(await file.arrayBuffer());

  let extractedRaw: string;
  let kind: ParseKind;
  try {
    if (isPdf) {
      kind = 'pdf-text';
      extractedRaw = await extractPdf(buf);
    } else {
      kind = 'docx-text';
      extractedRaw = await extractDocx(buf);
    }
  } catch (e) {
    const msg = (e as Error).message || String(e);
    // Distinguish worker-setup failure (Next.js bundling bug) from real
    // PDF content errors so the hint actually helps. Same idea for DOCX.
    let hint: string;
    if (isPdf) {
      if (/worker|chunks\/.*pdf/i.test(msg)) {
        hint =
          'pdfjs worker resolution failed — this is a Next.js bundling issue. ' +
          'Confirm `pdf-parse` + `pdfjs-dist` are in `experimental.serverComponentsExternalPackages` in next.config.js, then restart the service.';
      } else if (/password|encrypt/i.test(msg)) {
        hint = 'PDF is password-protected. Remove the password before uploading.';
      } else if (/no text|empty/i.test(msg)) {
        hint = 'PDF may be image-only (scanned). Run OCR via the `paddle-ocr` / `mineru-ocr` skill first, then upload as .txt.';
      } else {
        hint = 'PDF parse error — see message above. If it persists, try opening the file in Preview and re-saving.';
      }
    } else {
      hint = 'The .docx may be corrupted or use a non-standard format. Try re-saving from Word as .docx.';
    }
    return jsonError(422, `parse failed: ${msg}`, hint);
  }

  // Normalize whitespace — keep paragraph breaks but collapse runs of
  // spaces/tabs/blank lines. Helps the agent get cleaner reference text
  // without wasting tokens on PDF column-stitching artifacts.
  const normalized = extractedRaw
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const text = normalized.slice(0, MAX_EXTRACTED_BYTES);
  const truncated = normalized.length > MAX_EXTRACTED_BYTES;

  if (!text) {
    return jsonError(
      422,
      'parsed file contains no extractable text',
      isPdf
        ? 'PDF likely image-only (scanned). Run OCR before uploading.'
        : 'The DOCX has no readable paragraphs — possibly only embedded images.',
    );
  }

  const out: ParseSuccess = {
    ok: true,
    name: file.name,
    kind,
    text,
    bytes_raw: file.size,
    bytes_extracted: text.length,
    truncated,
  };
  return new Response(JSON.stringify(out), {
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * PDF text extraction via `pdf-parse` v2.x (PDFParse class API).
 *
 * v1.x had a quirky auto-fixture-loader bug, which is why a lot of online
 * snippets recommend deep-importing `pdf-parse/lib/pdf-parse.js`. v2.x dropped
 * the fixture loader and only exposes the standard package entry, so we use
 * the public API: `new PDFParse({ data }).getText() → { text }`.
 */
async function extractPdf(buf: Buffer): Promise<string> {
  const { PDFParse } = await import('pdf-parse');
  // PDFParse accepts Node Buffer directly; it auto-converts to Uint8Array.
  const parser = new PDFParse({ data: buf });
  try {
    const result = await parser.getText();
    return result?.text ?? '';
  } finally {
    // Free pdfjs-dist worker state — important under server load to avoid
    // memory leaks from un-destroyed PDFs.
    await parser.destroy().catch(() => {});
  }
}

/**
 * DOCX text extraction via `mammoth`. We use `extractRawText` (not
 * `convertToHtml`) because we don't need formatting — we just want the
 * narrative content as input to the LLM. mammoth handles paragraph + run
 * boundaries with newlines automatically.
 */
async function extractDocx(buf: Buffer): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mammoth = await import('mammoth');
  const result = await mammoth.extractRawText({ buffer: buf });
  return result?.value ?? '';
}
