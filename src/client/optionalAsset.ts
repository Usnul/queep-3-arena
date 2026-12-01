/*
 * optionalAsset.ts -- fetching a binary asset that is allowed to be absent.
 *
 * Copyright (C) 2026 queep-3-arena contributors
 *
 * This program is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation; either version 2 of the License, or (at your option) any later
 * version. See LICENSE.
 *
 * ---
 *
 * `response.ok` alone is not sufficient on the Vite dev server: unmatched paths
 * fall back to `index.html` (`content-type: text/html`) with HTTP status 200.
 * For optional binary assets (such as pre-baked `model-caches.mcbn`), checking
 * the response content type distinguishes a real binary from the SPA fallback.
 */

/**
 * Fetch a binary asset that may legitimately be missing.
 *
 * Returns null when the file is not there -- by status, or by the dev server
 * having answered with its HTML fallback instead.
 *
 * A zero-length body is also null. Nothing here produces empty files on
 * purpose, so one is a bake that died halfway, and every consumer of these
 * treats "no bytes" as "no asset" anyway.
 */
export async function fetchOptionalBinary(url: string): Promise<ArrayBuffer | null> {
    const response = await fetch(url);

    if (!response.ok) return null;

    /*
     The fallback is HTML and every asset here is not, so the content type is
     the whole test. Checked before the body is read: `text/html` on a path
     under `assets/built/` is the fallback and never a real file.
    */
    const type = response.headers.get('content-type') ?? '';
    if (type.includes('text/html')) return null;

    const data = await response.arrayBuffer();

    return data.byteLength === 0 ? null : data;
}
