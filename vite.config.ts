/*
 * This file is part of queep-3-arena and is licensed GPLv2 (see LICENSE).
 */

import { defineConfig, type Plugin } from 'vite';
import { createRequire } from 'node:module';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * meep spawns two workers by building a blob that `importScripts()` a *bare,
 * root-relative* filename:
 *
 *   ThreadedImageDecoder  -> '/bundle-worker-image-decoder.js'
 *   makeTerrainWorkerProxy -> '/bundle-worker-terrain.js'
 *
 * Those files ship in `@woosh/meep-engine/build/`, which is not the web root, so
 * out of the box both fail with `NetworkError: Failed to execute 'importScripts'`.
 * The image decoder degrades to a main-thread codec; the terrain worker does not
 * degrade and rejects.
 *
 * Serving them from node_modules rather than copying them into `public/` is
 * deliberate: `public/` is inside the repository, and meep must never end up in a
 * committed artefact (brief section 3, D-002). See GAP-004.
 */
function meepWorkerBundles(): Plugin {
    const require = createRequire(import.meta.url);

    // Resolving through `.../package.json` -- the usual way to find a package root
    // -- does not work here: meep's `exports` map has no `./package.json` entry, so
    // Node answers ERR_PACKAGE_PATH_NOT_EXPORTED. Resolve one of the bundles
    // instead and take its directory.
    const buildDir = dirname(
        require.resolve('@woosh/meep-engine/build/bundle-worker-terrain.js')
    );

    const SERVED = new Set([
        '/bundle-worker-image-decoder.js',
        '/bundle-worker-terrain.js',
    ]);

    return {
        name: 'queep:meep-worker-bundles',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const url = (req.url ?? '').split('?')[0];

                if (!SERVED.has(url)) {
                    next();
                    return;
                }

                res.setHeader('Content-Type', 'text/javascript');
                // The worker is a blob: URL, a different origin from the page, and
                // the dev server sets COEP: require-corp. Without CORP the browser
                // blocks the script before it ever runs.
                res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
                createReadStream(resolve(buildDir, `.${url}`)).pipe(res);
            });
        },
    };
}

/**
 * Dev-only: `POST /__shot/<name>` with a PNG data URL body writes
 * `assets/shots/<name>.png`.
 *
 * The renderer's output is the only way to tell a correct conversion from a
 * plausible-looking wrong one, and reading pixels back through a headless
 * automation channel a few bytes at a time is not a way to look at a level. This
 * is the smallest thing that gets a frame onto disk. It exists only in the dev
 * server; there is no production build.
 */
function screenshotSink(): Plugin {
    return {
        name: 'queep:screenshot-sink',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const url = (req.url ?? '').split('?')[0] ?? '';

                if (req.method !== 'POST' || !url.startsWith('/__shot/')) {
                    next();
                    return;
                }

                const name = url.slice('/__shot/'.length).replace(/[^a-z0-9_.-]/gi, '_');
                const chunks: Buffer[] = [];

                req.on('data', (c: Buffer) => chunks.push(c));
                req.on('end', () => {
                    const body = Buffer.concat(chunks).toString('utf8');
                    const comma = body.indexOf(',');
                    const dir = resolve(import.meta.dirname, 'assets', 'shots');

                    mkdirSync(dir, { recursive: true });
                    writeFileSync(
                        resolve(dir, `${name}.png`),
                        Buffer.from(body.slice(comma + 1), 'base64')
                    );

                    res.statusCode = 200;
                    res.end(`assets/shots/${name}.png`);
                });
            });
        },
    };
}

/**
 * Dev-only: `POST /__bake/<map>/<file>` writes `assets/built/<map>/<file>` from
 * the raw request body.
 *
 * Pre-baking a map's GI model caches (`model-caches.mcbn`) runs on the WebGPU
 * device in the browser against the loaded scene and posts the serialized
 * `ModelCacheBundle` back to the built map directory.
 *
 * Writes only into an existing `assets/built/<map>/` directory under a
 * sanitised filename. Dev server only; there is no production build.
 */
