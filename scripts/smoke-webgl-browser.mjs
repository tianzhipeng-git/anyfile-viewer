import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";

const USAGE = `Usage:
  node scripts/smoke-webgl-browser.mjs [options]

Options:
  --url <url>     Target URL to open (default: http://127.0.0.1:3000)
  --file <path>   Optional local file to upload via input[type="file"]
  --canvas        Require a visible <canvas> with non-background pixel ratio > 0
                  (also checked automatically whenever a <canvas> is present)
  --wait <ms>     Post-load settle delay in ms (default: 1500)
  -h, --help      Show this help message
`;

function parseArgs(argv) {
  const opts = {
    url: "http://127.0.0.1:3000",
    file: null,
    requireCanvas: false,
    waitMs: 1500,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--canvas") {
      opts.requireCanvas = true;
    } else if (arg === "--url" && i + 1 < argv.length) {
      opts.url = argv[++i];
    } else if (arg === "--file" && i + 1 < argv.length) {
      opts.file = argv[++i];
    } else if (arg === "--wait" && i + 1 < argv.length) {
      opts.waitMs = Number(argv[++i]);
      if (!Number.isFinite(opts.waitMs) || opts.waitMs < 0) {
        throw new Error(`Invalid --wait value: ${argv[i]}`);
      }
    } else {
      throw new Error(`Unknown or incomplete option: ${arg}`);
    }
  }
  return opts;
}

async function measureNonBackgroundRatio(page, pngBase64) {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    if (!ctx || img.width === 0 || img.height === 0) {
      return { width: img.width, height: img.height, ratio: 0 };
    }
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, img.width, img.height);
    const bgR = data[0];
    const bgG = data[1];
    const bgB = data[2];
    const bgA = data[3];
    const total = img.width * img.height;
    let nonBg = 0;
    for (let i = 0; i < data.length; i += 4) {
      const diff =
        Math.abs(data[i] - bgR) +
        Math.abs(data[i + 1] - bgG) +
        Math.abs(data[i + 2] - bgB) +
        Math.abs(data[i + 3] - bgA);
      if (diff > 12) nonBg += 1;
    }
    return { width: img.width, height: img.height, ratio: total > 0 ? nonBg / total : 0 };
  }, pngBase64);
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.stdout.write(USAGE);
    process.exit(1);
  }

  if (opts.help) {
    process.stdout.write(USAGE);
    process.exit(0);
  }

  if (opts.file) {
    const resolved = resolve(opts.file);
    if (!existsSync(resolved)) {
      console.error(`File not found: ${resolved}`);
      process.exit(1);
    }
    opts.file = resolved;
  }

  const consoleErrors = [];
  const pageErrors = [];

  const browser = await chromium.launch({
    headless: true,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 30_000 });

    if (opts.file) {
      const fileInput = page.locator('input[type="file"]').first();
      await fileInput.waitFor({ state: "attached", timeout: 15_000 });
      await fileInput.setInputFiles(opts.file);
    }

    if (opts.waitMs > 0) {
      await page.waitForTimeout(opts.waitMs);
    }

    const canvasLocator = page.locator("canvas").first();
    if (opts.requireCanvas) {
      await canvasLocator.waitFor({ state: "visible", timeout: 15_000 });
    }

    const canvasCount = await page.locator("canvas").count();
    let canvasSummary = "no canvas present";
    if (canvasCount > 0 && (await canvasLocator.isVisible())) {
      const screenshot = await canvasLocator.screenshot({ type: "png" });
      const { width, height, ratio } = await measureNonBackgroundRatio(page, screenshot.toString("base64"));
      canvasSummary = `canvas ${width}x${height} non-bg ratio ${(ratio * 100).toFixed(2)}%`;
      if (ratio <= 0) {
        throw new Error(`Canvas rendered flat/blank (${canvasSummary})`);
      }
    } else if (opts.requireCanvas) {
      throw new Error("Expected a visible <canvas> element, but none was found.");
    }

    if (consoleErrors.length > 0 || pageErrors.length > 0) {
      const details = [
        ...consoleErrors.map((e) => `console.error: ${e}`),
        ...pageErrors.map((e) => `pageerror: ${e}`),
      ].join("\n");
      throw new Error(`Browser errors detected:\n${details}`);
    }

    console.log(`PASS: ${opts.url} (${canvasSummary}, 0 console/page errors)`);
  } finally {
    await browser.close();
  }
}

await main().catch((error) => {
  console.error(`FAIL: ${error.message}`);
  process.exit(1);
});
