import { byteConversion, dayJsformat } from '@m170/utils/node';

import type { ListDir, ListFile, ListRender } from '@fastify/static';

const ICON_SYMBOLS = `
<svg class="icon-symbols" aria-hidden="true">
  <symbol id="folder-icon" viewBox="0 0 24 24">
    <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/>
  </symbol>
  <symbol id="file-icon" viewBox="0 0 24 24">
    <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/>
    <path d="M14 2v6h6"/>
  </symbol>
</svg>`;

const ICONS = {
  folder: `<svg class="icon icon-folder" aria-hidden="true"><use href="#folder-icon"/></svg>`,
  file: `<svg class="icon icon-file" aria-hidden="true"><use href="#file-icon"/></svg>`,
};

const LIST_STYLE = `
<style>
  :root {
    --color-page: #f4f6f8;
    --color-surface: #ffffff;
    --color-surface-muted: #f8fafc;
    --color-border: #e2e8f0;
    --color-text: #1e293b;
    --color-text-muted: #64748b;
    --color-accent: #2563eb;
    --color-hover: #eff6ff;
    --color-folder: #3b82f6;
    --color-file: #94a3b8;
    --color-shadow: rgba(15, 23, 42, 0.08);
    --radius: 0.75rem;
    --column-size: 7.5rem;
    --column-date: 11.25rem;
  }

  * { box-sizing: border-box; }
  body {
    min-height: 100vh;
    margin: 0;
    padding: 2.5rem 1.5rem;
    color: var(--color-text);
    background: var(--color-page);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }
  .container {
    width: 100%;
    max-width: 62.5rem;
    margin: 0 auto;
    overflow: hidden;
    background: var(--color-surface);
    border: 0.0625rem solid var(--color-border);
    border-radius: var(--radius);
    box-shadow: 0 0.25rem 1.25rem var(--color-shadow);
  }
  .header,
  .item-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) var(--column-size) var(--column-date);
    column-gap: 1.25rem;
    align-items: center;
  }
  .header {
    padding: 0.875rem 1.25rem;
    color: var(--color-text-muted);
    background: var(--color-surface-muted);
    border-bottom: 0.0625rem solid var(--color-border);
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .item-list { margin: 0; padding: 0; }
  .item-row {
    min-height: 3.25rem;
    padding: 0.625rem 1.25rem;
    color: inherit;
    border-bottom: 0.0625rem solid var(--color-border);
    text-decoration: none;
    transition: background-color 0.15s ease;
  }
  .item-row:hover { background: var(--color-hover); }
  .item-row:focus-visible { outline: 0.125rem solid var(--color-accent); outline-offset: -0.125rem; }
  .item-row:last-child { border-bottom: none; }
  .name {
    display: flex;
    min-width: 0;
    align-items: center;
    overflow: hidden;
    font-size: 0.9375rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name strong { color: var(--color-accent); font-weight: 600; }
  .size,
  .date {
    color: var(--color-text-muted);
    font-size: 0.8125rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .icon { width: 1.125rem; height: 1.125rem; margin-right: 0.625rem; flex: 0 0 auto; fill: currentColor; }
  .icon-symbols { position: absolute; width: 0; height: 0; overflow: hidden; }
  .icon-folder { color: var(--color-folder); }
  .icon-file {
    color: var(--color-file);
    fill: none;
    stroke: currentColor;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-width: 1.75;
  }

  @media (max-width: 40rem) {
    body { padding: 1rem; }
    .header,
    .item-row { grid-template-columns: minmax(0, 1fr) var(--column-size); }
    .date { display: none; }
  }

  @media (max-width: 28rem) {
    .header,
    .item-row { grid-template-columns: minmax(0, 1fr); }
    .size { display: none; }
  }
</style>
`;

const dirHtmlRender = ({ href, name, stats }: ListDir) => {
  return `
    <a href="${href}" class="item-row">
      <span class="name">${ICONS.folder} <strong>${name}/</strong></span>
      <span class="size">-</span>
      <span class="date">${dayJsformat(stats.mtimeMs, 'YYYY-MM-DD HH:mm:ss')}</span>
    </a>`;
};

const fileHtmlRender = ({ href, name, stats }: ListFile) => {
  return `
    <a href="${href}" target="_blank" class="item-row">
      <span class="name">${ICONS.file} ${name}</span>
      <span class="size">${byteConversion(stats.size)}</span>
      <span class="date">${dayJsformat(stats.mtimeMs, 'YYYY-MM-DD HH:mm:ss')}</span>
    </a>`;
};

export const fastifyStaticDefaultRender: ListRender = (dirs, files) => {
  return `
  <!DOCTYPE html>
  <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>File Index</title>
      ${LIST_STYLE}
    </head>
    <body>
      ${ICON_SYMBOLS}
      <div class="container">
        <div class="header">
          <span>Name</span>
          <span class="size">Size</span>
          <span class="date">Last Modified</span>
        </div>
        <div class="item-list">
          ${dirs.map(dirHtmlRender).join('')}
          ${files.map(fileHtmlRender).join('')}
        </div>
      </div>
    </body>
  </html>`.trim();
};
