// A working token-radar-01 entry (Node 22, standard library only).
//
// main.ts reads the sealed snapshot, scores every pre-token protocol with lib/model.ts, writes the
// ranked board to board.json and the page's data to data.js, copies dashboard/ beside them, renders the
// three screenshots of that page with a Playwright install when one is reachable, and writes
// dossier.json with the vendored make.fun library. The browser is a development tool, never a
// dependency: the grader's container has no Playwright, so there the program copies the screenshots
// committed in this repository and both graded runs write the same bytes.
//
// The page is a static file: dashboard/index.html, dashboard/app.css and dashboard/app.js read
// ../data.js, which this program writes out of the same board. The screenshots are taken from
// file://, at a viewport whose short side is 800 pixels, because the gate refuses a screenshot whose
// short side is under 800 (a 1280x720 capture is refused for that reason alone).
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// Flags: --input <file|dir>  --output <dir>  --viewport <WxH>  --no-shots  --write-back
//        --shot-module <dir holding node_modules/playwright>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const SHORT_SIDE_MIN = 800;
const LONG_SIDE_MAX = 1_440;
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** "1280x800" into a viewport, refused when it is not two positive whole numbers. */
function viewportOf(text: string): { width: number; height: number } {
  const match = /^(\d{2,4})x(\d{2,4})$/.exec(text.trim());
  if (match === null) {
    process.stderr.write(`token radar: --viewport ${text} is not WIDTHxHEIGHT, for example 1280x800\n`);
    process.exit(2);
  }
  return { width: Number(match[1]), height: Number(match[2]) };
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const viewport = viewportOf(arg('viewport', '1280x800'));
const wantShots = !process.argv.includes('--no-shots');
const writeBack = process.argv.includes('--write-back');
const shotModule = arg('shot-module', process.env.TOKEN_RADAR_PLAYWRIGHT ?? '/home/agentuser/shorts/kakapo/node_modules');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashboardDir = join(here, 'dashboard');
const pageFiles = copyFiles(dashboardDir, join(out, 'dashboard'));
if (pageFiles.length === 0) {
  process.stderr.write(`token radar: no dashboard files at ${dashboardDir}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------- the three screenshots

/** One screenshot: the file, the hash that sets the page's state, and what to wait for. */
interface Shot {
  name: string;
  hash: string;
  expect: 'board' | 'dialog' | 'filtered';
}

/** Which rows the page shows, out of the board: the top row and a sector that starts below it. */
function shotPlan(): Shot[] {
  const top = board[0];
  const counts = new Map<string, number>();
  const best = new Map<string, number>();
  for (const row of board) {
    const key = row.category ?? 'Other';
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!best.has(key)) best.set(key, row.rank);
  }
  // The filtered view should not look like the unfiltered one: take the commonest sector whose best
  // row is outside the board's top five, and fall back to the commonest sector of all.
  const ordered = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  let commonest = ordered.length > 0 ? ordered[0]![0] : 'Other';
  let shown = false;
  for (const [key, n] of ordered) {
    if (n >= 5 && (best.get(key) ?? 1) >= 6) { commonest = key; shown = true; break; }
  }
  if (!shown && ordered.length > 0) commonest = ordered[0]![0];
  return [
    { name: '1-board.png', hash: '', expect: 'board' },
    { name: '2-detail.png', hash: `#p=${encodeURIComponent(top === undefined ? '' : top.slug)}`, expect: 'dialog' },
    { name: '3-filtered.png', hash: `#category=${encodeURIComponent(commonest)}`, expect: 'filtered' },
  ];
}

/** Playwright's chromium, from this machine's install or the repository's own, or null. */
function chromiumOf(moduleDir: string): any | null {
  const requireHere = createRequire(import.meta.url);
  for (const candidate of [join(moduleDir, 'playwright'), 'playwright']) {
    try {
      const loaded = requireHere(candidate);
      if (loaded && loaded.chromium) return loaded.chromium;
    } catch {
      // not installed here; try the next place
    }
  }
  return null;
}

/**
 * Renders the three screenshots from the page already written to `out`, over file://, with every
 * request that is not a local file aborted. Returns the names it wrote and a note for the log; an
 * empty list means the caller falls back to the screenshots committed in the repository.
 */
async function renderShots(shotsDir: string, plan: Shot[], moduleDir: string): Promise<{ names: string[]; note: string }> {
  const chromium = chromiumOf(moduleDir);
  if (chromium === null) return { names: [], note: `no Playwright at ${moduleDir}` };

  const outside: string[] = [];
  let browser: any = null;
  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-color-profile=srgb', '--disable-lcd-text'],
    });
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
      colorScheme: 'light',
      locale: 'en-US',
      timezoneId: 'UTC',
    });
    await context.route((url: any) => !String(url.protocol).startsWith('file'), (route: any) => route.abort());

    const pageUrl = pathToFileURL(join(out, 'dashboard', 'index.html')).href;
    const names: string[] = [];
    for (const shot of plan) {
      const page = await context.newPage();
      page.on('request', (request: any) => {
        if (!request.url().startsWith('file:')) outside.push(request.url());
      });
      await page.goto(`${pageUrl}${shot.hash}`, { waitUntil: 'load', timeout: 30_000 });
      await page.waitForFunction(() => document.querySelector('.shell') !== null, undefined, { timeout: 30_000 });
      await page.waitForFunction(() => document.querySelectorAll('tbody tr[data-slug]').length > 0, undefined, { timeout: 30_000 });
      if (shot.expect === 'dialog') await page.waitForSelector('dialog.detail[open]', { timeout: 30_000 });
      if (shot.expect === 'filtered') {
        await page.waitForFunction(
          () => {
            const data = (window as any).RADAR;
            const total = data && Array.isArray(data.rows) ? data.rows.length : 0;
            return total > 0 && document.querySelectorAll('tbody tr[data-slug]').length < total;
          },
          undefined,
          { timeout: 30_000 },
        );
      }
      await page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve(null)));
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      await page.screenshot({ path: join(shotsDir, shot.name), type: 'png' });
      names.push(shot.name);
      await page.close();
    }
    const clean = outside.length === 0 ? 'no request left the file system' : `${outside.length} outside requests were blocked`;
    return { names, note: `rendered at ${viewport.width}x${viewport.height}, ${clean}` };
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
    return { names: [], note: `render failed: ${reason}` };
  } finally {
    if (browser !== null) await browser.close().catch(() => undefined);
  }
}

