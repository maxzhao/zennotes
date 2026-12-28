export const APPROVALS_TAB_PATH = 'zen://approvals'
export function isWorkspaceTool(path: string | null | undefined) {
  return path === APPROVALS_TAB_PATH
}
export function workspaceToolTitle(_path: string) {
  return '拍板中心'
}
