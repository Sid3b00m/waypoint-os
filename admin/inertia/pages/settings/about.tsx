import { Head } from '@inertiajs/react'
import SettingsLayout from '~/layouts/SettingsLayout'
import type { WaypointOverview } from '../../../types/waypoint'

export default function AboutPage({ waypoint }: { waypoint: WaypointOverview }) {
  return (
    <SettingsLayout>
      <Head title="About | Waypoint OS" />
      <div className="xl:pl-72 w-full">
        <main className="px-12 py-6 max-w-4xl" data-testid="about-page">
          <div className="flex items-center gap-4 mb-6">
            <img src="/waypoint-logo.svg" alt="Waypoint OS logo" className="h-20 w-20" />
            <div>
              <h1 className="text-4xl font-semibold">Waypoint OS</h1>
              <p className="text-text-secondary">
                {waypoint?.brand.tagline}
                {waypoint?.brand.isoVersion ? ` · build ${waypoint.brand.isoVersion}` : ''}
              </p>
            </div>
          </div>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold mb-3">What Waypoint OS adds</h2>
            <ul className="list-disc ml-6 space-y-1">
              <li>An installable Ubuntu 26.04 ISO that sets itself up on first boot (automatic install option, secrets, machine identity, SSH keys).</li>
              <li>Automatic GPU detection and drivers for 15 years of NVIDIA, AMD and Intel cards, consumer and datacenter, and SDR receiver detection.</li>
              <li>A free survival library: public-domain US military manuals, USDA bulletins and Internet Archive homesteading books, imported into the Books app.</li>
              <li>Uploads of your own PDFs and e-books from the Command Center (Add Your Books).</li>
              <li>A radio AI gateway for amateur (Part 97) and business band (Part 90) radios with DTMF control.</li>
              <li>A lean ISO: content is downloaded at first boot, or imported from a NOMAD-DATA USB drive.</li>
            </ul>
          </section>

          <section className="mb-8" data-testid="about-credit">
            <h2 className="text-2xl font-semibold mb-3">Credits</h2>
            <p className="mb-3">
              Waypoint OS is an unofficial, independent build based on{' '}
              <a className="text-blue-600 hover:underline" href="https://github.com/CrosstalkSolutions/project-nomad" target="_blank" rel="noopener noreferrer">
                Project N.O.M.A.D.
              </a>{' '}
              by <span className="font-semibold">Crosstalk Solutions, LLC</span>. The Command Center, the Supply Depot
              app catalog and most of this dashboard are their work. Project NOMAD&trade; is their trademark; Waypoint OS is
              not affiliated with or endorsed by Crosstalk Solutions.
            </p>
            <a href="https://www.crosstalksolutions.com" target="_blank" rel="noopener noreferrer">
              <img src="/powered_by_crosstalk.svg" alt="Powered by Crosstalk Solutions" className="h-12" />
            </a>
            <p className="mt-3 text-sm text-text-secondary">
              Licensed under the Apache License 2.0, same as upstream. See Legal Notices for third-party software.
              Survival library titles keep their own licenses (US government works, public domain, CC BY-SA).
              Not an official Ubuntu release.
            </p>
          </section>
        </main>
      </div>
    </SettingsLayout>
  )
}
