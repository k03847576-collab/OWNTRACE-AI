/**
 * A conversation response is safe to render only when it still belongs to the
 * report currently selected by the administrator. This keeps slower requests
 * from restoring a previous customer's thread after a later selection.
 */
export function canApplyConversationResponse(selectedReportId, responseReportId) {
  return Boolean(selectedReportId) && selectedReportId === responseReportId;
}
