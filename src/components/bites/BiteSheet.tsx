import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

type Props = {
  title: string
  onClose: () => void
  children: ReactNode
  busy?: boolean
  wordPopup?: boolean
}

// Use the native modal stack so Escape and focus return to the right sheet
// when a learner opens a word, then opens the translation report dialog.
export function BiteSheet({ title, onClose, children, busy, wordPopup }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  // Close before React detaches the dialog so the browser restores focus to
  // the exact word or settings button that opened it.
  useLayoutEffect(() => {
    const dialog = ref.current!
    const root = document.documentElement
    const previous = root.style.overflow
    if (!wordPopup) root.style.overflow = 'hidden'
    dialog.showModal()
    return () => {
      dialog.close()
      if (!wordPopup) root.style.overflow = previous
    }
  }, [wordPopup])

  return createPortal(
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={event => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        if (!busy) onClose()
      }}
      onClick={event => {
        if (event.currentTarget === event.target && !busy) onClose()
      }}
      onKeyDown={event => event.stopPropagation()}
      className={wordPopup
        ? 'inset-0 m-0 h-dvh w-full max-w-none max-h-none bg-transparent p-0 backdrop:bg-transparent'
        : 'top-auto mx-auto mb-0 w-full max-w-sm max-h-[88dvh] overflow-y-auto rounded-t-3xl bg-white p-0 text-gray-900 shadow-2xl backdrop:bg-black/40 sm:top-0 sm:my-auto sm:rounded-3xl'}
    >
      {wordPopup ? children : (
        <div className="px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-lg font-bold">{title}</h2>
            <button type="button" aria-label="Close" disabled={busy} onClick={onClose}
              className="-mr-2.5 p-3 rounded-xl text-gray-500 hover:bg-gray-100">
              <X className="h-5 w-5" />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>,
    document.body,
  )
}
