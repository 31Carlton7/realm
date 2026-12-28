/** The files in the staged spaces that are drawn rather than written: the garden's plan and the lab report. */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"

import { sleep, withChrome } from "../landing-art/chrome.mjs"
import { chart, plan } from "../landing-art/everyday.mjs"

const TRIALS = [[10, 3.5, 4.1, 4.7], [20, 7.6, 8.5, 9.1], [30, 12.8, 13.7, 14.6], [37, 15.5, 16.2, 16.9], [50, 9.8, 10.8, 11.8], [60, 3.6, 4.3, 5], [70, 0.5, 0.9, 1.3]]
const REPORT = `<section><h3>How temperature changes the speed of catalase</h3><div class="by">Sam · Biology 110, section 3 · Lab 4</div>
<p>Catalase breaks hydrogen peroxide into water and oxygen. We measured how much oxygen potato catalase gave off at seven temperatures, to find where it works fastest and where it stops.</p>
<h4>Results</h4><p>The reaction sped up from 10 °C to 37 °C, then slowed. At 70 °C it had almost stopped.</p>
<figure>${chart()}<figcaption><b>Figure 1.</b> Oxygen given off in the first minute. Each point is the mean of three trials, and the bars show one standard deviation.</figcaption></figure>
<h4>Discussion</h4><p>Warmer molecules meet more often, so the reaction speeds up at first. Past 37 °C the enzyme starts to lose its shape, and peroxide no longer fits its active site. The drop is steep: between 50 °C and 60 °C the rate fell by more than half.</p></section>
<section><h4>Method</h4><p>We blended 50 g of peeled potato with 100 mL of cold water and strained it. For each trial, 5 mL of the extract and 10 mL of 3% hydrogen peroxide sat in a water bath for five minutes, then went into one flask. A gas syringe read the oxygen given off in the first minute.</p>
<h4>Data</h4><table><tr><th>Temperature (°C)</th><th>Trial 1 (mL)</th><th>Trial 2 (mL)</th><th>Trial 3 (mL)</th></tr>${TRIALS.map((row) => `<tr>${row.map((v) => `<td>${v}</td>`).join("")}</tr>`).join("")}</table></section>
<section><h4>What we would change</h4><p>The extract was made once and used for two hours, so it may have weakened by the last trials. Next time we would make it fresh for each temperature.</p><h4>Sources</h4><p>Course lab manual, Lab 4: Enzymes.</p><p>Lecture notes, week 8: how enzymes work.</p></section>`

const RUBRIC = "# Lab 4 rubric\n\nOne point each.\n\n1. The question is stated\n2. The method can be repeated\n3. Three trials at each temperature\n4. Every axis has a name and a unit\n5. Error bars, and what they show\n6. The result is explained\n7. One thing you would change\n8. Sources\n"

/** Runs `work` with one page to draw on: `picture` and `pdf` take the HTML inside its body, `url` a file of the site's. */
export async function withPages(site, work) {
  const font = pathToFileURL(path.join(site, "../apps/desktop/src/renderer/src/assets/fonts/InterVariable.woff2")).href
  const css = `@font-face{font-family:Inter;src:url(${font});font-weight:100 900}:root{--font-ui:Inter}@page{size:612px 792px;margin:0}body{margin:0;color:#1a1c1f;font:400 13px/20px Inter}section{width:612px;height:792px;overflow:hidden;box-sizing:border-box;padding:52px 60px;break-after:page}section:last-child{break-after:auto}
h3{text-wrap:balance;margin:0;font:650 23px/29px Inter;letter-spacing:-.02em}.by{margin:6px 0 18px;color:#6b6d70}h4{margin:18px 0 4px;font:600 14px/20px Inter}p{margin:0 0 8px;text-wrap:pretty}figure{margin:16px 0 0}figcaption{margin-top:8px;color:#54565a;font-size:11.5px;line-height:17px}table{width:100%;border-collapse:collapse}td,th{padding:7px 0;border-bottom:1px solid #e3e5e8;text-align:left}`
  const sheet = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "landing-files-")), "sheet.html")
  return withChrome(async (open) => {
    const { send, run } = await open()
    const show = async (html) => {
      fs.writeFileSync(sheet, `<!doctype html><meta charset="utf-8"><style>${css}</style>${html}`)
      await send("Page.navigate", { url: pathToFileURL(sheet).href })
      await sleep(300)
      while (!(await run(`Promise.all([400, 600, 650].map((w) => document.fonts.load(w + " 12px Inter"))).then(() => document.fonts.check("12px Inter") && [...document.images].every((i) => i.complete))`))) await sleep(100)
    }
    return work({
      url: (file) => pathToFileURL(path.join(site, "public", file)).href,
      async picture(width, height, density, html) {
        await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: density, mobile: false })
        await show(html)
        return Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64")
      },
      async pdf(html) {
        await show(html)
        return Buffer.from((await send("Page.printToPDF", { preferCSSPageSize: true, printBackground: true })).data, "base64")
      },
    })
  })
}

export const drawFiles = (site) => withPages(site, async ({ picture, pdf }) => ({
  docs: { "garden-plan.png": await picture(544, 158, 4, `<div style="width:544px">${plan()}</div>`) },
  school: { "lab-report-4.pdf": await pdf(REPORT), "rubric.md": RUBRIC },
}))
