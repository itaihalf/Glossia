import { useEffect, useState } from 'react'
import { ImagePlus, X } from 'lucide-react'

interface Props {
  image?: Blob
  preparing: boolean
  invalid: boolean
  choose: (file: File) => void
  remove: () => void
}

export function ScreenshotPicker({ image, preparing, invalid, choose, remove }: Props) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!image) return
    const next = URL.createObjectURL(image)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [image])
  return (
    <div className="space-y-1">
      {image ? (
        <div className="rounded-xl border border-slate-200 p-2">
          {url && <img src={url} alt="Screenshot attached to this feedback"
            className="max-h-52 w-full rounded-lg bg-slate-50 object-contain" />}
          <div className="flex items-center justify-between gap-1">
            <span className="pl-1 text-xs text-gray-600">Screenshot · {Math.ceil(image.size / 1000)} KB</span>
            <button type="button" onClick={remove} aria-label="Remove screenshot"
              className="flex min-h-11 items-center gap-1 px-2 text-sm font-semibold text-red-700">
              <X aria-hidden="true" className="h-4 w-4" />Remove
            </button>
          </div>
        </div>
      ) : (
        <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-brand-300 px-3 text-brand-800 focus-within:ring-2 focus-within:ring-brand-600">
          <ImagePlus aria-hidden="true" className="h-4 w-4" />
          {preparing ? 'Preparing screenshot…' : 'Attach screenshot (optional)'}
          <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp"
            onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) choose(file)
            }} />
        </label>
      )}
      <p className="text-xs font-normal leading-relaxed text-gray-600">
        Crop out private details. Only the Glossia owner can view this screenshot with your report.
      </p>
      {invalid && <p role="alert" className="text-sm text-red-700">
        No screenshot attached. Choose a PNG, JPEG or WebP up to 16 MB, or send without it.
      </p>}
    </div>
  )
}
