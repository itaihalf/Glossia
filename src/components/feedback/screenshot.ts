// Only the pixels from a locally selected screenshot survive the conversion.
// Uploading the new Blob avoids sending a filename, EXIF data or original bytes.
export async function prepareScreenshot(file: File): Promise<Blob> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      !file.size || file.size > 16_000_000) throw new Error('Unsupported screenshot')
  const image = await createImageBitmap(file)
  try {
    if (!image.width || !image.height || image.width * image.height > 40_000_000) {
      throw new Error('Invalid screenshot dimensions')
    }
    const canvas = document.createElement('canvas')
    for (const [edge, quality] of [[1920, 0.88], [1600, 0.78], [1280, 0.68], [1024, 0.58]]) {
      const scale = Math.min(1, edge / Math.max(image.width, image.height))
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Image conversion unavailable')
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (blob?.type === 'image/jpeg' && blob.size && blob.size <= 1_000_000) return blob
    }
    throw new Error('Screenshot is too large')
  } finally {
    image.close()
  }
}
