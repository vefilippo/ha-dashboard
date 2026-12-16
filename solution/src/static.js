import fs from 'node:fs';
import path from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

export function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(data);
}

export function sendText(res, status, text) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(text);
}

// Serves a file from publicDir only; anything resolving outside it is a 404.
export function serveStatic(res, publicDir, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return sendText(res, 404, 'Not found');
  }
  if (rel.includes('\0')) return sendText(res, 404, 'Not found');
  if (rel === '/') rel = '/index.html';
  else if (rel === '/settings') rel = '/settings.html';
  const root = path.resolve(publicDir);
  const file = path.resolve(root, '.' + rel);
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!file.startsWith(root + path.sep) || !type) return sendText(res, 404, 'Not found');
  fs.readFile(file, (err, data) => {
    if (err) return sendText(res, 404, 'Not found');
    const headers = { 'content-type': type };
    if (type.startsWith('text/html')) headers['cache-control'] = 'no-cache';
    res.writeHead(200, headers);
    res.end(data);
  });
}

// Reads a JSON body, capped at maxBytes. Resolves { tooLarge: true } or { value } / { invalid: true }.
export function readJson(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) { over = true; chunks.length = 0; } else if (!over) chunks.push(c);
    });
    req.on('end', () => {
      if (over) return resolve({ tooLarge: true });
      try { resolve({ value: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); } catch { resolve({ invalid: true }); }
    });
    req.on('error', reject);
  });
}
