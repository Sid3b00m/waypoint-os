import * as assert from 'node:assert/strict'
import { test } from 'node:test'

import { isMapFilename, isPmtilesHeader, sanitizeMapFilename, uniqueMapFilename } from '../../app/utils/map_uploads.js'

test('map upload: only .pmtiles names are accepted (any case)', () => {
  assert.equal(isMapFilename('texas.pmtiles'), true)
  assert.equal(isMapFilename('TEXAS.PMTILES'), true)
  assert.equal(isMapFilename('texas.zip'), false)
  assert.equal(isMapFilename('pmtiles'), false)
  assert.equal(isMapFilename(''), false)
})

test('map upload: header check wants "PMTiles" + version 3', () => {
  const ok = Buffer.from([0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73, 3, 0, 0])
  assert.equal(isPmtilesHeader(ok), true)
  assert.equal(isPmtilesHeader(Buffer.from([0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73, 2])), false)
  assert.equal(isPmtilesHeader(Buffer.from('<html>not a map</html>')), false)
  assert.equal(isPmtilesHeader(Buffer.from('PMTiles')), false)
  assert.equal(isPmtilesHeader(Buffer.alloc(0)), false)
})

test('map upload: filenames are made safe and keep a lower-case .pmtiles', () => {
  assert.equal(sanitizeMapFilename('Texas.PMTILES'), 'Texas.pmtiles')
  assert.equal(sanitizeMapFilename('../../etc/passwd.pmtiles'), 'passwd.pmtiles')
  assert.equal(sanitizeMapFilename('C:\\maps\\my map (1).pmtiles'), 'my_map_1_.pmtiles')
  assert.equal(sanitizeMapFilename('.pmtiles'), 'custom-map.pmtiles')
  assert.equal(sanitizeMapFilename('...hidden.pmtiles'), 'hidden.pmtiles')
  assert.ok(sanitizeMapFilename('a'.repeat(500) + '.pmtiles').length <= 129)
})

test('map upload: duplicate names get a number instead of overwriting', () => {
  const have = new Set(['a.pmtiles', 'a-2.pmtiles'])
  assert.equal(uniqueMapFilename('b.pmtiles', have), 'b.pmtiles')
  assert.equal(uniqueMapFilename('a.pmtiles', have), 'a-3.pmtiles')
})
