/** The tools of a cloud voice session: a short list that is always there, and two that reach everything else. */
import type { ToolRegistry, ToolResult, ToolSpec } from '@shared/contracts'
import { findTools, schemaOf, wireName, type WireTool } from './tools'

/** What people ask for by voice. A session is fixed when it opens, and a long list makes the model slow and imprecise. */
const DAILY = [
  'app.open', 'app.close', 'window.focus', 'window.state', 'window.list', 'ui.read', 'ui.act', 'input.click', 'input.type', 'input.hotkey', 'input.scroll', 'screen.look',
  'file.open', 'file.search', 'browser.open', 'browser.search', 'browser.read', 'browser.act', 'reference.find',
  'blender.open', 'blender.make', 'blender.create_human', 'blender.find_model', 'blender.compose', 'blender.create_table', 'blender.create_furniture', 'blender.add_object', 'blender.set_look', 'blender.transform', 'blender.remove', 'blender.lighting', 'blender.undo',
  'polyboard.new', 'polyboard.add', 'polyboard.remove', 'polyboard.undo', 'minecraft.go', 'minecraft.build', 'minecraft.change', 'minecraft.undo', 'minecraft.catalog', 'unreal.open', 'unreal.build'
]

export const FIND_TOOL: WireTool = {
  name: 'find_tools',
  description: 'Find more tools when none of the listed ones fits: files, rendering, cameras, export, Unreal, Minecraft, external servers. Returns names and parameters; run one with use_tool.',
  parameters: { type: 'object', properties: { query: { type: 'string', description: 'English keywords, e.g. "move file"' } }, required: ['query'] }
}
export const USE_TOOL: WireTool = {
  name: 'use_tool',
  description: 'Run a tool found with find_tools.',
  parameters: { type: 'object', properties: { name: { type: 'string' }, arguments: { type: 'string', description: 'The arguments as a JSON object' } }, required: ['name', 'arguments'] }
}

export const voiceTools = (registry: ToolRegistry): ToolSpec[] => DAILY.map((name) => registry.get(name)).filter((s): s is ToolSpec => !!s)

export function voiceToolsFor(registry: ToolRegistry, args: unknown): ToolResult {
  const query = String((args as { query?: unknown } | null)?.query ?? '')
  const found = findTools(registry, query, new Set(voiceTools(registry).map((s) => s.name)))
  return found.length
    ? { ok: true, verified: true, summary: 'Run one of these with use_tool.', data: found.map((s) => ({ name: wireName(s.name), description: s.description, parameters: schemaOf(s) })) }
    : { ok: true, verified: true, summary: 'No other tool matches. Use the listed ones, or say that this cannot be done.' }
}

/** The real tool and arguments behind a use_tool call. */
export function voiceToolCall(registry: ToolRegistry, given: unknown): { name: string; args: unknown } {
  const { name = '', arguments: raw } = (given ?? {}) as { name?: string; arguments?: unknown }
  const spec = registry.list().find((s) => s.name === name || wireName(s.name) === name)
  let args = raw
  if (typeof raw === 'string') try { args = JSON.parse(raw) } catch { /* the tool's own check says what is wrong */ }
  return { name: spec?.name ?? String(name), args }
}
