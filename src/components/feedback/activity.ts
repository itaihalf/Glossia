import { createContext, useContext, useEffect } from 'react'
import labels from './labels.json'

type Action = keyof typeof labels.actions
type Screen = keyof typeof labels.screens
export type Popup = keyof typeof labels.popups
export type RecentAction = Readonly<{ action: Action | Screen; at: string }>
export type ActivitySnapshot = { popup?: Popup; actions: readonly RecentAction[] }

const has = (map: object, code: string) => Object.prototype.hasOwnProperty.call(map, code)
export const screenCode = (value: string): Screen => has(labels.screens, value) ? value as Screen : 'app'

export function actionLabel(action: RecentAction['action']) {
  return has(labels.screens, action)
    ? 'Opened ' + labels.screens[action as Screen]
    : labels.actions[action as Action]
}

// One object per mounted, approved tester. No DOM inspection, URL, storage or network.
export function createActivity() {
  const recent: RecentAction[] = []
  const popups = new Set<Popup>()
  function record(action: Action | Screen) {
    if (typeof action !== 'string' || !(has(labels.actions, action) || has(labels.screens, action))) return
    if (recent.length === 5) recent.shift()
    recent.push({ action, at: new Date().toISOString() })
  }
  return {
    record,
    show(popup: Popup) {
      popups.add(popup)
      record(popup)
      return () => { popups.delete(popup) }
    },
    snapshot(): ActivitySnapshot {
      const popup = Array.from(popups).pop()
      return { ...(popup && { popup }), actions: recent.slice() }
    },
    clear() {
      recent.length = 0
      popups.clear()
    },
  }
}

export const ActivityContext = createContext<ReturnType<typeof createActivity> | null>(null)
const ignore = () => {}

export function useFeedbackAction(): (action: Action) => void {
  return useContext(ActivityContext)?.record ?? ignore
}

export function useFeedbackPopup(popup: Popup, open: boolean) {
  const activity = useContext(ActivityContext)
  useEffect(() => {
    if (activity && open) return activity.show(popup)
  }, [activity, popup, open])
}
