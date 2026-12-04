import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createArenaApp } from '../server/app.js';
import { openDatabase } from '../server/db.js';
import { ArenaService } from '../server/service.js';

function startServer(opts) {
  const { app, db, service, shutdownResources } = createArenaApp(opts);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        db,
        service,
        close: () =>
          new Promise((res) => {
            server.close(async () => {
              await shutdownResources();
              res();
            });
          })
      });
    });
  });
}

function rawGet(baseUrl, pathname, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(pathname, baseUrl);
    const req = http.request(
      url,
      {
        method: 'GET',
        headers
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks)
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('HTTP compression middleware compresses API JSON and static bundle assets while keeping SSE uncompressed', async () => {
  const distDir = path.resolve(process.cwd(), 'dist');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp4-arena-perf-'));
  const srv = await startServer({
    dbPath: path.join(tmpDir, 'perf.db'),
    uploadsDir: path.join(tmpDir, 'uploads'),
    distDir
  });

  try {
    const gzipState = await rawGet(srv.baseUrl, '/api/state', { 'Accept-Encoding': 'gzip' });
    assert.equal(gzipState.status, 200);
    assert.equal(gzipState.headers['content-encoding'], 'gzip');
    assert.ok(String(gzipState.headers.vary || '').toLowerCase().includes('accept-encoding'));
    const decompressedGzip = JSON.parse(zlib.gunzipSync(gzipState.body).toString('utf8'));
    assert.ok(Array.isArray(decompressedGzip.tournaments));

    const brState = await rawGet(srv.baseUrl, '/api/state', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(brState.status, 200);
    assert.equal(brState.headers['content-encoding'], 'br');
    const decompressedBr = JSON.parse(zlib.brotliDecompressSync(brState.body).toString('utf8'));
    assert.ok(Array.isArray(decompressedBr.gameCatalog));
    assert.ok(brState.body.length < Buffer.byteLength(JSON.stringify(decompressedBr)) * 0.6);

    // Verify full HTML and every streamed multi-chunk JS/CSS bundle asset matches disk bytes cleanly
    const htmlRes = await rawGet(srv.baseUrl, '/', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(htmlRes.status, 200);
    const htmlText =
      htmlRes.headers['content-encoding'] === 'br'
        ? zlib.brotliDecompressSync(htmlRes.body).toString('utf8')
        : htmlRes.headers['content-encoding'] === 'gzip'
          ? zlib.gunzipSync(htmlRes.body).toString('utf8')
          : htmlRes.body.toString('utf8');
    assert.ok(htmlText.includes('id="root"'));

    const assetPaths = [...htmlText.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
    assert.ok(assetPaths.length >= 2, 'Expected built HTML to reference /assets/ bundles');
    for (const assetPath of assetPaths) {
      for (const encHeader of ['br, gzip', 'gzip']) {
        const assetRes = await rawGet(srv.baseUrl, assetPath, { 'Accept-Encoding': encHeader });
        assert.equal(assetRes.status, 200, `Expected 200 for ${assetPath} with ${encHeader}`);
        const rawEnc = assetRes.headers['content-encoding'];
        const decoded =
          rawEnc === 'br'
            ? zlib.brotliDecompressSync(assetRes.body)
            : rawEnc === 'gzip'
              ? zlib.gunzipSync(assetRes.body)
              : assetRes.body;
        const expectedDisk = fs.readFileSync(path.join(distDir, assetPath));
        assert.equal(
          decoded.equals(expectedDisk),
          true,
          `Streamed bundle ${assetPath} (${encHeader}) must decompress to exact disk bytes`
        );
      }
    }

    const logoRes = await rawGet(srv.baseUrl, '/images/community-logo.jpg', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(logoRes.status, 200);
    assert.equal(logoRes.headers['content-encoding'], undefined);
    assert.ok(String(logoRes.headers['cache-control'] || '').includes('max-age='));
    assert.ok(logoRes.body.length <= 35 * 1024, `community-logo.jpg should stay lightweight (got ${logoRes.body.length} bytes)`);

    const bannerRes = await rawGet(srv.baseUrl, '/images/default-banner.jpg', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(bannerRes.status, 200);
    assert.ok(bannerRes.body.length <= 160 * 1024, `default-banner.jpg should stay lightweight (got ${bannerRes.body.length} bytes)`);

    // Verify SSE endpoint streams uncompressed
    await new Promise((resolve, reject) => {
      const req = http.request(
        new URL('/api/events', srv.baseUrl),
        { method: 'GET', headers: { 'Accept-Encoding': 'br, gzip' } },
        (res) => {
          try {
            assert.equal(res.statusCode, 200);
            assert.equal(res.headers['content-encoding'], undefined);
            assert.ok(String(res.headers['content-type'] || '').includes('text/event-stream'));
            req.destroy();
            resolve();
          } catch (err) {
            req.destroy();
            reject(err);
          }
        }
      );
      req.on('error', (err) => {
        if (err.code === 'ECONNRESET') resolve();
        else reject(err);
      });
      req.end();
    });
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ArenaService global read cache stays coherent across all mutations', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp4-arena-cache-'));
  const db = openDatabase(path.join(tmpDir, 'cache.db'));
  try {
    const service = new ArenaService(db);
    const setup = service.setupHeadAdmin({
      username: 'head',
      displayName: 'Head',
      pin: '123456',
      keepSignedIn: true
    });
    assert.equal(setup.ok, true);

    const s1 = service.getPublicState(null, setup.token);
    const initialCount = s1.tournaments.length;

    const created = service.createTournament(setup.token, {
      name: 'Fast Cache Cup',
      gameTitle: 'FC 26',
      maxParticipants: 8
    });
    assert.equal(created.ok, true);

    const s2 = service.getPublicState(created.tournament.id, setup.token);
    assert.equal(s2.tournaments.length, initialCount + 1);
    assert.equal(s2.tournament?.name, 'Fast Cache Cup');

    const added = service.adminAddPlayer(setup.token, created.tournament.id, {
      name: 'Fast Player',
      elysiumNetId: 'Fast_EN',
      xeMoNetId: 'Fast_XM',
      level: 'PRO',
      status: 'APPROVED'
    });
    assert.equal(added.ok, true);

    const s3 = service.getPublicState(created.tournament.id, setup.token);
    assert.equal(s3.approvedPlayers.length, 1);
    assert.ok(s3.registeredPlayersDirectory.some((p) => p.name === 'Fast Player'));

    const del = service.deleteTournament(setup.token, created.tournament.id);
    assert.equal(del.ok, true);

    const s4 = service.getPublicState(null, setup.token);
    assert.equal(s4.tournaments.length, initialCount);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Frontend performance optimizations: non-blocking fonts, chunk prefetching, transitions, and lightweight SW precache', () => {
  const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('media="print"'), 'Google Fonts stylesheet should load asynchronously without blocking render');
  assert.ok(indexHtml.includes('<noscript>'), 'Google Fonts should keep noscript fallback');
  assert.ok(indexHtml.includes('rel="preload" as="image" href="/images/community-logo.jpg"'));

  const appTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(appTsx.includes('useTransition'), 'App.tsx should use useTransition for non-blocking tab/tournament switches');
  assert.ok(appTsx.includes('prefetchTabChunk'), 'App.tsx should prefetch tab chunks');
  assert.ok(appTsx.includes('tournamentStateCacheRef'), 'App.tsx should cache visited tournament states');

  const themeCss = fs.readFileSync(path.resolve(process.cwd(), 'src/styles/theme.css'), 'utf8');
  assert.ok(themeCss.includes('touch-action: manipulation'), 'theme.css should eliminate touch tap delay');
  assert.ok(themeCss.includes('translate3d('), 'rtlTabEnter should use GPU-composited translate3d');

  const swJs = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
  assert.ok(swJs.includes('cp4-arena-shell-v5'), 'Service worker cache name should be bumped to drop old caches');
});
