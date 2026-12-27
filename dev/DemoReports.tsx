import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { createClient } from '@supabase/supabase-js'
import { Flag } from 'lucide-react'
import { BiteSheet } from '@/components/bites/BiteSheet'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
// Import the real dialog directly. The demo aliases the app's flag button to this module.
import { ReportDialog } from '../src/components/safety/ReportButton'

const url = import.meta.env.VITE_DEMO_REPORT_URL
const key = import.meta.env.VITE_DEMO_REPORT_KEY
const reports = url && key ? createClient(url, key, {
  auth: { storage: sessionStorage, storageKey: 'glossia-bites-demo-' + new URL(url).hostname, detectSessionInUrl: false },
}) : null
const SignedIn = createContext(false)

export function DemoReports({ children }: { children: ReactNode }) {
  const [email, setEmail] = useState('')
  const [signingIn, setSigningIn] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!reports) return
    const { data } = reports.auth.onAuthStateChange((_event, session) => {
      setEmail(session?.user.email ?? '')
      if (session) setSigningIn(false)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  async function signOut() {
    if (!reports) return
    const { error } = await reports.auth.signOut({ scope: 'local' })
    setError(error ? 'Could not sign out. Please try again.' : '')
  }

  return (
    <SignedIn.Provider value={!!email}>
      <div className="bg-brand-50 px-4 py-2 text-center text-sm text-brand-900">
        <strong>Bites demo</strong> · Sample reading · {reports ? 'Live reports' : 'Reports offline'}
        {reports && (
          <div className="flex items-center justify-center gap-2 flex-wrap">
            {email ? <>
              <span className="break-all">{email}</span>
              <button type="button" className="font-semibold underline" onClick={() => void signOut()}>Sign out</button>
            </> : <button type="button" className="font-semibold underline" onClick={() => setSigningIn(true)}>
              Sign in to test reporting
            </button>}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      {signingIn && <ReportLogin onClose={() => setSigningIn(false)} />}
      {children}
    </SignedIn.Provider>
  )
}

function ReportLogin({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!reports || busy) return
    const data = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const { error } = await reports.auth.signInWithPassword({
        email: String(data.get('email')).trim(), password: String(data.get('password')),
      })
      if (error) setError('Could not sign in. Check your Glossia email and password and try again.')
    } catch {
      setError('Could not reach Glossia. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <BiteSheet title="Sign in to test reporting" onClose={onClose} busy={busy}>
      <p className="mb-4 text-sm text-gray-600">
        Use your Glossia account. Only reports go to the live database. You can review each report before sending.
      </p>
      <form className="space-y-4" onSubmit={login}>
        <Input label="Email" name="email" type="email" autoComplete="username" required />
        <Input label="Password" name="password" type="password" autoComplete="current-password" required />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <Button fullWidth loading={busy} type="submit">Sign in</Button>
      </form>
    </BiteSheet>
  )
}

// Only translation flags are available in this demo. A successful sign-in opens
// the review form and never submits a report automatically.
export function ReportButton({ excerpt, compact, source }: {
  kind: 'translation'
  source: 'bite_explore' | 'bite_word_popup'
  excerpt: string
  compact?: boolean
}) {
  const signedIn = useContext(SignedIn)
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const label = reports ? 'Report translation' : 'Reports offline'
  return (
    <>
      <button type="button" disabled={!reports} aria-label={label} title={label} aria-haspopup="dialog"
        className="inline-flex items-center gap-1.5 text-xs text-gray-600 p-2 hover:text-red-700"
        onClick={() => setOpen(true)}>
        <Flag className="h-4 w-4" />{!compact && label}
      </button>
      {open && reports && (signedIn
        ? <ReportDialog client={reports} onClose={close}
            target={{ kind: 'translation', source, excerpt: '[Bites demo · #1] ' + excerpt }} />
        : <ReportLogin onClose={close} />)}
    </>
  )
}
