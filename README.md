# Umar Mushtaq Mughal, RTL design engineer

**[umarmushtaqmughal.github.io](https://umarmushtaqmughal.github.io/)**

![The first scene: Umar's portrait in front of a silicon wafer](public/og.jpg)

A portfolio that plays like a film. Scrolling moves the camera through ten rooms on one continuous path, and a red bit
travels from project to project: it is fetched by the processors, multiplied in the NPU, looked up in the cache, queued
in the FIFO and encrypted. In the last room every project comes back as a block on a single chip.

- **Built in code.** There are no 3D model files. Every shape is generated at load, and the portrait is a relief made
  from a photo and a depth map.
- **Real models behind the scenes.** The cache towers run the MESI protocol, and the crypto scene runs actual Keccak and
  Ascon rounds. `npm test` checks them, including against published test vectors.
- **Light.** About 310 KB for a first visit. The pipeline fails above 360 KB.
- **Readable everywhere.** Phones get their own camera and layout. There is also a [plain text
  version](https://umarmushtaqmughal.github.io/?text), which visitors without WebGL or with reduced motion get by default.

Controls: scroll, or use Space, Page Up and Page Down to go from card to card. The floorplan in the corner jumps to a room.

## Run it

Needs Node 22 or newer.

```sh
npm install
npm run dev      # development server
npm test         # checks the cache and crypto models
npm run build    # builds the site into dist/
npm run budget   # reports the download size of dist/
npm run smoke    # plays dist/ in Chrome: every room, desktop and phone
```

## Change it

| What | Where |
| --- | --- |
| Text, cards, links | `index.html` |
| Colours of a room | `src/style.css`, the blocks at the top |
| Order, camera and exit of the rooms | `src/stage/rooms/index.js` and one file per room |
| Where a card comes from and goes to | `data-from` and `data-to` in `index.html`: `n ne e se s sw w nw far near` |
| Scroll speed | `PACE` in `src/film.js` |
| Portrait | `tools/portrait.py` cuts out a photo and builds the relief |

## Publish it

Every push to `main` tests, builds and publishes the site to GitHub Pages
([workflow](.github/workflows/deploy.yml)).

Netlify is set up too, but only runs by hand, because each production deploy uses credits of the free plan:

1. Create a site on Netlify and a personal access token.
2. Add them to this repository under Settings > Secrets and variables > Actions, as `NETLIFY_SITE_ID` and
   `NETLIFY_AUTH_TOKEN`.
3. Start **Publish to Netlify** from the Actions tab.

## Credits

[three.js](https://threejs.org) (MIT). Typefaces: Anybody and Atkinson Hyperlegible Next, both under the SIL Open Font
License ([licences](public/licenses)).
