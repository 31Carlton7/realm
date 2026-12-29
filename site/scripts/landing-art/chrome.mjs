/** One headless Chrome for the landing page's asset scripts, driven over the DevTools protocol. */
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
// A window at 3x or 4x outgrows the tile memory Chrome allows itself, and the tiles it drops come out blank.
const RASTER = ["--force-gpu-mem-available-mb=8192", "--disable-checker-imaging", "--disable-low-res-tiling"]
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

export async function withChrome(work) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "landing-art-"))
  const chrome = spawn(CHROME, ["--headless=new", "--use-angle=metal", "--hide-scrollbars", "--no-first-run", "--allow-file-access-from-files", ...RASTER, "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore", detached: true })
  try {
    const portFile = path.join(profile, "DevToolsActivePort")
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100)
    const port = fs.readFileSync(portFile, "utf8").split("\n")[0]
    // The port is written before it answers, by a while on a busy Mac.
    for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false)); i++) await sleep(100)
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
    const browser = await connect(webSocketDebuggerUrl)
    return await work(async () => {
      // A window each: a tab behind another draws no frames, and an image in it never finishes decoding.
      const { targetId } = await browser("Target.createTarget", { url: "about:blank", newWindow: true })
      return openPage(`ws://127.0.0.1:${port}/devtools/page/${targetId}`)
    })
  } finally {
    try {
      process.kill(-chrome.pid, "SIGKILL")
    } catch {}
    await sleep(300)
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
  }
}

async function connect(url) {
  const socket = new WebSocket(url)
  await new Promise((open) => (socket.onopen = open))
  const waiting = new Map()
  let id = 0
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    waiting.get(message.id)?.(message)
    waiting.delete(message.id)
  }
  return (method, params = {}) =>
    new Promise((done, fail) => {
      waiting.set(++id, (m) => (m.error ? fail(new Error(`${method}: ${m.error.message}`)) : done(m.result)))
      socket.send(JSON.stringify({ id, method, params }))
    })
}

async function openPage(url) {
  const send = await connect(url)
  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  await send("Page.enable")
  return { send, run }
}

/** Runs every job, at most `lanes` at once. */
export async function pool(jobs, lanes, start) {
  const queue = [...jobs]
  await Promise.all(Array.from({ length: Math.min(lanes, queue.length) }, async () => {
    const work = await start()
    for (let job; (job = queue.shift()); ) await work(job)
  }))
}
