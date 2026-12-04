import { Capacitor } from '@capacitor/core'

export function documentPath(filename: string): string {
  return `Studio Photo/${filename}`
}

export function savedLocation(filename: string): string {
  return `Documents/${documentPath(filename)}`
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const step = 0x8000
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step))
  }
  return btoa(binary)
}

function browserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 4000)
}

async function saveOnDevice(filename: string, base64: string): Promise<string> {
  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  try {
    await Filesystem.requestPermissions()
  } catch {
    /* Android récent n’exige pas toujours cette autorisation. */
  }
  const path = documentPath(filename)
  await Filesystem.writeFile({ path, data: base64, directory: Directory.Documents, recursive: true })
  return savedLocation(filename)
}

async function shareOnDevice(filename: string, base64: string, text: string): Promise<void> {
  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  const { Share } = await import('@capacitor/share')
  const path = documentPath(filename)
  await Filesystem.writeFile({ path, data: base64, directory: Directory.Cache, recursive: true })
  const uri = await Filesystem.getUri({ path, directory: Directory.Cache })
  await Share.share({ title: filename, text, files: [uri.uri], dialogTitle: 'Partager' })
}

export async function transferFile(blob: Blob, filename: string, mode: 'save' | 'share', text: string): Promise<string> {
  const native = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Filesystem')
  if (native) {
    const base64 = await blobToBase64(blob)
    if (mode === 'share' && Capacitor.isPluginAvailable('Share')) {
      await shareOnDevice(filename, base64, text)
      return 'Fenêtre de partage ouverte.'
    }
    const where = await saveOnDevice(filename, base64)
    return `Fichier enregistré dans ${where}.`
  }
  if (mode === 'share' && navigator.share && navigator.canShare?.({ files: [new File([blob], filename, { type: blob.type })] })) {
    await navigator.share({ files: [new File([blob], filename, { type: blob.type })], title: filename, text })
    return 'Fenêtre de partage ouverte.'
  }
  browserDownload(blob, filename)
  return 'Téléchargement lancé.'
}
