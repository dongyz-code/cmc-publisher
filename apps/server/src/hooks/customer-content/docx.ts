import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import mammoth from 'mammoth';
import { dataDir } from '@/configs/dirs.js';

export type PreparedDocx = {
  content_html: string;
  content_text: string;
};

export type DocxConverter = (bytes: Buffer) => Promise<PreparedDocx | null>;

const cacheDir = join(dataDir, 'prepared');

function hasLocalImageSource(html: string) {
  return [...html.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/giu)].some(
    (match) => /^(?:file:|\.\.?\/|[a-z]:\\)/iu.test(match[1]!),
  );
}

export async function convertDocx(bytes: Buffer): Promise<PreparedDocx | null> {
  const options = {
    includeEmbeddedStyleMap: true,
    includeDefaultStyleMap: true,
    styleMap: [
      'p[style-name="Title"] => h1:fresh',
      'p[style-name="Subtitle"] => h2:fresh',
    ],
    convertImage: mammoth.images.imgElement(async (image) => ({
      src: `data:${image.contentType};base64,${await image.read('base64')}`,
    })),
  };
  const [{ value: convertedHtml }, { value: convertedText }] = await Promise.all([
    mammoth.convertToHtml({ buffer: bytes }, options),
    mammoth.extractRawText({ buffer: bytes }),
  ]);
  const content_html = convertedHtml.trim();
  // Embedded assets need a separate public upload path; do not store inline images
  // that publishers may strip or platforms may reject.
  if (!content_html || /<img\b/iu.test(content_html)) return null;
  const content_text = convertedText.trim();
  return content_text ? { content_html, content_text } : null;
}

/** Convert structured DOCX XML once; channels reuse the cached HTML. */
export async function prepareDocx(
  filePath: string,
  convert: DocxConverter = convertDocx,
): Promise<PreparedDocx | null> {
  const bytes = readFileSync(filePath);
  const fingerprint = createHash('sha256').update(bytes).digest('hex');
  const cachePath = join(cacheDir, `docx-${fingerprint}.json`);
  try {
    const cached = JSON.parse(readFileSync(cachePath, 'utf8')) as PreparedDocx;
    if (
      cached.content_html &&
      cached.content_text &&
      !/<img\b/iu.test(cached.content_html) &&
      !hasLocalImageSource(cached.content_html)
    )
      return cached;
  } catch {
    // A cache miss or incomplete conversion falls through to Writer.
  }

  const prepared = await convert(bytes);
  if (!prepared) return null;
  if (
    /<img\b/iu.test(prepared.content_html) ||
    hasLocalImageSource(prepared.content_html)
  )
    return null;

  try {
    mkdirSync(cacheDir, { recursive: true });
    rmSync(cachePath, { force: true });
    writeFileSync(cachePath, JSON.stringify(prepared), 'utf8');
  } catch {
    console.error('cache prepared DOCX failed', fingerprint);
  }
  return prepared;
}
