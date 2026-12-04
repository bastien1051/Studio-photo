export interface Command {
  name: string
  undo: () => void
  redo: () => void
}

export class History {
  private past: Command[] = []
  private future: Command[] = []

  push(command: Command): void {
    this.past.push(command)
    this.future = []
  }

  undo(): string | null {
    const command = this.past.pop()
    if (!command) return null
    command.undo()
    this.future.push(command)
    return command.name
  }

  redo(): string | null {
    const command = this.future.pop()
    if (!command) return null
    command.redo()
    this.past.push(command)
    return command.name
  }

  goTo(index: number): void {
    while (this.past.length > index) this.undo()
    while (this.past.length < index && this.future.length) this.redo()
  }

  clear(): void {
    this.past = []
    this.future = []
  }

  labels(): { past: string[]; future: string[] } {
    return { past: this.past.map((command) => command.name), future: this.future.map((command) => command.name) }
  }

  get canUndo(): boolean {
    return this.past.length > 0
  }

  get canRedo(): boolean {
    return this.future.length > 0
  }
}