function bakeSink(): Plugin {
    return {
        name: 'queep:bake-sink',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const url = (req.url ?? '').split('?')[0] ?? '';

                if (req.method !== 'POST' || !url.startsWith('/__bake/')) {
                    next();
                    return;
                }

                const parts = url
                    .slice('/__bake/'.length)
                    .split('/')
                    .map((p) => p.replace(/[^a-z0-9_.-]/gi, '_'));

                const invalidSegment = (s: string) => s === '' || s === '.' || s === '..';

                if (parts.length !== 2 || invalidSegment(parts[0]!) || invalidSegment(parts[1]!)) {
                    res.statusCode = 400;
                    res.end('expected /__bake/<map>/<file>');
                    return;
                }

                const builtRoot = resolve(import.meta.dirname, 'assets', 'built');
                const dir = resolve(builtRoot, parts[0]!);

                if (dirname(dir) !== builtRoot || !existsSync(dir)) {
                    res.statusCode = 404;
                    res.end(`no such built map: ${parts[0]}`);
                    return;
                }

                const chunks: Buffer[] = [];

                req.on('data', (c: Buffer) => chunks.push(c));
                req.on('end', () => {
                    const body = Buffer.concat(chunks);
                    const out = resolve(dir, parts[1]!);
                    if (dirname(out) !== dir) {
                        res.statusCode = 400;
                        res.end('invalid bake filename');
                        return;
                    }

                    writeFileSync(out, body);

                    res.statusCode = 200;
                    res.end(`assets/built/${parts[0]}/${parts[1]} (${body.byteLength} bytes)`);
                });
            });
        },
    };
}

/**
 * meep is proprietary and must never end up inside a committed or shipped
 * artefact (brief section 3). Marking it external is the mechanical enforcement
 * of that: even if someone later adds a build step, rollup cannot inline the
 * engine into the output. Anyone running this supplies their own licensed copy.
 *
 * The trailing-slash form covers the deep `@woosh/meep-engine/src/...` imports
 * that every call site uses -- the package has no root entry point.
 */
const MEEP_EXTERNAL = [/^@woosh\/meep-engine(\/.*)?$/];

/**
 * Which meep a GPU capture was recorded against.
 *
 * `GPUProfileMeta.engine_version` exists because a timing is meaningless without
 * the build that produced it, and the engine populates none of its own metadata
 * -- there is no version constant to import, and meep's `exports` map has no
 * `./package.json` entry, so nothing in the browser can read one at runtime
 * either. Resolving it here, once, is what keeps the string in a capture from
 * drifting away from the package that actually produced it.
 *
 * The same two-step as `meepWorkerBundles`: resolve a path the `exports` map
 * does publish, then walk up out of `build/` to the package root.
 */
function meepVersion(): string {
    const require = createRequire(import.meta.url);

    const root = dirname(
        dirname(require.resolve('@woosh/meep-engine/build/bundle-worker-terrain.js'))
    );

    try {
        const manifest: unknown = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
        const version = (manifest as { version?: unknown }).version;

        return typeof version === 'string' ? version : '';
    } catch {
        /*
         An empty string is what `GPUProfileMeta` already defaults the field to,
         and a capture that cannot name its engine is worth more than a dev
         server that will not start. Nothing else reads this.
        */
        return '';
    }
}

export default defineConfig({
    plugins: [
        meepWorkerBundles(),
        screenshotSink(),
        bakeSink(),
    ],

    define: {
        // Read by `main.ts` and written into every GPU capture. See `meepVersion`.
        __MEEP_VERSION__: JSON.stringify(meepVersion()),
    },

    resolve: {
        alias: {
            '@': resolve(import.meta.dirname, 'src'),
        },
    },

    server: {
        // `.claude/launch.json` declares this port, and the Browser pane opens a
        // tab at it before the server has said anything; on Vite's default 5173
        // the tab lands on nothing, or on another project entirely. Declared here
        // so the two agree.
        //
        // Deliberately not `strictPort`: several sessions run against this
        // worktree at once, and the second one to start should step to 5200 rather
        // than refuse to boot. When it does, the pane's tab is wrong again and
        // `preview_logs` has the real port -- that is the cost of sharing a
        // worktree, and not something a fixed port can fix.
        port: 5199,

        // WebGPU and the SharedArrayBuffer paths meep's workers use both want a
        // cross-origin-isolated context.
        headers: {
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
        },
        fs: {
            // `assets/built/` is produced by the pipeline and lives outside `public/`
            // because it is large and regenerated. Not gitignored, which this
            // comment used to claim: only `assets/ml/` and `assets/download/`
            // are. The same wrong premise is what left the sound bank as 7.6 MB
            // of PCM until D-175.
            allow: ['..'],
        },
    },

    optimizeDeps: {
        // Pre-bundling ~6000 fine-grained modules costs more than it saves, and it
        // fights the externalisation above.
        exclude: ['@woosh/meep-engine'],

        // ...but excluding meep also stops Vite's dependency scanner from walking
        // into it, so it never discovers meep's own CommonJS dependencies. Both of
        // these are UMD bundles that need pre-bundling for named/default interop:
        // without this, `import Stats from "stats.js"` at the top of
        // `EngineHarness.js` throws
        //   "does not provide an export named 'default'"
        // and the whole engine fails to evaluate. See GAP-003.
        include: ['stats.js', 'dat.gui', 'pako', 'opentype.js'],
    },

    build: {
        rollupOptions: {
            external: MEEP_EXTERNAL,
        },
    },
});
