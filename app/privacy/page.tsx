import type { Metadata } from 'next'
import Link from 'next/link'

/**
 * Public privacy policy. Google requires one (with a homepage and a support
 * email) before the OAuth app can leave "Testing", and links to it from the
 * consent screen. It must stay reachable without signing in, so it lives
 * outside /dashboard and middleware never redirects it.
 *
 * Keep it in step with what the app really does with Google data: the scopes
 * are listed in lib/google/oauth.ts.
 */

const APP = 'RIG Forge'
const OPERATOR = 'RIG 360 Media'
const CONTACT_EMAIL = 'rohitgandhii@gmail.com'
const UPDATED = '4 December 2026'

export const metadata: Metadata = {
  title: `Privacy policy | ${APP}`,
  description: `How ${APP} handles your information and the Google data you connect.`,
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold text-text-primary">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-7 text-text-secondary">{children}</div>
    </section>
  )
}

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-background-primary px-4 py-12 sm:py-16">
      <article className="mx-auto max-w-2xl">
        <p className="font-mono text-xs uppercase tracking-widest text-text-secondary">
          <Link href="/" className="hover:underline">{APP}</Link>
        </p>
        <h1 className="mt-3 text-3xl font-semibold text-text-primary">Privacy policy</h1>
        <p className="mt-2 text-sm text-text-secondary">Last updated {UPDATED}</p>

        <Section title="Who we are">
          <p>
            {APP} is a private work app run by {OPERATOR} for the people of the companies that use it (such as RIG 360 and
            Trijya Design Studio). Accounts are created by a company administrator; it is not open for public sign-up.
          </p>
        </Section>

        <Section title="What we keep about you">
          <p>
            Your name, work email, role, the projects you belong to, and the work you record in the app: tasks, updates,
            tickets, daily logs, messages, files you upload and issues you report. Each company&apos;s information is kept
            apart and is visible only to people in that company, according to their role.
          </p>
        </Section>

        <Section title="Google account data">
          <p>
            Connecting a Google account is optional. If you choose to connect one from your profile, {APP} asks Google
            for permission to:
          </p>
          <ul className="list-disc space-y-2 pl-5">
            <li><strong className="text-text-primary">Gmail:</strong> send email that you write in the app, and read
              message headers (sender, recipients, subject, date) and the short preview line Google shows for each
              email, to list your inbox. {APP} does not read the full body of your emails, and never sends email as you
              unless you ask it to.</li>
            <li><strong className="text-text-primary">Google Calendar:</strong> create, change or cancel the meetings you
              schedule from the app, and check free and busy times.</li>
            <li><strong className="text-text-primary">Google Drive:</strong> list your files&apos; names and details, and
              work with files you choose or create through the app.</li>
            <li><strong className="text-text-primary">Google Contacts:</strong> look up people you have contacted, so you
              can pick an address or a client quickly.</li>
            <li><strong className="text-text-primary">Basic profile:</strong> your Google email address and name, to show
              which account is connected.</li>
          </ul>
          <p>
            This data is used only to show it back to you and to do what you ask in the app (send this email, book this
            meeting). When you ask the built-in assistant to draft or summarise something, the text needed for that request
            is sent to the AI service that writes the answer, for that request only.
          </p>
          <p>
            {APP}&apos;s use and transfer of information received from Google APIs adheres to the{' '}
            <a className="text-accent hover:underline" href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements. We do not sell Google data, do not use it for advertising, and do
            not use it to train AI models. No person reads it except when you ask us to look into a problem with your
            account, or where the law requires it.
          </p>
          <p>
            The access keys Google gives the app are stored encrypted. Your emails, calendar events and files stay in your
            Google account; {APP} does not copy them into its own storage. The one exception is a conversation with the
            built-in assistant: it keeps what was said in it (for example a list of email subjects you asked for) until
            you delete that conversation.
          </p>
        </Section>

        <Section title="Disconnecting and deleting">
          <p>
            You can disconnect Google at any time from your profile in {APP}, or from your Google account at{' '}
            <a className="text-accent hover:underline" href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">
              myaccount.google.com/permissions
            </a>
            . Disconnecting deletes the stored access keys. To have your {APP} account and its information deleted, ask
            your company administrator or write to us.
          </p>
        </Section>

        <Section title="Who else sees your information">
          <p>
            People in your own company, according to their role. Service providers that run the app for us (hosting, the
            database, file storage, email delivery and the AI service) process it only to provide the app. We do not share
            it with anyone else unless the law requires it.
          </p>
        </Section>

        <Section title="Contact">
          <p>
            Questions or requests about your information:{' '}
            <a className="text-accent hover:underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
          </p>
        </Section>
      </article>
    </main>
  )
}
