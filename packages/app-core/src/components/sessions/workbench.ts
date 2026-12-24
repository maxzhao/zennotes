import { create } from 'zustand'
import { useSupervisor } from '../supervisor/feed'
import { resolveTree, useTreeSelection } from './navigation'

export type WorkbenchPanel = 'trees' | 'diff' | 'governance' | 'chat' | 'meeting' | 'auto'
export const useWorkbench = create<{ panel?: WorkbenchPanel; commandQuery: string }>(() => ({
  commandQuery: '',
}))
export function panel(panel?: WorkbenchPanel) {
  useWorkbench.setState({ panel })
}
export function useWorktree() {
  const { global, overview, base } = useSupervisor()
  const selection = useTreeSelection()
  const project = !global ? overview?.fleet[0] : undefined
  const tree = resolveTree(project, selection)
  return { base, overview, project, tree, global }
}
