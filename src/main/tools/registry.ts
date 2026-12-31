import type { Risk, ToolRegistry, ToolSpec } from '@shared/contracts'
import { catalog } from '@shared/tool-catalog'

const LEVEL: Record<Risk, number> = { read: 0, reversible: 1, effect: 2, sensitive: 3 }
export const maxRisk = (a: Risk, b: Risk): Risk => (LEVEL[a] >= LEVEL[b] ? a : b)

export interface MutableToolRegistry extends ToolRegistry {
  /** Removes tools by prefix, e.g. "mcp.unreal." when that server disconnects. Built-in tools stay. */
  unregister(prefix: string): void
}

export function createRegistry(): MutableToolRegistry {
  const tools = new Map<string, ToolSpec>()
  return {
    register(tool) {
      const entry = Object.hasOwn(catalog, tool.name) ? catalog[tool.name as keyof typeof catalog] : undefined
      if (entry) {
        // A built-in name can be claimed once, and never with less risk than the catalogue states.
        if (tools.has(tool.name)) throw new Error(`tool "${tool.name}" is already registered`)
        if (LEVEL[tool.risk] < LEVEL[entry.risk]) throw new Error(`tool "${tool.name}" may not lower its risk to ${tool.risk}`)
      } else if (!tool.name.startsWith('mcp.')) throw new Error(`tool "${tool.name}" is not in the catalogue`)
      tools.set(tool.name, tool)
    },
    unregister(prefix) {
      for (const name of [...tools.keys()]) if (name.startsWith(prefix) && !Object.hasOwn(catalog, name)) tools.delete(name)
    },
    get: (name) => tools.get(name),
    list: () => [...tools.values()]
  }
}
