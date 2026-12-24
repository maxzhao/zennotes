export const APPROVALS_TAB_PATH = 'zen://approvals'
export const PIPELINE_TAB_PATH = 'zen://pipeline'
export function isWorkspaceTool(path: string | null | undefined) {
  return path === APPROVALS_TAB_PATH || path === PIPELINE_TAB_PATH
}
export function workspaceToolTitle(path: string) {
  return path === PIPELINE_TAB_PATH ? '流水线' : '拍板中心'
}
