/** Small things a person waits for on the page, apart from the jobs, so a long job never holds them up. */
export interface Errand { name: string; /** True when there was something to do. */ go: () => Promise<boolean> }

export class Errands {
  private stopping = false
  constructor(private readonly all: readonly Errand[], private readonly onError: (part: string, error: unknown) => void, /** False: nothing may run now. */ private readonly mayWork: () => Promise<boolean> = async () => true) {}

  async tick(): Promise<boolean> {
    // The database may be away for a moment. That costs this round; thrown on, it would end the whole program.
    if (!(await this.mayWork().catch((error: unknown) => { this.onError('may it work', error); return false }))) return false
    const did = await Promise.all(this.all.map((e) => e.go().catch((error: unknown) => { this.onError(e.name, error); return false })))
    return did.includes(true)
  }

  stop(): void { this.stopping = true }

  async keepGoing(idleMs = 1000): Promise<void> {
    while (!this.stopping) if (!(await this.tick())) await new Promise((r) => setTimeout(r, idleMs))
  }
}
