// Run by server-tarball-check.sh with the tarball's own Node: loads the three heaviest optional-looking
// packages the way the server does, from its dist/, so the tarball run proves they are reached and work.
// pdfjs-dist reads a PDF's pages and text (store/library-file-details.ts, documents/text-extract.ts),
// and on import requires @napi-rs/canvas for DOMMatrix, which Node does not have. vis-network is the
// bundle the document preview server hands a graph.html (documents/preview.ts).
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(join(resolve(process.argv[2]), "dist", "realm.js"));

const vis = require.resolve("vis-network/standalone/umd/vis-network.min.js");
console.log(`vis-network: ${vis}`);

const hadDOMMatrix = typeof globalThis.DOMMatrix === "function";
const pdfjs = await import(pathToFileURL(require.resolve("pdfjs-dist/legacy/build/pdf.mjs")).href);
console.log(`pdfjs-dist ${pdfjs.version}; DOMMatrix before import: ${hadDOMMatrix}, after: ${typeof globalThis.DOMMatrix === "function"}`);
console.log(`@napi-rs/canvas: ${createRequire(require.resolve("pdfjs-dist/legacy/build/pdf.mjs")).resolve("@napi-rs/canvas")}`);

// One page that says "realm on linux", with a correct xref so pdf.js reads it without repair.
const objects = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
  "<< /Length 44 >>\nstream\nBT /F1 12 Tf 20 50 Td (realm on linux) Tj ET\nendstream",
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
];
let pdf = "%PDF-1.4\n";
const offsets = objects.map((body, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
const xref = pdf.length;
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

const doc = await pdfjs.getDocument({ data: new Uint8Array(Buffer.from(pdf, "latin1")), useSystemFonts: true, disableFontFace: true, verbosity: 0 }).promise;
const text = (await (await doc.getPage(1)).getTextContent()).items.map((item) => item.str).join("");
console.log(`PDF: ${doc.numPages} page, text "${text}"`);
await doc.loadingTask.destroy();
if (doc.numPages !== 1 || text !== "realm on linux") process.exit(1);
