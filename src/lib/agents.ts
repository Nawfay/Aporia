import { useEffect, useState } from "react"
import { storage } from "./utils"

export type AgentDiscoverKind = "claude" | "codex" | "agy" | "none"

export type AgentProfile = {
  id: string
  name: string
  /** Command to start a fresh session (e.g. `claude`, `codex`, `agy`). */
  command: string
  /** Optional command to start a fresh session with a pre-generated `{id}` (e.g. `claude --session-id {id}`). */
  newWithIdCommand?: string
  /** Command template to resume by `{id}` (e.g. `claude --resume {id}`). */
  resumeCommand: string
  /** Optional fallback command to continue the most recent session when no ID is known. */
  continueCommand?: string
  /** Built-in session auto-discovery provider, or `none` for custom CLIs. */
  discover: AgentDiscoverKind
}

export const DEFAULT_AGENTS: AgentProfile[] = [
  {
    id: "claude",
    name: "Claude Code",
    command: "claude",
    newWithIdCommand: "claude --session-id {id}",
    resumeCommand: "claude --resume {id}",
    continueCommand: "claude --continue",
    discover: "claude",
  },
  {
    id: "codex",
    name: "Codex",
    command: "codex",
    resumeCommand: "codex resume {id}",
    continueCommand: "codex resume --last",
    discover: "codex",
  },
  {
    id: "agy",
    name: "AGY",
    command: "agy",
    resumeCommand: "agy --resume {id}",
    continueCommand: "agy --continue",
    discover: "agy",
  },
]

const STORAGE_KEY = "aporia:agents"

function loadAgents(): AgentProfile[] {
  const saved = storage.get<AgentProfile[] | null>(STORAGE_KEY, null)
  if (!Array.isArray(saved) || saved.length === 0) return DEFAULT_AGENTS
  return saved.filter((a) => a && typeof a.id === "string" && typeof a.name === "string" && typeof a.command === "string")
}

let agents: AgentProfile[] = loadAgents()
const listeners = new Set<() => void>()

function emit() {
  for (const fn of listeners) fn()
}

function persist() {
  storage.set(STORAGE_KEY, agents)
  emit()
}

export function getAgents(): AgentProfile[] {
  return agents
}

export function getAgent(id?: string): AgentProfile | undefined {
  if (!id) return undefined
  return agents.find((a) => a.id === id)
}

export function useAgents(): AgentProfile[] {
  const [list, setList] = useState<AgentProfile[]>(agents)
  useEffect(() => {
    const fn = () => setList(agents)
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  }, [])
  return list
}

export function upsertAgent(profile: AgentProfile) {
  const clean: AgentProfile = {
    id: profile.id.trim() || `cli-${Date.now().toString(36)}`,
    name: profile.name.trim() || "Custom CLI",
    command: profile.command.trim(),
    newWithIdCommand: profile.newWithIdCommand?.trim() || undefined,
    resumeCommand: profile.resumeCommand.trim(),
    continueCommand: profile.continueCommand?.trim() || undefined,
    discover: profile.discover ?? "none",
  }
  const exists = agents.some((a) => a.id === clean.id)
  agents = exists ? agents.map((a) => (a.id === clean.id ? clean : a)) : [...agents, clean]
  persist()
}

export function deleteAgent(id: string) {
  agents = agents.filter((a) => a.id !== id)
  persist()
}

export function resetAgents() {
  agents = DEFAULT_AGENTS.map((a) => ({ ...a }))
  storage.set(STORAGE_KEY, null)
  emit()
}

function shellQuote(val: string): string {
  if (/^[A-Za-z0-9_.:@/-]+$/.test(val)) return val
  return `'${val.replace(/'/g, "'\\''")}'`
}

/** Builds the shell command to run inside a PTY for starting or resuming an agent session. */
export function buildAgentCommand(agent: AgentProfile, opts: { sessionId?: string; isResume?: boolean }): string {
  const { sessionId, isResume } = opts
  if (isResume) {
    if (sessionId && agent.resumeCommand) {
      return agent.resumeCommand.includes("{id}")
        ? agent.resumeCommand.replace(/\{id\}/g, shellQuote(sessionId))
        : `${agent.resumeCommand} ${shellQuote(sessionId)}`
    }
    if (agent.continueCommand) return agent.continueCommand
    return agent.command
  }
  if (sessionId && agent.newWithIdCommand) {
    return agent.newWithIdCommand.includes("{id}")
      ? agent.newWithIdCommand.replace(/\{id\}/g, shellQuote(sessionId))
      : `${agent.newWithIdCommand} ${shellQuote(sessionId)}`
  }
  return agent.command
}
