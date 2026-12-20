# Browser demo behavior suite

Drives the real Pintella™ demo extension through a local meetings service and checks each page
itself (not just what the tool says), on pages built like the apps people demo: a lesson page with
a sticky header and fixed sidebar, a streaming-style carousel, an admin portal shell (inner
scroller, side panel, cookie bar, hover menu, list box, confirm box, dialog, slow server, infinite
list), a cross-origin embedded frame, and the STEAM On Demand and member-portal patterns.

Run (from this folder, with Chromium + Playwright and ffmpeg installed):

    ./prepare.sh
    node static.cjs 8790 .. /demo-extension-e2e/jwks.json /demo-extension-e2e/site/suite/inner.html &                         # serves jwks.json and the frame page
    node static.cjs 8791 site &                       # the demo sites (answers Range, so videos seek)
    node slow.cjs &                                   # a slow server for "waits for the answer"
    (cd ../meetings && npx wrangler dev -c ../demo-extension-e2e/wrangler.dev.jsonc --port 8787 &)
    DSF=2 xvfb-run -a -s "-screen 0 2880x1800x24" node suite.cjs   # Retina-size screen
    DSF=1 xvfb-run -a -s "-screen 0 1920x1080x24" node suite.cjs   # 1080p screen

Port 8790 must serve this folder's parent so `/demo-extension-e2e/jwks.json` and `/demo-extension-e2e/site/suite/inner.html`
resolve; adjust LOGIN_JWKS_URL in wrangler.dev.jsonc if you serve it elsewhere.
(Set CHROMIUM=/path/to/chromium when the Playwright in node_modules has no browser of its own.)
