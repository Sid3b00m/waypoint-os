import { Head } from '@inertiajs/react'
import { IconExternalLink } from '@tabler/icons-react'
import SettingsLayout from '~/layouts/SettingsLayout'

const REPO = 'https://github.com/Sid3b00m/waypoint-os'

export default function SupportPage() {
  return (
    <SettingsLayout>
      <Head title="Support the Project | Waypoint OS" />
      <div className="xl:pl-72 w-full">
        <main className="px-12 py-6 max-w-4xl">
          <h1 className="text-4xl font-semibold mb-4">Support the Project</h1>
          <p className="text-text-muted mb-10 text-lg">
            Waypoint OS is free and open source: no subscriptions, no paywalls. Here is how to get help or help out.
          </p>

          <section className="mb-10">
            <h2 className="text-2xl font-semibold mb-3">Ways to help</h2>
            <ul className="space-y-2 text-text-muted">
              <li>
                <a href={REPO} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                  Star the project on GitHub
                </a>
                {' '}so more people can find Waypoint OS
              </li>
              <li>
                <a href={`${REPO}/issues`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-600 hover:underline">
                  Report bugs and suggest features <IconExternalLink size={14} />
                </a>
              </li>
              <li>Share Waypoint OS with someone who would use it</li>
            </ul>
          </section>
        </main>
      </div>
    </SettingsLayout>
  )
}
