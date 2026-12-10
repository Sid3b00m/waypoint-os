import assert from 'node:assert/strict'
import test from 'node:test'
import { buildDrugSystemPrompt, DRUG_AI_DISCLAIMER, parseImageRead } from '../../util/drug_ai.js'

test('parses JSON wrapped in prose and caps names', () => {
  const out = parseImageRead('Sure! {"names":["Advil"," Ibuprofen ","a","b"],"imprint":"I-2"} ok')
  assert.deepEqual(out, { names: ['Advil', 'Ibuprofen', 'a'], imprint: 'I-2' })
})

test('bad or empty model output yields no names', () => {
  assert.deepEqual(parseImageRead('cannot read'), { names: [], imprint: '' })
  assert.deepEqual(parseImageRead('{oops}'), { names: [], imprint: '' })
})

test('prompt carries label data, imprint and disclaimer; says so when no label', () => {
  const withLabel = buildDrugSystemPrompt(
    [{ brand_name: 'Advil', generic_name: 'ibuprofen', indications: 'pain', warnings: 'stomach', drug_interactions: null }],
    'I-2'
  )
  assert.match(withLabel, /Advil/)
  assert.match(withLabel, /imprint read from photo: I-2/i)
  assert.ok(withLabel.includes(DRUG_AI_DISCLAIMER))
  assert.match(buildDrugSystemPrompt([], ''), /No matching label/)
})
