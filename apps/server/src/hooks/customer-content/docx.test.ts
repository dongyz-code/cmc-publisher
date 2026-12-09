import assert from 'node:assert/strict';
import mammoth from 'mammoth';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { dataDir } from '@/configs/dirs.js';
import { convertDocx, prepareDocx } from './docx.js';

const mammothSampleDir = join(
  dirname(fileURLToPath(import.meta.resolve('mammoth/package.json'))),
  'test',
  'test-data',
);

test('DOCX conversion keeps structured HTML and caches it by source fingerprint', async (t) => {
  const filePath = join(dataDir, `docx-conversion-${randomUUID()}.docx`);
  const cachePath = join(
    dataDir,
    'prepared',
    `docx-${createHash('sha256').update('docx sample').digest('hex')}.json`,
  );
  writeFileSync(filePath, 'docx sample');
  t.after(() => {
    rmSync(filePath, { force: true });
    rmSync(cachePath, { force: true });
  });

  let conversions = 0;
  const convert = async () => {
    conversions += 1;
    return {
      content_html:
        '<h2>失眠的表现</h2><p><strong>重点</strong></p><table><tr><td>建议</td></tr></table>',
      content_text: '失眠的表现\n重点\n建议',
    };
  };
  const first = await prepareDocx(filePath, convert);
  const cached = await prepareDocx(filePath, convert);

  assert.equal(first?.content_html.includes('<h2>'), true);
  assert.equal(first?.content_html.includes('<strong>'), true);
  assert.equal(first?.content_html.includes('<table>'), true);
  assert.deepEqual(cached, first);
  assert.equal(conversions, 1);
});

test('DOCX with machine-local image references falls back to original file processing', async (t) => {
  const filePath = join(dataDir, `docx-images-${randomUUID()}.docx`);
  writeFileSync(filePath, 'docx with image');
  t.after(() => rmSync(filePath, { force: true }));
  const result = await prepareDocx(filePath, async () => ({
    content_html: '<p>Text</p><img src="file:///C:/temporary/image.png">',
    content_text: 'Text',
  }));
  assert.equal(result, null);
});

test('DOCX with embedded pictures falls back until image assets can be uploaded publicly', async (t) => {
  const filePath = join(dataDir, `docx-images-${randomUUID()}.docx`);
  const cachePath = join(
    dataDir,
    'prepared',
    `docx-${createHash('sha256').update('docx embedded image').digest('hex')}.json`,
  );
  writeFileSync(filePath, 'docx embedded image');
  t.after(() => {
    rmSync(filePath, { force: true });
    rmSync(cachePath, { force: true });
  });
  const result = await prepareDocx(filePath, async () => ({
    content_html: '<p>Text</p><img src="data:image/png;base64,aGVsbG8=">',
    content_text: 'Text',
  }));
  assert.equal(result, null);
});

test('Mammoth extracts headings, lists, and tables from real DOCX files without LibreOffice', async () => {
  const heading = await convertDocx(
    readFileSync(join(mammothSampleDir, 'embedded-style-map.docx')),
  );
  const emphasis = await convertDocx(
    readFileSync(join(mammothSampleDir, 'strict-format.docx')),
  );
  const table = await convertDocx(
    readFileSync(join(mammothSampleDir, 'tables.docx')),
  );
  const list = await convertDocx(
    readFileSync(join(mammothSampleDir, 'simple-list.docx')),
  );
  assert.match(heading!.content_html, /<h1\b/u);
  assert.match(table!.content_html, /<table>/u);
  assert.match(list!.content_html, /<ul>/u);
  assert.ok(heading!.content_text.includes('Walking on imported air'));
  const raw = await mammoth.extractRawText({
    path: join(mammothSampleDir, 'embedded-style-map.docx'),
  });
  assert.equal(heading!.content_text, raw.value.trim());
  assert.ok(emphasis!.content_html.length > 0);
});
