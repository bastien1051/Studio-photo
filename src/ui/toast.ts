const queue: { text: string; kind: string }[] = []
let root: HTMLElement | null = null

export function mountToasts(parent: HTMLElement): void {
  root = elDiv()
  parent.append(root)
}

function elDiv(): HTMLElement {
  const node = document.createElement('div')
  node.id = 'toasts'
  return node
}

export function toast(text: string, kind: 'info' | 'warn' | 'error' = 'info'): void {
  if (!root) return
  const node = document.createElement('div')
  node.className = `toast ${kind}`
  node.textContent = text
  root.append(node)
  window.setTimeout(() => node.remove(), kind === 'error' ? 6400 : 3600)
  queue.push({ text, kind })
}

export function lastToast(): string {
  return queue[queue.length - 1]?.text ?? ''
}
