import { Head, Link, router } from '@inertiajs/react'
import { IconAlertTriangle, IconCircleCheck, IconCircleX, IconInfoCircle, IconRefresh } from '@tabler/icons-react'
import SettingsLayout from '~/layouts/SettingsLayout'
import StyledButton from '~/components/StyledButton'

type Check = { key: string; label: string; level: 'ok' | 'warn' | 'problem' | 'info'; detail: string; href?: string }

const LEVEL = {
  ok: { Icon: IconCircleCheck, color: 'text-desert-green', word: 'Good' },
  warn: { Icon: IconAlertTriangle, color: 'text-amber-600', word: 'Check' },
  problem: { Icon: IconCircleX, color: 'text-red-700', word: 'Problem' },
  info: { Icon: IconInfoCircle, color: 'text-text-muted', word: 'Note' },
} as const

export default function Health({ checks }: { checks: Check[] }) {
  const problems = checks.filter((c) => c.level === 'problem').length
  const warns = checks.filter((c) => c.level === 'warn').length
  const headline =
    problems > 0
      ? `${problems} thing${problems > 1 ? 's' : ''} need attention`
      : warns > 0
        ? `${warns} thing${warns > 1 ? 's' : ''} to keep an eye on`
        : 'Everything looks good'
  return (
    <SettingsLayout>
      <Head title="Health Check" />
      <div className="xl:pl-72 w-full">
        <main className="px-6 lg:px-12 py-6 lg:py-8">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
            <div>
              <h1 className="text-4xl font-semibold mb-1">Health Check</h1>
              <p className="text-text-muted" data-testid="health-headline">{headline}</p>
            </div>
            <StyledButton variant="ghost" onClick={() => router.reload()}>
              <IconRefresh className="size-4 mr-1" /> Refresh
            </StyledButton>
          </div>
          <ul className="space-y-3 max-w-3xl">
            {checks.map((c) => {
              const { Icon, color, word } = LEVEL[c.level]
              return (
                <li key={c.key} className="flex items-start gap-3 rounded border border-border-default p-4">
                  <Icon className={`size-6 shrink-0 ${color}`} aria-label={word} />
                  <div className="min-w-0">
                    <div className="font-semibold">{c.label}</div>
                    <div className="text-sm text-text-muted break-words">{c.detail}</div>
                    {c.href && (
                      <Link href={c.href} className="text-sm underline">
                        Open
                      </Link>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </main>
      </div>
    </SettingsLayout>
  )
}