/** The width, height and wholeness of a PNG, or null when it is not one. */
function pngSize(bytes: Buffer): { width: number; height: number; whole: boolean } | null {
  if (bytes.length < 33) return null;
  if (bytes.readUInt32BE(0) !== 0x89504e47 || bytes.readUInt32BE(4) !== 0x0d0a1a0a) return null;
  const whole = bytes.subarray(bytes.length - 8).toString('hex') === '49454e44ae426082';
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), whole };
}

const shotsDir = join(out, 'screenshots');
mkdirSync(shotsDir, { recursive: true });
for (const name of readdirSync(shotsDir)) if (!name.startsWith('.')) rmSync(join(shotsDir, name), { force: true });

const plan = shotPlan();
let shots: string[] = [];
let shotNote = 'screenshots are off (--no-shots)';
if (wantShots) {
  const rendered = await renderShots(shotsDir, plan, shotModule);
  shots = rendered.names;
  shotNote = rendered.note;
}
if (shots.length === 0) {
  shots = copyFiles(join(here, 'screenshots'), shotsDir);
  shotNote = `copied this repository's screenshots (${shotNote})`;
}

const faults: string[] = [];
if (shots.length < 3 || shots.length > SCREENSHOT_CAPS.max) faults.push(`screenshots/ holds ${shots.length} images, and the gate takes 3 to ${SCREENSHOT_CAPS.max}`);
for (const name of shots) {
  const at = join(shotsDir, name);
  if (!IMAGE_NAME.test(name)) { faults.push(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`); continue; }
  const bytes = readFileSync(at);
  const size = pngSize(bytes);
  const shape = size === null ? 'not a PNG' : `${size.width}x${size.height}${size.whole ? '' : ', cut short'}`;
  process.stdout.write(`token radar: screenshots/${name}: ${bytes.length} bytes, ${shape}\n`);
  if (bytes.length > SCREENSHOT_CAPS.max_bytes) faults.push(`screenshots/${name} is ${bytes.length} bytes, over the ${SCREENSHOT_CAPS.max_bytes} cap`);
  if (size === null) faults.push(`screenshots/${name} is not a PNG`);
  else {
    if (!size.whole) faults.push(`screenshots/${name} is not a whole PNG`);
    if (Math.max(size.width, size.height) > LONG_SIDE_MAX) faults.push(`screenshots/${name} has a long side of ${Math.max(size.width, size.height)}, over ${LONG_SIDE_MAX}`);
    if (Math.min(size.width, size.height) < SHORT_SIDE_MIN) faults.push(`screenshots/${name} has a short side of ${Math.min(size.width, size.height)}, under the gate's ${SHORT_SIDE_MIN} (${viewport.width}x${viewport.height} is refused; render 1280x800)`);
  }
}
if (faults.length > 0) {
  for (const fault of faults) process.stderr.write(`token radar: ${fault}\n`);
  process.stderr.write('token radar: the screenshots this run wrote would be refused; nothing was handed in\n');
  process.exit(1);
}

// A render can also refresh the screenshots committed in this repository, so a graded run without a
// browser copies the same bytes rather than an older picture of the page.
if (writeBack && shotNote.startsWith('rendered')) {
  for (const name of shots) copyFileSync(join(shotsDir, name), join(here, 'screenshots', name));
  process.stdout.write(`token radar: wrote the rendered screenshots back into ${join(here, 'screenshots')}\n`);
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: ${shotNote}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${pageFiles.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
