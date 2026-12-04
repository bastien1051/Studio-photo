export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

export function button(label: string, className: string, action: () => void, title?: string): HTMLButtonElement {
  const node = el('button', className, label)
  node.type = 'button'
  if (title) node.title = title
  node.addEventListener('click', (event) => {
    event.preventDefault()
    action()
  })
  return node
}

export function slider(label: string, min: number, max: number, value: number, step: number, onInput: (value: number) => void): HTMLLabelElement {
  const wrap = el('label', 'field')
  const caption = el('span', 'field-label', label)
  const number = el('span', 'field-value', format(value))
  const input = el('input')
  input.type = 'range'
  input.min = String(min)
  input.max = String(max)
  input.step = String(step)
  input.value = String(value)
  input.addEventListener('input', () => {
    const next = Number(input.value)
    number.textContent = format(next)
    onInput(next)
  })
  wrap.append(caption, input, number)
  return wrap
}

function format(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, '').replace(/\.$/, '')
}

export function selectBox(label: string, options: { value: string; label: string }[], value: string, onChange: (value: string) => void): HTMLLabelElement {
  const wrap = el('label', 'field')
  wrap.append(el('span', 'field-label', label))
  const select = el('select')
  options.forEach((option) => {
    const node = el('option', undefined, option.label)
    node.value = option.value
    if (option.value === value) node.selected = true
    select.append(node)
  })
  select.addEventListener('change', () => onChange(select.value))
  wrap.append(select)
  return wrap
}

export function checkBox(label: string, checked: boolean, onChange: (checked: boolean) => void): HTMLLabelElement {
  const wrap = el('label', 'check')
  const input = el('input')
  input.type = 'checkbox'
  input.checked = checked
  input.addEventListener('change', () => onChange(input.checked))
  wrap.append(input, el('span', undefined, label))
  return wrap
}

export function numberBox(label: string, value: number, onChange: (value: number) => void): HTMLLabelElement {
  const wrap = el('label', 'field inline')
  wrap.append(el('span', 'field-label', label))
  const input = el('input')
  input.type = 'number'
  input.value = String(value)
  input.addEventListener('change', () => onChange(Number(input.value)))
  wrap.append(input)
  return wrap
}
