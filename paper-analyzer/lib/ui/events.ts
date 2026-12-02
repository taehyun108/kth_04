/** The summary on the right asks the reader in the middle to show a page (and mark the quoted passage). */
export const GOTO_PAGE_EVENT = "paperlens:goto-page";
export type GotoPageDetail = { page: number; quote?: string };

export function gotoPage(detail: GotoPageDetail): void {
  window.dispatchEvent(new CustomEvent<GotoPageDetail>(GOTO_PAGE_EVENT, { detail }));
}
