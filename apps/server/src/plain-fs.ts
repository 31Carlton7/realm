// The packaged server runs under Electron's binary as Node (ELECTRON_RUN_AS_NODE), and that Node's
// `fs` reads into .asar archives: a stat of any `app.asar` answers as a directory, and opens the
// archive for the rest of the process's life. The server never runs from an archive (it ships beside
// one, in extraResources), so every path it touches is a real file. Left on, a walk that passes a
// mounted Realm dmg holds that copy's app.asar open, and keeps the volume from ejecting.
// main.ts imports this first, ahead of any module that touches the disk as it loads.
(process as NodeJS.Process & { noAsar?: boolean }).noAsar = true;
