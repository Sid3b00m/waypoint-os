import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, writeFile, access } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { WaypointMdService } from '../../app/services/waypoint_md_service.js'

class TmpWaypointMd extends WaypointMdService {
  constructor(private dir: string) {
    super()
  }
  protected get filePath() {
    return join(this.dir, 'WAYPOINT.md')
  }
  protected get legacyFilePath() {
    return join(this.dir, 'NOMAD.md')
  }
}

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false
  )

test('WAYPOINT.md: an old NOMAD.md is renamed on first read, keeping its text', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wpmd-'))
  await writeFile(join(dir, 'NOMAD.md'), 'Always answer in metric units.')
  const svc = new TmpWaypointMd(dir)
  assert.equal(await svc.read(), 'Always answer in metric units.')
  assert.equal(await exists(join(dir, 'NOMAD.md')), false)
  assert.equal(await readFile(join(dir, 'WAYPOINT.md'), 'utf-8'), 'Always answer in metric units.')
})

test('WAYPOINT.md: when both files exist the new one wins and the old one is left alone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wpmd-'))
  await writeFile(join(dir, 'NOMAD.md'), 'old')
  await writeFile(join(dir, 'WAYPOINT.md'), 'new')
  const svc = new TmpWaypointMd(dir)
  assert.equal(await svc.read(), 'new')
  assert.equal(await readFile(join(dir, 'NOMAD.md'), 'utf-8'), 'old')
})

test('WAYPOINT.md: a save before any read still moves the old file first', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wpmd-'))
  await writeFile(join(dir, 'NOMAD.md'), 'old')
  const svc = new TmpWaypointMd(dir)
  await svc.write('fresh')
  assert.equal(await readFile(join(dir, 'WAYPOINT.md'), 'utf-8'), 'fresh')
  assert.equal(await exists(join(dir, 'NOMAD.md')), false)
  assert.equal(await svc.getSystemPrompt(), 'fresh')
})

test('WAYPOINT.md: no file at all means no prompt', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wpmd-'))
  assert.equal(await new TmpWaypointMd(dir).getSystemPrompt(), null)
})
