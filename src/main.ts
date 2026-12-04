import '@fontsource/source-sans-3/400.css'
import '@fontsource/source-sans-3/700.css'
import './styles.css'
import { mount } from './ui/app'
import { watchUpdates } from './platform/updates'
import * as editor from './core/editor'
import { session } from './ui/session'

mount()
watchUpdates()

const studio = {
  editor,
  session,
  sample(x: number, y: number) {
    return editor.sampleColor(x, y)
  },
  doc() {
    return editor.getDoc()
  },
}
Object.assign(window, { __STUDIO__: studio })
