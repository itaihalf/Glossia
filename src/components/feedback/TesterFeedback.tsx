import { createContext, lazy, Suspense, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { MessageSquarePlus } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { feedbackScreen } from './draft'
import { ActivityContext, createActivity, screenCode, type ActivitySnapshot } from './activity'

const FeedbackDialog = lazy(() => import('./FeedbackDialog')
  .then(module => ({ default: module.FeedbackDialog }))
  .catch(() => ({ default: () => (
    <p role="alert" className="fixed inset-x-4 bottom-28 z-50 mx-auto max-w-sm rounded-xl bg-white p-4 shadow">
      Feedback could not load. Refresh the page to try again.
    </p>
  ) })))

const OpenFeedback = createContext<((storyError: boolean, errorRef?: string) => void) | null>(null)

// One composer across the layout so closing a sheet or changing screens doesn't
// lose a draft. The draft itself lives only in the mounted tester's dialog.
export function TesterFeedback({ children }: { children: ReactNode }) {
  const { profile, isTester } = useAuth()
  const { pathname } = useLocation()
  const owner = isTester && profile ? profile.id : null
  const activity = useMemo(() => owner ? createActivity() : null, [owner])
  const [entry, setEntry] = useState<{
    owner: string; screen: string; storyError: boolean; errorRef?: string; open: boolean; snapshot: ActivitySnapshot
  }>()
  const current = owner && entry?.owner === owner ? entry : undefined
  useEffect(() => {
    setEntry(undefined)
    return () => activity?.clear()
  }, [activity])
  useEffect(() => {
    if (activity) activity.record(screenCode(feedbackScreen(pathname, false)))
  }, [activity, pathname])

  function open(storyError: boolean, errorRef?: string) {
    if (!activity || !owner) return
    // Preserve the original context across retries, navigation and resuming a draft.
    const source = current ?? { owner, screen: screenCode(feedbackScreen(pathname, false)),
      storyError, errorRef, snapshot: activity.snapshot() }
    setEntry({ ...source, open: true })
  }

  return (
    <OpenFeedback.Provider value={isTester && profile ? open : null}>
      <ActivityContext.Provider value={activity}>{children}</ActivityContext.Provider>
      {isTester && profile && !/\/profile\/?$/.test(pathname) && (
        <>
          {/* Let the last item scroll clear of the button, above the safe-area nav. */}
          <div aria-hidden="true" className="h-12" />
          <button type="button" aria-haspopup="dialog" onClick={() => open(false)}
            className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] right-[max(1rem,calc(50%_-_224px))] z-30 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-brand-100 bg-white px-3 text-xs font-semibold text-brand-800 shadow-md hover:bg-brand-50 focus-visible:ring-2 focus-visible:ring-brand-600">
            <MessageSquarePlus aria-hidden="true" className="h-4 w-4" />
            {current ? 'Resume feedback' : 'Feedback'}
          </button>
        </>
      )}
      {current && profile && (
        <Suspense fallback={<span role="status" className="sr-only">Loading feedback</span>}>
          <FeedbackDialog key={current.owner} ownerAuthId={profile.auth_user_id} open={current.open} screen={current.screen}
            storyError={current.storyError} errorRef={current.errorRef} snapshot={current.snapshot}
            onClose={keep => setEntry(keep ? { ...current, open: false } : undefined)} />
        </Suspense>
      )}
    </OpenFeedback.Provider>
  )
}

export function FeedbackButton({ storyError = false, errorRef }: { storyError?: boolean; errorRef?: string }) {
  const open = useContext(OpenFeedback)
  if (!open) return null
  return (
    <button type="button" aria-haspopup="dialog" onClick={() => open(storyError, errorRef)}
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-brand-100 bg-brand-50 px-3 text-sm font-semibold text-brand-800 hover:bg-brand-100 focus-visible:ring-2 focus-visible:ring-brand-600">
      <MessageSquarePlus aria-hidden="true" className="h-4 w-4" />
      Send feedback
    </button>
  )
}
