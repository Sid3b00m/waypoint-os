/**
 * Client for waypoint-zim-helper, the separate GPL-3.0 program in /zim-helper that reads
 * ZIM files with libzim. The Command Center (Apache-2.0) never loads libzim itself: it runs
 * the helper as a child process and reads newline-delimited JSON from its stdout.
 * See zim-helper/README.md for the interface.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

export type ZimMetadataKey =
  | 'Title'
  | 'Name'
  | 'Description'
  | 'Language'
  | 'Creator'
  | 'Publisher'
  | 'Flavour'
  | 'Tags'
  | 'Date'

export interface ZimHelperMetadata {
  uuid: string | null
  metadata: Partial<Record<ZimMetadataKey, string>>
  articleCount: number
  mediaCount: number
  filesize: number
  illustration: { mimetype: string | null; data: string } | null
}

export type ZimHelperLine =
  | { type: 'archive'; metadata: Partial<Record<ZimMetadataKey, string>>; articleCount: number; entryCount: number }
  | { type: 'article'; path: string; title: string; html: string }
  | { type: 'end'; direntsConsumed: number; articlesReturned: number }
  | { type: 'error'; code: string; message: string }

export class ZimHelperError extends Error {
  constructor(
    public code: string,
    message: string
  ) {
    super(message)
    this.name = 'ZimHelperError'
  }
}

/** Path of zim-helper.mjs: $ZIM_HELPER_PATH, ./zim-helper (Docker image), or ../zim-helper (dev checkout). */
export function resolveZimHelperPath(): string {
  const fromEnv = process.env.ZIM_HELPER_PATH
  const candidates = [
    ...(fromEnv ? [resolve(fromEnv)] : []),
    join(process.cwd(), 'zim-helper', 'zim-helper.mjs'),
    join(process.cwd(), '..', 'zim-helper', 'zim-helper.mjs'),
  ]
  const found = candidates.find((p) => existsSync(p))
  if (!found) {
    throw new ZimHelperError(
      'helper_missing',
      `ZIM helper not found (looked in ${candidates.join(', ')}). Set ZIM_HELPER_PATH or install zim-helper.`
    )
  }
  return found
}

/**
 * Run the helper and yield each JSON line. Throws ZimHelperError for an error line or a
 * non-zero exit. Breaking out of the loop early stops the helper.
 */
export async function* runZimHelper(args: string[]): AsyncGenerator<ZimHelperLine> {
  const child = spawn(process.execPath, [resolveZimHelperPath(), ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.setEncoding('utf-8')
  child.stderr.on('data', (d: string) => {
    if (stderr.length < 4000) stderr += d
  })
  const exited = new Promise<number | null>((res, rej) => {
    child.once('error', rej)
    child.once('close', (code) => res(code))
  })
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity })
  let finished = false
  try {
    for await (const raw of rl) {
      if (!raw.trim()) continue
      let line: ZimHelperLine
      try {
        line = JSON.parse(raw)
      } catch {
        throw new ZimHelperError('bad_output', `ZIM helper printed non-JSON output: ${raw.slice(0, 200)}`)
      }
      if (line.type === 'error') throw new ZimHelperError(line.code, line.message)
      yield line
    }
    const code = await exited
    finished = true
    if (code !== 0) {
      throw new ZimHelperError('exit', `ZIM helper exited with code ${code}${stderr ? `: ${stderr.trim().slice(-500)}` : ''}`)
    }
  } finally {
    rl.close()
    if (!finished && child.exitCode === null) child.kill()
  }
}

/** Read a ZIM file's metadata, counts and illustration through the helper. */
export async function readZimMetadata(filePath: string): Promise<ZimHelperMetadata> {
  for await (const line of runZimHelper(['metadata', filePath])) {
    return line as unknown as ZimHelperMetadata
  }
  throw new ZimHelperError('bad_output', 'ZIM helper printed nothing')
}
