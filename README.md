# SiYuan Pet (siyuan-pet)

A whale-maid desktop pet floating above the SiYuan window.

## Features

- Transparent pet overlay that can be dragged anywhere; the position is remembered
- Click to interact: a little jump, floating hearts and random lines; poke her 4 times quickly and she turns her back shyly
- Wanders around on her own when idle (side sprite, waddle animation, auto flip), and takes a nap after a while without interaction (original front sprite + snot bubble + Zzz + gentle snore)
- Extra actions: say hello, spin around, dance, stretch; she also picks random antics on her own when idle (can be turned off)
- Right-click menu: "Do something..." submenu, nap / wake, hide, auto-walk, random antics, chatter bubbles, smaller / bigger, reset to bottom-right, pet settings
- Top bar whale icon toggles visibility
- Commands: show / hide pet, sleep / wake, open pet settings
- Settings panel: visibility, size preset, auto walk, random antics, auto nap, chatter bubbles, reset position
- All state is stored in browser `localStorage` (`siyuan-pet:config:v1`), not in the plugin data folder, so it never triggers plugin reloads

## Assets

The front / side / back sprites in `public/assets/` are cut out from the character sheet with the white background removed; `icon.png` and `preview.png` come from the face close-up in the same sheet. Every expression animation uses the original artwork; no redrawn faces.

## Development

```bash
npm install
npm run check   # tsc --noEmit
npm run build   # outputs to dist/
```

Copy `dist/` into `<workspace>/data/plugins/siyuan-pet/` and reload the UI or re-enable the plugin.

## Limitations

- Desktop and desktop-browser only (no mobile frontends)
- Disabled in publish mode
- Uninstalling the plugin clears the pet config in `localStorage`
