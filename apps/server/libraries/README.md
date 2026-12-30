# Libraries Realm ships

Each folder here is one component library a board's screens can use by id, the last place Realm looks
after the board's own `libraries/` and the person's imports in Realm's home (`apps/server/src/canvas/library.ts`).
The folder reaches the built app with the rest of the server package.

```
<id>/library.json    id (the folder's name), name, source, license, styles, components
<id>/styles.css      optional, named by library.json's `styles`
<id>/tokens.json     optional, the library's own token values
<id>/c/<file>.html   one body of HTML and CSS per variant
<id>/assets/         pictures and fonts the bodies name by path
```

`LibraryFileSchema` in `packages/contracts/src/canvas.ts` has the full format. Only libraries under open
licenses go here.
