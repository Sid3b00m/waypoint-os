/** Pure helpers for the Medications AI mode (prompts and parsing; no I/O). */

export const DRUG_AI_DISCLAIMER =
  'AI can be wrong. This is general information, not medical advice. Confirm with a pharmacist or doctor before taking anything.'

export const IMAGE_READ_PROMPT =
  'Read the text on this medication package or pill. Reply with ONLY JSON: ' +
  '{"names":["brand or generic names printed on it"],"imprint":"letters/numbers stamped on a pill, or empty"}. ' +
  'Do not guess from shape or color. If nothing is readable, use an empty list.'

export function parseImageRead(raw: string): { names: string[]; imprint: string } {
  const json = raw.match(/\{[\s\S]*\}/)?.[0]
  if (!json) return { names: [], imprint: '' }
  try {
    const parsed = JSON.parse(json)
    const names = Array.isArray(parsed.names)
      ? parsed.names.filter((n: unknown) => typeof n === 'string' && n.trim()).map((n: string) => n.trim())
      : []
    return { names: names.slice(0, 3), imprint: typeof parsed.imprint === 'string' ? parsed.imprint.trim() : '' }
  } catch {
    return { names: [], imprint: '' }
  }
}

type LabelContext = {
  brand_name: string | null
  generic_name: string | null
  indications: string | null
  warnings: string | null
  drug_interactions: string | null
}

const clip = (text: string | null, max = 1200) => (text ?? '').slice(0, max)

export function buildDrugSystemPrompt(labels: LabelContext[], imprint: string): string {
  const context = labels.length
    ? labels
        .map(
          (l) =>
            `- ${l.brand_name ?? l.generic_name} (${l.generic_name ?? 'unknown generic'})\n` +
            `  Uses: ${clip(l.indications)}\n  Warnings: ${clip(l.warnings)}\n  Interactions: ${clip(l.drug_interactions)}`
        )
        .join('\n')
    : 'No matching label was found in the offline drug database.'
  return [
    'You are a careful medication information assistant on an offline device.',
    'Use the label data below when it applies; say when the label does not cover the question.',
    'For loose pills, never identify from shape or color. If an imprint was read, say it must be checked with a pharmacist or an imprint database.',
    'Never give a personal dose; refer to the label and a pharmacist or doctor. For emergencies or overdose, tell the user to call poison control or emergency services.',
    `End every answer with: "${DRUG_AI_DISCLAIMER}"`,
    imprint ? `Pill imprint read from photo: ${imprint}` : '',
    `Label data:\n${context}`,
  ]
    .filter(Boolean)
    .join('\n')
}
