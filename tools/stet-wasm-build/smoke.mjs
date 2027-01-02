import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const artifactRoot = process.argv[2];
if (!artifactRoot) throw new Error("Usage: node smoke.mjs <artifact-directory>");
const runtime = await import(pathToFileURL(join(artifactRoot, "stet_wasm.js")));
await runtime.default({ module_or_path: await readFile(join(artifactRoot, "stet_wasm_bg.wasm")) });
const interpreter = runtime.create_interpreter();
const source = new TextEncoder().encode(`%!PS-Adobe-3.0 EPSF-3.0
%%BoundingBox: 0 0 120 80
newpath 10 10 moveto 110 10 lineto 110 70 lineto 10 70 lineto closepath
1 0 0 setrgbcolor fill
showpage
%%EOF
`);
const count = runtime.render(interpreter, source, 150, "smoke.eps");
if (count !== 1) throw new Error(`Expected one EPS page, received ${count}`);
const dimensions = runtime.page_dimensions(interpreter, 0);
const page = runtime.render_viewport(interpreter, 0, 0, 0, dimensions[0], dimensions[1], 240, 160);
if (page.width !== 240 || page.height !== 160 || page.rgba.length !== 240 * 160 * 4) {
  throw new Error("Unexpected EPS smoke render dimensions");
}
let painted = 0;
for (let index = 0; index < page.rgba.length; index += 4) {
  if (page.rgba[index] > 200 && page.rgba[index + 1] < 80 && page.rgba[index + 2] < 80) painted += 1;
}
if (painted === 0) throw new Error("Expected the EPS smoke page to paint red pixels");
page.free();

// Illustrator EPS files skip their XMP packet with a SubFileDecode filter. The
// end marker must be found when it straddles two 4096-byte source refills;
// otherwise the rest of the program is swallowed and the page comes out blank.
const marker = "%  &&end XMP packet marker&&";
const xmpSource = new TextEncoder().encode(`%!PS-Adobe-3.0 EPSF-3.0
%%BoundingBox: 0 0 120 80
currentfile 0 (${marker}) /SubFileDecode filter flushfile
${"x".repeat(4096 - 5)}${marker}
0.9 0.1 0.1 setrgbcolor 10 10 100 60 rectfill
showpage
%%EOF
`);
const xmpCount = runtime.render(interpreter, xmpSource, 72, "xmp-marker.eps");
if (xmpCount !== 1) throw new Error(`Expected one EPS page after the XMP packet, received ${xmpCount}`);
const xmpDimensions = runtime.page_dimensions(interpreter, 0);
const xmpPage = runtime.render_viewport(interpreter, 0, 0, 0, xmpDimensions[0], xmpDimensions[1], 120, 80);
let xmpPainted = 0;
for (let index = 0; index < xmpPage.rgba.length; index += 4) {
  if (xmpPage.rgba[index] < 250 || xmpPage.rgba[index + 1] < 250 || xmpPage.rgba[index + 2] < 250) xmpPainted += 1;
}
if (xmpPainted === 0) throw new Error("Expected the EPS page after the XMP packet to paint pixels");
xmpPage.free();
interpreter.free();
